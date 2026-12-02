/**
 * Fit / Fill framing — the "scale to frame" controls every NLE has. The
 * compositor contain-fits media by default (Fit = scale 1). Fill scales the
 * clip so the frame is fully covered (centre crop), using the same contain-fit
 * math as the renderer so preview and export agree.
 */
import type { Clip } from '../types';

export interface Crop { l: number; t: number; r: number; b: number }

/**
 * Scale factor that makes a (cropped) source cover the project frame.
 * Returns 1 when the aspects already match. Always >= 1.
 */
export function fillScale(srcW: number, srcH: number, projW: number, projH: number, crop?: Crop): number {
  const cw = Math.max(1, srcW * (1 - (crop?.l ?? 0) - (crop?.r ?? 0)));
  const ch = Math.max(1, srcH * (1 - (crop?.t ?? 0) - (crop?.b ?? 0)));
  const srcAR = cw / ch;
  const projAR = projW / projH;
  if (!isFinite(srcAR) || !isFinite(projAR) || srcAR <= 0 || projAR <= 0) return 1;
  return Math.max(1, Math.max(srcAR / projAR, projAR / srcAR));
}

/** Patch that centres the clip and fits it inside the frame (letterbox). */
export function fitPatch(): Partial<Clip> {
  return { scale: 1, x: 0, y: 0 };
}

/** Patch that centres the clip and covers the frame (centre crop). */
export function fillPatch(srcW: number, srcH: number, projW: number, projH: number, crop?: Crop): Partial<Clip> {
  return { scale: fillScale(srcW, srcH, projW, projH, crop), x: 0, y: 0 };
}
