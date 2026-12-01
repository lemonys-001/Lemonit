/**
 * Local adjustments: a masked second grade over the photo.
 *
 * This needs no new render feature. The base photo is drawn once with the
 * global grade, then each local is drawn again with its own grade and a mask
 * that limits its alpha — so the adjustment composites only inside the mask.
 * Because export calls the same renderPhoto(), preview and file agree.
 *
 * Everything here is pure data maths so it can be unit-tested without a GPU.
 */
import type { ColorSettings, MaskSettings } from '../types';
import { defaultColor } from '../lib/defaults';

export type LocalKind = 'radial' | 'linear';

export interface LocalAdjust {
  id: string;
  name: string;
  kind: LocalKind;
  /** Mask box in the photo's UV space, 0..1. */
  x: number; y: number; w: number; h: number;
  feather: number;      // 0..0.5
  rotation: number;     // degrees, for a graduated filter
  invert: boolean;
  amount: number;       // 0..1 overall strength of this local
  enabled: boolean;
  /** Only these controls are offered per local; the rest stay global. */
  color: Partial<ColorSettings>;
}

/** The controls a local adjustment exposes. Spatial ones are deliberately out. */
export const LOCAL_KEYS = ['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'gamma', 'sharpen', 'blur'] as const;
export type LocalKey = typeof LOCAL_KEYS[number];

export const LOCAL_SLIDERS: { key: LocalKey; label: string; min: number; max: number; step: number }[] = [
  { key: 'exposure', label: 'Exposure', min: -2, max: 2, step: 0.02 },
  { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.02 },
  { key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.02 },
  { key: 'temperature', label: 'Temperature', min: -1, max: 1, step: 0.02 },
  { key: 'tint', label: 'Tint', min: -1, max: 1, step: 0.02 },
  { key: 'gamma', label: 'Gamma', min: 0.5, max: 2, step: 0.02 },
  { key: 'sharpen', label: 'Clarity', min: 0, max: 1, step: 0.02 },
  { key: 'blur', label: 'Soften', min: 0, max: 6, step: 0.1 },
];

let counter = 0;
const localId = () => `loc_${Date.now().toString(36)}_${(counter++).toString(36)}`;

/** A new local of the given kind, centred and neutral. */
export function makeLocal(kind: LocalKind, index = 0): LocalAdjust {
  const base = {
    id: localId(),
    kind,
    feather: kind === 'radial' ? 0.18 : 0.25,
    rotation: 0,
    invert: false,
    amount: 1,
    enabled: true,
    color: { exposure: kind === 'radial' ? 0.25 : -0.4 },
  };
  if (kind === 'radial') {
    return { ...base, name: `Radial ${index + 1}`, x: 0.25, y: 0.2, w: 0.5, h: 0.6 };
  }
  // The renderer's `linear` mask is a half-plane that keeps everything BELOW
  // the box's vertical centre line. A sky darkener wants the area ABOVE it, so
  // a graduated local ships inverted: centre at 40% and invert on means the
  // top 40% is adjusted and the horizon feathered.
  return { ...base, name: `Graduated ${index + 1}`, x: 0, y: 0, w: 1, h: 0.8, invert: true };
}

/** Mask settings for a local, in the shape language the renderer already has. */
export function localMask(local: LocalAdjust): MaskSettings {
  return {
    enabled: local.enabled && local.amount > 0.001,
    shape: local.kind === 'radial' ? 'ellipse' : 'linear',
    x: clamp01(local.x), y: clamp01(local.y),
    w: Math.max(0.02, Math.min(1, local.w)),
    h: Math.max(0.02, Math.min(1, local.h)),
    feather: Math.max(0, Math.min(0.5, local.feather)),
    invert: local.invert,
    rotation: local.rotation,
  };
}

/**
 * The grade for a local pass: the global grade with the local's deltas applied
 * on top. Deltas are additive for the bipolar controls and multiplicative for
 * gamma, so a local reads as "more of this" rather than replacing the global.
 */
export function localColor(global: ColorSettings, local: LocalAdjust): ColorSettings {
  const out: ColorSettings = { ...global };
  const c = local.color;
  for (const k of LOCAL_KEYS) {
    const v = c[k];
    if (typeof v !== 'number') continue;
    if (k === 'gamma') out.gamma = clamp(global.gamma * v, 0.2, 4);
    else if (k === 'sharpen' || k === 'blur') out[k] = Math.max(0, global[k] + v);
    else out[k] = clamp(global[k] + v, k === 'exposure' ? -4 : -2, k === 'exposure' ? 4 : 2);
  }
  // A local never carries its own LUT or vignette; those stay global.
  out.lutId = global.lutId;
  out.vignette = global.vignette;
  out.curves = global.curves;
  return out;
}

/** True when a local would change nothing, so the pass can be skipped. */
export function localIsNeutral(local: LocalAdjust): boolean {
  if (!local.enabled || local.amount <= 0.001) return true;
  return LOCAL_KEYS.every((k) => {
    const v = local.color[k];
    if (typeof v !== 'number') return true;
    return k === 'gamma' ? Math.abs(v - 1) < 1e-6 : Math.abs(v) < 1e-6;
  });
}

/** Locals that actually need a render pass, in order. */
export function activeLocals(locals: LocalAdjust[] | undefined): LocalAdjust[] {
  return (locals ?? []).filter((l) => !localIsNeutral(l));
}

/** Clamp a mask box so it stays inside the photo after a drag. */
export function clampLocal(local: LocalAdjust): LocalAdjust {
  const w = Math.max(0.02, Math.min(1, local.w));
  const h = Math.max(0.02, Math.min(1, local.h));
  return {
    ...local,
    w, h,
    x: Math.max(0, Math.min(1 - w, local.x)),
    y: Math.max(0, Math.min(1 - h, local.y)),
    feather: Math.max(0, Math.min(0.5, local.feather)),
    amount: clamp01(local.amount),
  };
}

/** Move a local by a UV delta, keeping it inside the frame. */
export function moveLocal(local: LocalAdjust, dx: number, dy: number): LocalAdjust {
  return clampLocal({ ...local, x: local.x + dx, y: local.y + dy });
}

/** Resize from a corner drag, keeping the opposite corner anchored. */
export function resizeLocal(local: LocalAdjust, dw: number, dh: number): LocalAdjust {
  return clampLocal({ ...local, w: local.w + dw, h: local.h + dh });
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => clamp(v, 0, 1);

/** Neutral starting point for a fresh photo's locals. */
export function defaultLocals(): LocalAdjust[] {
  return [];
}

/** Preset starting points, so a local is useful the moment it is added. */
export const LOCAL_PRESETS: { id: string; label: string; make: () => LocalAdjust }[] = [
  { id: 'sky', label: 'Darken sky', make: () => ({ ...makeLocal('linear'), name: 'Sky', color: { exposure: -0.6, saturation: 0.1 } }) },
  { id: 'subject', label: 'Lift subject', make: () => ({ ...makeLocal('radial'), name: 'Subject', color: { exposure: 0.35, sharpen: 0.25 } }) },
  { id: 'dodge', label: 'Dodge', make: () => ({ ...makeLocal('radial'), name: 'Dodge', feather: 0.3, color: { exposure: 0.5 } }) },
  { id: 'burn', label: 'Burn', make: () => ({ ...makeLocal('radial'), name: 'Burn', feather: 0.3, color: { exposure: -0.5 } }) },
  { id: 'warmth', label: 'Add warmth', make: () => ({ ...makeLocal('radial'), name: 'Warmth', color: { temperature: 0.4 } }) },
  { id: 'soften', label: 'Soften skin', make: () => ({ ...makeLocal('radial'), name: 'Soften', color: { blur: 1.6, sharpen: 0 } }) },
];

/** A neutral colour object, for tests and UI resets. */
export function neutralLocalColor(): Partial<ColorSettings> {
  const d = defaultColor();
  return { exposure: d.exposure, contrast: d.contrast, saturation: d.saturation, temperature: d.temperature, tint: d.tint, gamma: 1, sharpen: 0, blur: 0 };
}
