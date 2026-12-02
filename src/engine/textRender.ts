/**
 * Text & sticker rasterizer. Renders a text clip into a transparent,
 * project-sized canvas (cached). Animations are applied as transform/opacity
 * overrides so the GPU compositor can animate without re-rasterizing —
 * except typewriter, which re-rasterizes when the visible character count
 * changes. The same canvases are exported as PNG overlays for FFmpeg.
 */
import type { Clip } from '../types';
import { clamp, easeInOut } from '../lib/utils';

export interface TextRenderResult {
  canvas: HTMLCanvasElement;
  version: number;
  opacity: number;
  dx: number;   // normalized offset
  dy: number;
  scale: number;
}

interface CacheEntry { canvas: HTMLCanvasElement; key: string; version: number }

export class TextRenderer {
  private cache = new Map<string, CacheEntry>();
  private counter = 0;

  render(clip: Clip, projW: number, projH: number, localTime: number): TextRenderResult {
    const t = clip.text!;
    const dur = clip.duration;
    const animDur = Math.max(0.05, t.animDur);
    let opacity = 1, dx = 0, dy = 0, scale = 1;
    let content = t.content;

    const inP = clamp(localTime / animDur, 0, 1);
    const outP = clamp((dur - localTime) / animDur, 0, 1);
    switch (t.animation) {
      case 'fade':
        opacity = Math.min(inP, outP);
        break;
      case 'rise':
        dy = (1 - easeInOut(inP)) * 0.06;
        opacity = Math.min(inP * 1.5, outP);
        break;
      case 'pop': {
        const p = easeInOut(inP);
        scale = 0.5 + 0.5 * p + Math.sin(p * Math.PI) * 0.08;
        opacity = Math.min(inP * 2, outP);
        break;
      }
      case 'slide':
        dx = -(1 - easeInOut(inP)) * 0.12;
        opacity = Math.min(inP * 1.5, outP);
        break;
      case 'typewriter': {
        const twDur = Math.min(animDur * 4, dur * 0.7);
        const count = Math.floor(clamp(localTime / twDur, 0, 1) * content.length);
        content = content.slice(0, count);
        opacity = outP;
        break;
      }
      default:
        opacity = 1;
    }
    opacity = clamp(opacity, 0, 1);

    const key = JSON.stringify([t.content, content, t.font, t.size, t.color, t.weight, t.italic, t.bg, t.stroke, t.strokeWidth, t.align, t.shadow, t.letterSpacing, t.gradient, t.rtl, projW, projH]);
    let entry = this.cache.get(clip.id);
    if (!entry || entry.key !== key) {
      const canvas = entry?.canvas ?? document.createElement('canvas');
      canvas.width = projW;
      canvas.height = projH;
      this.draw(canvas, content, t, projW, projH);
      entry = { canvas, key, version: ++this.counter };
      this.cache.set(clip.id, entry);
    }
    return { canvas: entry.canvas, version: entry.version, opacity, dx, dy, scale };
  }

  private draw(canvas: HTMLCanvasElement, content: string, t: NonNullable<Clip['text']>, w: number, h: number) {
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    if (!content) return;
    const px = Math.max(8, t.size * h);
    const font = `${t.italic ? 'italic ' : ''}${t.weight} ${px}px "${t.font}", system-ui, sans-serif`;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    const lines = content.split('\n');
    const lineH = px * 1.22;
    const spacing = t.letterSpacing * px;

    const measure = (line: string) => {
      const base = ctx.measureText(line).width;
      return base + spacing * Math.max(0, line.length - 1);
    };
    const widths = lines.map(measure);
    const maxW = Math.max(...widths, 1);
    const totalH = lines.length * lineH;
    const cx = w / 2;
    const cy = h / 2;

    // background box
    if (t.bg) {
      const padX = px * 0.45, padY = px * 0.3;
      const bw = maxW + padX * 2;
      const bh = totalH + padY * 2;
      ctx.fillStyle = t.bg;
      const r = px * 0.25;
      const x = cx - bw / 2, y = cy - bh / 2;
      ctx.beginPath();
      ctx.roundRect(x, y, bw, bh, r);
      ctx.fill();
    }

    ctx.font = font;
    ctx.textAlign = t.align;
    ctx.lineJoin = 'round';
    // Canvas `direction` enables proper RTL shaping (Arabic/Hebrew) via the
    // browser's HarfBuzz shaper; `rtl` flips the default alignment edge.
    (ctx as CanvasRenderingContext2D & { direction?: string }).direction = t.rtl ? 'rtl' : 'ltr';
    // Optional gradient fill spanning the text block. Angle 0 = left→right,
    // 90 = top→bottom. Built once per rasterization (the canvas is cached).
    let fillStyle: string | CanvasGradient = t.color;
    if (t.gradient) {
      const rad = (t.gradient.angle * Math.PI) / 180;
      const dx = Math.cos(rad) * maxW / 2, dy = Math.sin(rad) * totalH / 2;
      const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
      g.addColorStop(0, t.gradient.from);
      g.addColorStop(1, t.gradient.to);
      fillStyle = g;
    }
    if (t.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = px * 0.12;
      ctx.shadowOffsetY = px * 0.04;
    }
    lines.forEach((line, i) => {
      const y = cy - totalH / 2 + lineH * (i + 0.5);
      let x = cx;
      if (t.align === 'left') x = cx - maxW / 2;
      else if (t.align === 'right') x = cx + maxW / 2;
      if (spacing !== 0) {
        // manual letter spacing
        const lw = widths[i];
        let pen = t.align === 'center' ? cx - lw / 2 : t.align === 'left' ? x : x - lw;
        ctx.textAlign = 'left';
        for (const ch of line) {
          if (t.stroke) {
            ctx.strokeStyle = t.stroke;
            ctx.lineWidth = Math.max(1, t.strokeWidth * px);
            ctx.strokeText(ch, pen, y);
          }
          ctx.fillStyle = fillStyle;
          ctx.fillText(ch, pen, y);
          pen += ctx.measureText(ch).width + spacing;
        }
        ctx.textAlign = t.align;
      } else {
        if (t.stroke) {
          ctx.strokeStyle = t.stroke;
          ctx.lineWidth = Math.max(1, t.strokeWidth * px);
          ctx.strokeText(line, x, y);
        }
        ctx.fillStyle = fillStyle;
        ctx.fillText(line, x, y);
      }
    });
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  invalidate(clipId?: string) {
    if (clipId) this.cache.delete(clipId);
    else this.cache.clear();
  }
}

/** Shared instance for preview + export. */
export const textRenderer = new TextRenderer();
