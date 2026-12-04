/**
 * Keyframe helpers for the direct-manipulation UI: navigation between keys,
 * "is there a key at the playhead" tests, and the auto-key routing decision.
 *
 * Pure and DOM-free so the rules can be unit-tested. The store-facing wrappers
 * live in lib/transformActions.ts.
 */
import type { Clip, Keyframe, KeyframeProp } from '../types';

/** The transform properties the gizmo and the one-tap diamond key together. */
export const TRANSFORM_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'] as const;
export type TransformProp = (typeof TRANSFORM_PROPS)[number];

/** Tolerance for "a key sits at the playhead" — matches store.setKeyframe merge. */
export const KEY_EPS = 0.02;

/** Every keyframe on a clip, tagged with its property, sorted by time. */
export function keyList(clip: Clip): { prop: KeyframeProp; t: number; v: number }[] {
  const out: { prop: KeyframeProp; t: number; v: number }[] = [];
  for (const [prop, kfs] of Object.entries(clip.keyframes)) {
    for (const k of kfs ?? []) out.push({ prop: prop as KeyframeProp, t: k.t, v: k.v });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Sorted, de-duplicated key times across all properties. */
export function keyTimes(clip: Clip): number[] {
  const times = keyList(clip).map((k) => k.t);
  return [...new Set(times.map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
}

/** The next key time strictly after (dir=1) / before (dir=-1) `local`, or null. */
export function nextKeyTime(clip: Clip, local: number, dir: 1 | -1, eps = KEY_EPS): number | null {
  const times = keyTimes(clip);
  if (dir === 1) {
    for (const t of times) if (t > local + eps) return t;
    return null;
  }
  for (let i = times.length - 1; i >= 0; i--) if (times[i] < local - eps) return times[i];
  return null;
}

/** The key for `prop` at `local` (within eps), or null. */
export function keyAt(clip: Clip, prop: KeyframeProp, local: number, eps = KEY_EPS): Keyframe | null {
  return (clip.keyframes[prop] ?? []).find((k) => Math.abs(k.t - local) <= eps) ?? null;
}

/** True when every transform property has a key at `local` (the filled diamond). */
export function hasTransformKeyAt(clip: Clip, local: number, eps = KEY_EPS): boolean {
  return TRANSFORM_PROPS.every((p) => keyAt(clip, p, local, eps) !== null);
}

/** Which transform properties already have at least one key (auto-key targets). */
export function keyedTransformProps(clip: Clip): KeyframeProp[] {
  return TRANSFORM_PROPS.filter((p) => (clip.keyframes[p]?.length ?? 0) > 0);
}

/** Total number of keyframes on a clip. */
export function keyCount(clip: Clip): number {
  return keyList(clip).length;
}

export interface RoutedPatch {
  /** Properties to write as static clip values. */
  staticPatch: Record<string, number>;
  /** Properties to write as keyframes at the playhead instead. */
  keys: { prop: KeyframeProp; v: number }[];
}

/**
 * Decide how a transform edit is applied. A property that is already animated
 * (or any transform property when auto-key is on) is written as a keyframe at
 * the playhead; everything else stays a static value. Edits while the playhead
 * is outside the clip always fall back to static so nothing is keyed blindly.
 */
export function routeTransformPatch(
  clip: Clip, patch: Record<string, number>, local: number, autoKey: boolean, inClip: boolean,
): RoutedPatch {
  const staticPatch: Record<string, number> = { ...patch };
  const keys: { prop: KeyframeProp; v: number }[] = [];
  for (const prop of TRANSFORM_PROPS) {
    if (!(prop in patch)) continue;
    const animated = (clip.keyframes[prop]?.length ?? 0) > 0;
    if (inClip && (animated || autoKey)) {
      keys.push({ prop, v: patch[prop] });
      delete staticPatch[prop];
    }
  }
  return { staticPatch, keys };
}

/** Write a key into a draft clip, merging a near-existing key and keeping sort. */
export function writeKeyframe(clip: Clip, prop: KeyframeProp, t: number, v: number): void {
  const kfs = clip.keyframes[prop] ?? [];
  const existing = kfs.find((k) => Math.abs(k.t - t) < KEY_EPS);
  if (existing) existing.v = v;
  else kfs.push({ t, v, ease: 'linear' });
  kfs.sort((a, b) => a.t - b.t);
  clip.keyframes[prop] = kfs;
}
