/**
 * Pure photo-edit geometry helpers. No DOM / WebGL — unit-testable in Node.
 * The renderer consumes a Clip built from these values; keeping the math here
 * means preview and export agree exactly.
 */
import type { ColorSettings } from '../types';
import { defaultColor } from '../lib/defaults';
import type { PhotoEdit, PhotoMeta, StepRotation } from './types';
import { defaultPhotoEdit, PHOTO_PRESETS } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Dimensions after a 90° step rotation (odd steps swap width/height). */
export function orientedDims(w: number, h: number, rotation: StepRotation): { w: number; h: number } {
  return rotation === 90 || rotation === 270 ? { w: h, h: w } : { w, h };
}

/** Dimensions after applying fractional crop to a source. */
export function croppedDims(w: number, h: number, crop: PhotoEdit['crop']): { w: number; h: number } {
  return {
    w: Math.max(1, w * (1 - crop.l - crop.r)),
    h: Math.max(1, h * (1 - crop.t - crop.b)),
  };
}

/** Final export dimensions for a photo + edit at a given scale. */
export function photoOutputSize(meta: { width: number; height: number }, edit: PhotoEdit, scale = 1): { w: number; h: number } {
  const o = orientedDims(meta.width, meta.height, edit.rotation);
  const c = croppedDims(o.w, o.h, edit.crop);
  return {
    w: Math.max(1, Math.round(c.w * scale)),
    h: Math.max(1, Math.round(c.h * scale)),
  };
}

/**
 * Uniform scale needed so a rectangle rotated by `deg` still covers its
 * axis-aligned self (no empty corners after straightening).
 *   k = |cos| + |sin| * max(w/h, h/w)
 */
export function coverScale(deg: number, w: number, h: number): number {
  const a = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const ar = w / Math.max(1, h);
  return c + s * Math.max(ar, 1 / ar);
}

/** Centered crop fractions that yield the target aspect (w/h). null = no crop. */
export function cropForAspect(w: number, h: number, ratio: number | null): PhotoEdit['crop'] {
  if (!ratio || w <= 0 || h <= 0) return { l: 0, t: 0, r: 0, b: 0 };
  const src = w / h;
  if (Math.abs(src - ratio) < 1e-4) return { l: 0, t: 0, r: 0, b: 0 };
  if (src > ratio) {
    // too wide → trim left/right
    const keep = ratio / src;            // fraction of width to keep
    const side = (1 - keep) / 2;
    return { l: side, t: 0, r: side, b: 0 };
  }
  // too tall → trim top/bottom
  const keep = src / ratio;              // fraction of height to keep
  const side = (1 - keep) / 2;
  return { l: 0, t: side, r: 0, b: side };
}

/** Rotate by ±90°, wrapping into 0/90/180/270. */
export function rotateStep(current: StepRotation, dir: 1 | -1): StepRotation {
  return (((current + dir * 90) % 360) + 360) % 360 as StepRotation;
}

/** Apply a look preset, replacing the grading (curves/LUT cleared). */
export function applyPreset(edit: PhotoEdit, presetId: string): PhotoEdit {
  const preset = PHOTO_PRESETS.find((p) => p.id === presetId);
  if (!preset || presetId === 'auto') return { ...edit, preset: presetId };
  const color: ColorSettings = { ...defaultColor(), ...preset.color };
  return { ...edit, color, preset: presetId };
}

/** True when the edit does nothing (used for the before/after toggle). */
export function isIdentityEdit(edit: PhotoEdit): boolean {
  const d = defaultPhotoEdit();
  return (
    edit.rotation === 0 && edit.straighten === 0 && !edit.flipH && !edit.flipV &&
    edit.crop.l === 0 && edit.crop.t === 0 && edit.crop.r === 0 && edit.crop.b === 0 &&
    JSON.stringify(edit.color) === JSON.stringify(d.color)
  );
}

/** Clamp a crop so opposite edges never cross and each side stays in 0..0.95. */
export function sanitizeCrop(crop: PhotoEdit['crop']): PhotoEdit['crop'] {
  const c = {
    l: clamp(crop.l, 0, 0.95), t: clamp(crop.t, 0, 0.95),
    r: clamp(crop.r, 0, 0.95), b: clamp(crop.b, 0, 0.95),
  };
  if (c.l + c.r > 0.95) { const k = 0.95 / (c.l + c.r); c.l *= k; c.r *= k; }
  if (c.t + c.b > 0.95) { const k = 0.95 / (c.t + c.b); c.t *= k; c.b *= k; }
  return c;
}

export { defaultPhotoEdit };
export type { PhotoMeta };
