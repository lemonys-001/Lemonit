/**
 * Store-facing wrappers for the direct-manipulation UI. These turn gizmo drags,
 * inspector sliders and the one-tap diamond into either static clip edits or
 * keyframes at the playhead, following the auto-key rules in keyframeNav.ts.
 */
import { useStore } from '../state/store';
import type { Clip, KeyframeProp, Project } from '../types';
import { clamp, evalKeyframes } from './utils';
import { effectiveTransform } from './gizmo';
import {
  TRANSFORM_PROPS, KEY_EPS, keyAt, hasTransformKeyAt, nextKeyTime, routeTransformPatch, writeKeyframe,
} from './keyframeNav';

function findClip(p: Project, id: string): Clip | null {
  for (const t of p.tracks) {
    const c = t.clips.find((x) => x.id === id);
    if (c) return c;
  }
  return null;
}

function selectedClip(): Clip | null {
  const s = useStore.getState();
  const id = s.selection[0];
  return id ? findClip(s.project, id) : null;
}

/** Local playhead time within a clip, plus whether the playhead is inside it. */
export function clipLocal(clip: Clip): { local: number; inClip: boolean } {
  const t = useStore.getState().time;
  return { local: clamp(t - clip.start, 0, clip.duration), inClip: t >= clip.start && t <= clip.start + clip.duration };
}

/**
 * Apply a transform edit. Animated properties (or all transform properties when
 * auto-key is on) become keyframes at the playhead; the rest are static values.
 * `history=false` is used for drag frames / slider sweeps where the caller has
 * already armed a single undo snapshot via beginHistory().
 */
export function applyTransformPatch(clipId: string, patch: Record<string, number>, history = false): void {
  const s = useStore.getState();
  const clip = findClip(s.project, clipId);
  if (!clip) return;
  const { local, inClip } = clipLocal(clip);
  const routed = routeTransformPatch(clip, patch, local, s.ui.autoKey, inClip);
  const apply = (p: Project) => {
    const c = findClip(p, clipId);
    if (!c) return;
    Object.assign(c, routed.staticPatch);
    for (const { prop, v } of routed.keys) writeKeyframe(c, prop, local, v);
  };
  if (history) s.commit(apply);
  else s.update(apply);
}

/**
 * The one-tap diamond: key every transform property at the playhead, or remove
 * those keys when they already exist (a toggle, like VN's filled/empty diamond).
 */
export function toggleTransformKeyframe(clipId?: string): void {
  const s = useStore.getState();
  const clip = clipId ? findClip(s.project, clipId) : selectedClip();
  if (!clip) return;
  const { local, inClip } = clipLocal(clip);
  if (!inClip) { s.toast('Move the playhead inside the clip to keyframe it', 'info'); return; }
  const eff = effectiveTransform(clip, local);
  const remove = hasTransformKeyAt(clip, local);
  s.commit((p) => {
    const c = findClip(p, clip.id);
    if (!c) return;
    for (const prop of TRANSFORM_PROPS) {
      if (remove) {
        const next = (c.keyframes[prop] ?? []).filter((k) => Math.abs(k.t - local) > KEY_EPS);
        if (next.length) c.keyframes[prop] = next;
        else delete c.keyframes[prop];
      } else {
        writeKeyframe(c, prop, local, eff[prop]);
      }
    }
  });
}

/** Per-property diamond in the inspector: add or remove one property's key. */
export function togglePropKeyframe(clipId: string, prop: KeyframeProp): void {
  const s = useStore.getState();
  const clip = findClip(s.project, clipId);
  if (!clip) return;
  const { local, inClip } = clipLocal(clip);
  if (!inClip) return;
  const existing = keyAt(clip, prop, local);
  if (existing) { s.removeKeyframe(clipId, prop, existing.t); return; }
  // Value shown at the playhead: keyframe-evaluated for any property, falling
  // back to the clip's static field (covers volume / tilt too).
  const fallback = (clip as unknown as Record<string, number>)[prop] ?? 0;
  s.setKeyframe(clipId, prop, local, evalKeyframes(clip.keyframes[prop], local, fallback));
}

/** Jump the playhead to the next/previous keyframe of the selected clip. */
export function gotoKeyframe(dir: 1 | -1): void {
  const s = useStore.getState();
  const clip = selectedClip();
  if (!clip) return;
  const { local } = clipLocal(clip);
  const target = nextKeyTime(clip, local, dir);
  if (target === null) return;
  s.setPlaying(false);
  s.setTime(clip.start + target);
}
