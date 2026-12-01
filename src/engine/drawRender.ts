/**
 * Freehand-drawing rasterizer. Turns a draw clip into a transparent,
 * project-sized canvas — exactly the contract TextRenderer already fulfils, so
 * the preview compositor, the WebCodecs path and the FFmpeg PNG-overlay bake all
 * consume drawings through the code path they already use for text.
 *
 * Strokes are stored normalized to the project frame and re-rasterized at the
 * target resolution, so a drawing made in a 480p preview stays crisp at 4K.
 */
import type { Clip, DrawStroke } from '../types';
import { drawKey, revealStrokes } from '../lib/drawing';
import { clamp } from '../lib/utils';

export interface DrawRenderResult { canvas: HTMLCanvasElement; version: number }
interface CacheEntry { canvas: HTMLCanvasElement; key: string; version: number }

function paintStroke(ctx: CanvasRenderingContext2D, s: DrawStroke, W: number, H: number) {
  const pts = s.points;
  if (pts.length < 2) return;
  // Width is a fraction of project height, so weight survives a resolution change.
  const lw = Math.max(1, s.width * H);
  ctx.save();
  ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  ctx.globalAlpha = s.erase ? 1 : clamp(s.opacity, 0, 1);
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 2) {
    // A tap: a round dot, not a zero-length line (which some browsers skip).
    ctx.beginPath();
    ctx.arc(pts[0] * W, pts[1] * H, lw / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0] * W, pts[1] * H);
  // Quadratic through segment midpoints: smooths pointer jitter without the
  // lag of a full spline fit, and never overshoots the sampled path.
  for (let i = 2; i < pts.length - 2; i += 2) {
    const x = pts[i] * W, y = pts[i + 1] * H;
    const nx = pts[i + 2] * W, ny = pts[i + 3] * H;
    ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  ctx.lineTo(pts[pts.length - 2] * W, pts[pts.length - 1] * H);
  ctx.stroke();
  ctx.restore();
}

export class DrawRenderer {
  private cache = new Map<string, CacheEntry>();
  private counter = 0;

  render(clip: Clip, projW: number, projH: number, localTime: number): DrawRenderResult {
    const d = clip.draw!;
    const progress = d.reveal > 0 ? clamp(localTime / d.reveal, 0, 1) : 1;
    // Quantize so an animated reveal re-rasterizes at most ~60 times, not once
    // per frame at whatever rate the player happens to tick.
    const q = d.reveal > 0 ? Math.round(progress * 60) / 60 : 1;
    const key = `${projW}x${projH}:${drawKey(d, q)}`;
    const hit = this.cache.get(clip.id);
    if (hit && hit.key === key) return { canvas: hit.canvas, version: hit.version };

    let canvas = hit?.canvas;
    if (!canvas || canvas.width !== projW || canvas.height !== projH) {
      canvas = document.createElement('canvas');
      canvas.width = projW;
      canvas.height = projH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return { canvas, version: hit?.version ?? 0 };
    ctx.clearRect(0, 0, projW, projH);
    const strokes = q >= 1 ? d.strokes : revealStrokes(d.strokes, q);
    for (const s of strokes) paintStroke(ctx, s, projW, projH);

    const version = ++this.counter;
    this.cache.set(clip.id, { canvas, key, version });
    return { canvas, version };
  }

  /** Drop a clip's cached canvas (clip deleted, project swapped). */
  forget(clipId: string) { this.cache.delete(clipId); }

  invalidate() { this.cache.clear(); }
}

export const drawRenderer = new DrawRenderer();
