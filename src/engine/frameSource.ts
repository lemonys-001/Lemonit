/**
 * Deterministic frame source for export. Unlike the live preview (which lets
 * videos play and drift-corrects), export seeks every active video element to
 * the exact source time and waits for 'seeked', guaranteeing frame-accurate
 * output for the WebCodecs path and PNG-sequence bakes.
 */
import type { Asset, Clip, Project } from '../types';
import { Renderer, type DrawItem } from './renderer';
import { TextRenderer } from './textRender';
import { DrawRenderer } from './drawRender';
import { frameOps, type FrameOp } from './composite';
import { getMediaURL, previewAssetId } from './media';
import { getLut } from '../db-lut';
import { evalKeyframes } from '../lib/utils';

export class ExportFrameSource {
  private videos = new Map<string, HTMLVideoElement>();
  private images = new Map<string, HTMLImageElement>();
  private text = new TextRenderer();
  private draw = new DrawRenderer();
  private lutsLoaded = new Set<string>();

  async prepare(project: Project, assets: Record<string, Asset>, renderer: Renderer): Promise<void> {
    const needed = new Set<string>();
    for (const tr of project.tracks) {
      for (const c of tr.clips) {
        if (c.assetId && assets[c.assetId]) needed.add(c.assetId);
        if (c.color.lutId && !this.lutsLoaded.has(c.color.lutId)) {
          this.lutsLoaded.add(c.color.lutId);
          const lut = await getLut(c.color.lutId);
          if (lut) renderer.setLut(c.color.lutId, lut);
        }
      }
    }
    const jobs: Promise<void>[] = [];
    for (const id of needed) {
      const asset = assets[id];
      if (asset.kind === 'image') {
        jobs.push(this.loadImage(id));
      } else if (asset.kind === 'video') {
        jobs.push(this.loadVideo(previewAssetId(id)));
      }
    }
    await Promise.all(jobs);
  }

  private async loadImage(id: string): Promise<void> {
    if (this.images.has(id)) return;
    const img = new Image();
    img.src = await getMediaURL(id);
    await img.decode();
    this.images.set(id, img);
  }

  private async loadVideo(id: string): Promise<void> {
    if (this.videos.has(id)) return;
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    el.src = await getMediaURL(id);
    await new Promise<void>((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('Video load timed out during export')), 30000);
      el.onloadeddata = () => { clearTimeout(to); resolve(); };
      el.onerror = () => { clearTimeout(to); reject(new Error('Cannot decode video during export')); };
    });
    this.videos.set(id, el);
  }

  private seek(el: HTMLVideoElement, time: number): Promise<void> {
    if (Math.abs(el.currentTime - time) < 0.001 && el.readyState >= 2) return Promise.resolve();
    return new Promise((resolve) => {
      const to = setTimeout(() => { el.removeEventListener('seeked', on); resolve(); }, 4000);
      const on = () => { clearTimeout(to); el.removeEventListener('seeked', on); resolve(); };
      el.addEventListener('seeked', on);
      try { el.currentTime = time; } catch { clearTimeout(to); el.removeEventListener('seeked', on); resolve(); }
    });
  }

  /** Seek all videos referenced by the ops at time t, then return after a paint. */
  async seekForOps(ops: FrameOp[], assets: Record<string, Asset>): Promise<void> {
    const jobs: Promise<void>[] = [];
    const seen = new Set<string>();
    const visit = (clip: Clip, sourceTime: number) => {
      if (!clip.assetId) return;
      const asset = assets[clip.assetId];
      if (!asset || asset.kind !== 'video') return;
      const useId = previewAssetId(clip.assetId);
      const key = `${useId}@${sourceTime.toFixed(3)}`;
      if (seen.has(key)) return;
      seen.add(key);
      const el = this.videos.get(useId);
      if (el) jobs.push(this.seek(el, Math.max(0, Math.min(sourceTime, Math.max(0, el.duration - 0.03)))));
    };
    for (const op of ops) {
      if (op.kind === 'clip') visit(op.clip, op.sourceTime);
      else { visit(op.a.clip, op.a.sourceTime); visit(op.b.clip, op.b.sourceTime); }
    }
    await Promise.all(jobs);
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }

  private itemFor(clip: Clip, localTime: number, projW: number, projH: number, assets: Record<string, Asset>): DrawItem | null {
    if (clip.text) {
      const tr = this.text.render(clip, projW, projH, localTime);
      const baseOpacity = evalKeyframes(clip.keyframes.opacity, localTime, clip.opacity);
      return {
        source: tr.canvas, srcW: projW, srcH: projH, clip, localTime,
        sourceVersion: tr.version,
        opacityOverride: baseOpacity * tr.opacity,
        transformOverride: {
          x: evalKeyframes(clip.keyframes.x, localTime, clip.x) + tr.dx,
          y: evalKeyframes(clip.keyframes.y, localTime, clip.y) + tr.dy,
          scale: evalKeyframes(clip.keyframes.scale, localTime, clip.scale) * tr.scale,
        },
      };
    }
    if (clip.draw) {
      const dr = this.draw.render(clip, projW, projH, localTime);
      return { source: dr.canvas, srcW: projW, srcH: projH, clip, localTime, sourceVersion: dr.version };
    }
    if (!clip.assetId) return null;
    const asset = assets[clip.assetId];
    if (!asset) return null;
    if (asset.kind === 'image') {
      const img = this.images.get(clip.assetId);
      if (!img) return null;
      return { source: img, srcW: img.naturalWidth, srcH: img.naturalHeight, clip, localTime };
    }
    const el = this.videos.get(previewAssetId(clip.assetId));
    if (!el || !el.videoWidth) return null;
    return { source: el, srcW: el.videoWidth, srcH: el.videoHeight, clip, localTime };
  }

  /** Render the full composite at time t into the renderer. */
  renderFrame(renderer: Renderer, project: Project, assets: Record<string, Asset>, t: number, ops: FrameOp[]) {
    const { width: W, height: H } = project.settings;
    renderer.beginFrame(project.settings.background);
    for (const op of ops) {
      if (op.kind === 'clip') {
        const item = this.itemFor(op.clip, op.localTime, W, H, assets);
        if (item) renderer.drawClip(item);
      } else {
        const a = this.itemFor(op.a.clip, op.a.localTime, W, H, assets);
        const b = this.itemFor(op.b.clip, op.b.localTime, W, H, assets);
        if (a && b) renderer.drawTransition(a, b, op.type, op.progress);
        else if (a) renderer.drawClip(a);
        else if (b) renderer.drawClip(b);
      }
    }
    renderer.endFrame();
  }

  /** Render a single clip on transparency (for PNG-sequence bakes). */
  renderSingle(renderer: Renderer, project: Project, assets: Record<string, Asset>, clip: Clip, t: number) {
    const { width: W, height: H } = project.settings;
    renderer.beginFrame('#000000', 0);
    const local = Math.max(0, t - clip.start);
    const item = this.itemFor(clip, local, W, H, assets);
    if (item) renderer.drawClip(item);
    renderer.endFrame();
  }

  dispose() {
    for (const el of this.videos.values()) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    this.videos.clear();
    this.images.clear();
    this.text.invalidate();
    this.draw.invalidate();
  }
}

export { frameOps };
