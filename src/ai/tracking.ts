/**
 * Pure object-tracking post-processing: smoothing, decimation and conversion
 * of tracked points into clip keyframes / a follower bounding box. Kept free of
 * DOM so it can be unit-tested and reused by any tracking UI.
 */
import type { Keyframe } from '../types';

export interface TrackPoint { t: number; x: number; y: number } // x/y normalized 0..1

/** Moving-average smoothing of x/y (window = number of neighbours each side). */
export function smoothTrack(points: TrackPoint[], window = 2): TrackPoint[] {
  if (points.length < 3 || window <= 0) return points.map((p) => ({ ...p }));
  const out: TrackPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    let sx = 0, sy = 0, n = 0;
    for (let j = i - window; j <= i + window; j++) {
      if (j < 0 || j >= points.length) continue;
      sx += points[j].x; sy += points[j].y; n++;
    }
    out.push({ t: points[i].t, x: sx / n, y: sy / n });
  }
  return out;
}

/** Keep at most `max` points, always including the first and last. */
export function decimate(points: TrackPoint[], max = 60): TrackPoint[] {
  if (points.length <= max) return points.map((p) => ({ ...p }));
  const step = (points.length - 1) / (max - 1);
  const out: TrackPoint[] = [];
  for (let i = 0; i < max; i++) out.push({ ...points[Math.round(i * step)] });
  return out;
}

export interface TrackKeyframes { x: Keyframe[]; y: Keyframe[] }

/**
 * Convert tracked source points into clip-space position keyframes.
 * Clip x/y are normalized to project dims with 0 = centered, so v = p - 0.5.
 */
export function trackToKeyframes(
  points: TrackPoint[], opts: { smoothing?: number; maxKeys?: number } = {}
): TrackKeyframes {
  const smoothed = smoothTrack(points, opts.smoothing ?? 2);
  const dec = decimate(smoothed, opts.maxKeys ?? 60);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    x: dec.map((p) => ({ t: r(p.t), v: r(p.x - 0.5), ease: 'linear' as const })),
    y: dec.map((p) => ({ t: r(p.t), v: r(p.y - 0.5), ease: 'linear' as const })),
  };
}

export interface TrackBounds { minX: number; minY: number; maxX: number; maxY: number; cx: number; cy: number; w: number; h: number }

/** Axis-aligned bounds of a track (for sizing a follower / censor box). */
export function trackBounds(points: TrackPoint[]): TrackBounds {
  if (!points.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0, cx: 0.5, cy: 0.5, w: 0, h: 0 };
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const p of points) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
}
