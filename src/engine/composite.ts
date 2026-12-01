/**
 * Pure timeline → frame operations. Given a time t, produces the ordered
 * list of draw operations (clips + transitions) with exact source times,
 * including transition "handles" (media beyond the trim points, clamped /
 * frozen at media bounds). Shared by the WebCodecs exporter and PNG bakes
 * so they match the live preview rule-for-rule.
 */
import type { Asset, Clip, Project, Track, TransitionType } from '../types';
import { clamp } from '../lib/utils';

const KIND_ORDER: Record<string, number> = { video: 0, overlay: 1, text: 2, audio: 3 };

export interface ClipOp {
  kind: 'clip';
  clip: Clip;
  track: Track;
  sourceTime: number;
  localTime: number;
}
export interface TransitionOp {
  kind: 'transition';
  type: TransitionType;
  progress: number;
  a: { clip: Clip; track: Track; sourceTime: number; localTime: number };
  b: { clip: Clip; track: Track; sourceTime: number; localTime: number };
}
export type FrameOp = ClipOp | TransitionOp;

export function sourceTimeOf(clip: Clip, t: number): number {
  const local = t - clip.start;
  return clip.reversed ? clip.in - local * clip.speed : clip.in + local * clip.speed;
}

/** Clamp a source time to the media bounds (freeze-frame handle). */
export function clampSource(clip: Clip, asset: Asset | null, st: number): number {
  if (!asset || asset.kind === 'image') return st;
  const max = Math.max(0, asset.duration - 0.03);
  return clamp(st, 0, max);
}

export function frameOps(project: Project, assets: Record<string, Asset>, t: number): FrameOp[] {
  const ops: FrameOp[] = [];
  const tracks = [...project.tracks]
    .filter((tr) => tr.kind !== 'audio' && !tr.hidden)
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

  for (const track of tracks) {
    const clips = [...track.clips].sort((a, b) => a.start - b.start);
    const handled = new Set<string>();
    for (let i = 0; i < clips.length - 1; i++) {
      const A = clips[i], B = clips[i + 1];
      if (!A.transitionOut) continue;
      const boundary = A.start + A.duration;
      if (Math.abs(B.start - boundary) > 0.05) continue;
      const d = A.transitionOut.duration;
      if (t >= boundary - d / 2 && t < boundary + d / 2) {
        const progress = clamp((t - (boundary - d / 2)) / d, 0, 1);
        const aAsset = A.assetId ? assets[A.assetId] : null;
        const bAsset = B.assetId ? assets[B.assetId] : null;
        ops.push({
          kind: 'transition',
          type: A.transitionOut.type,
          progress,
          a: { clip: A, track, sourceTime: clampSource(A, aAsset, sourceTimeOf(A, t)), localTime: clamp(t - A.start, 0, A.duration) },
          b: { clip: B, track, sourceTime: clampSource(B, bAsset, sourceTimeOf(B, t)), localTime: clamp(t - B.start, 0, B.duration) },
        });
        handled.add(A.id); handled.add(B.id);
      }
    }
    for (const clip of clips) {
      if (handled.has(clip.id)) continue;
      if (t < clip.start || t >= clip.start + clip.duration) continue;
      const asset = clip.assetId ? assets[clip.assetId] : null;
      ops.push({
        kind: 'clip',
        clip,
        track,
        sourceTime: clampSource(clip, asset, sourceTimeOf(clip, t)),
        localTime: t - clip.start,
      });
    }
  }
  return ops;
}

/** Which clips need a PNG-sequence bake for FFmpeg export (too complex for filters). */
/**
 * True for clips that rasterize to a project-sized RGBA canvas (titles and
 * freehand drawings) rather than referencing a media asset. They share one
 * overlay path in the exporter, which is what keeps drawings pixel-identical
 * between preview and export.
 */
export function isRasterOverlay(clip: Clip): boolean {
  return !!clip.text || !!clip.draw;
}

/**
 * @param isBase true for the bottom video track. That chain is opaque yuv420p
 * with no mask filter, so anything the base chain cannot express has to be
 * baked through the GPU compositor instead of silently exporting wrong pixels.
 */
export function needsBake(clip: Clip, track: Track, isBase = false): boolean {
  if (track.kind === 'audio') return false;
  const kf = clip.keyframes;
  if (kf.scale?.length || kf.rotation?.length || kf.opacity?.length) return true;
  if (kf.tiltX?.length || kf.tiltY?.length) return true;
  // Perspective / corner pin has no faithful FFmpeg filter equivalent, so bake
  // it through the same GPU compositor the preview uses. That keeps export
  // pixel-identical to what the user saw instead of approximating the warp.
  const p = clip.perspective;
  if (p) {
    if (p.tiltX !== 0 || p.tiltY !== 0) return true;
    const pin = p.pin;
    if (pin && (pin.tl[0] || pin.tl[1] || pin.tr[0] || pin.tr[1] ||
                pin.br[0] || pin.br[1] || pin.bl[0] || pin.bl[1])) return true;
  }
  if (clip.text && ['pop', 'rise', 'typewriter', 'slide'].includes(clip.text.animation)) return true;
  // An animated draw-on cannot be a single still PNG; bake the sequence.
  if (clip.draw && clip.draw.reveal > 0) return true;
  if (clip.blend !== 'normal' && track.kind !== 'video') return true;
  // A mask on the base track used to be dropped entirely: baseSegment has no
  // maskChain, so the preview showed an ellipse while the export wrote the full
  // frame. Route it through the bake, which is the same shader the preview uses.
  if (isBase && clip.mask.enabled) return true;
  return false;
}

/** Display size of a clip at export resolution (contain-fit * scale, cropped). */
export function displaySize(clip: Clip, asset: Asset | null, projW: number, projH: number, isText: boolean): { w: number; h: number } {
  const srcW = isText ? projW : (asset?.width || projW);
  const srcH = isText ? projH : (asset?.height || projH);
  const cw = Math.max(1, srcW * (1 - clip.crop.l - clip.crop.r));
  const ch = Math.max(1, srcH * (1 - clip.crop.t - clip.crop.b));
  const projAspect = projW / projH;
  const srcAspect = cw / ch;
  let fitW: number, fitH: number;
  if (srcAspect > projAspect) { fitW = projW; fitH = projW / srcAspect; }
  else { fitH = projH; fitW = projH * srcAspect; }
  return { w: Math.max(2, Math.round(fitW * clip.scale)), h: Math.max(2, Math.round(fitH * clip.scale)) };
}
