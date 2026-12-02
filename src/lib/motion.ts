/**
 * One-tap motion presets — the "Ken Burns" / auto-zoom / pan moves found in
 * CapCut, Resolve and Final Cut. They are pure keyframe writers: no engine
 * changes, so preview and export stay identical (the compositor already
 * evaluates scale/x/y keyframes). Coordinates use the engine convention where
 * clip.x/y are offsets from centre (0 = centred) and scale 1 = 100%.
 */
import type { Clip, Keyframe, KeyframeProp } from '../types';

export interface MotionPreset { id: string; label: string; hint: string }

export const MOTION_PRESETS: MotionPreset[] = [
  { id: 'kenburns', label: 'Ken Burns', hint: 'Slow zoom in with a gentle diagonal drift' },
  { id: 'zoom-in', label: 'Zoom in', hint: 'Push in from 100% to 115%' },
  { id: 'zoom-out', label: 'Zoom out', hint: 'Pull back from 115% to 100%' },
  { id: 'pan-right', label: 'Pan right', hint: 'Drift from left to right' },
  { id: 'pan-left', label: 'Pan left', hint: 'Drift from right to left' },
  { id: 'none', label: 'None', hint: 'Remove motion keyframes' },
];

const kf = (t: number, v: number, ease: Keyframe['ease'] = 'easeInOut'): Keyframe => ({ t, v, ease });

/**
 * Build the keyframe patch for a preset. Motion presets own the scale/x/y
 * tracks; any other keyframe tracks (opacity, rotation, volume…) are preserved.
 * Returns a new object — never mutates the clip.
 */
export function motionKeyframes(
  clip: Pick<Clip, 'duration' | 'keyframes'>,
  id: string,
): Partial<Record<KeyframeProp, Keyframe[]>> {
  const d = Math.max(0.1, clip.duration);
  const base: Partial<Record<KeyframeProp, Keyframe[]>> = { ...clip.keyframes };
  delete base.scale;
  delete base.x;
  delete base.y;
  switch (id) {
    case 'kenburns':
      return {
        ...base,
        scale: [kf(0, 1), kf(d, 1.15)],
        x: [kf(0, -0.02), kf(d, 0.02)],
        y: [kf(0, 0.01), kf(d, -0.01)],
      };
    case 'zoom-in':
      return { ...base, scale: [kf(0, 1), kf(d, 1.15)] };
    case 'zoom-out':
      return { ...base, scale: [kf(0, 1.15), kf(d, 1)] };
    case 'pan-right':
      return { ...base, x: [kf(0, -0.06), kf(d, 0.06)] };
    case 'pan-left':
      return { ...base, x: [kf(0, 0.06), kf(d, -0.06)] };
    default:
      return base;
  }
}

/** True when the clip currently has any scale/x/y keyframes (a motion move). */
export function hasMotion(clip: Pick<Clip, 'keyframes'>): boolean {
  const k = clip.keyframes;
  return !!(k.scale?.length || k.x?.length || k.y?.length);
}
