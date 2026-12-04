/**
 * Direct-manipulation gizmo maths for the preview canvas.
 *
 * Pure functions so the drag behaviour (move / corner-scale / rotate) can be
 * tested without a DOM, exactly like lib/geometry.ts does for the crop box.
 * The gizmo reads a clip's *effective* transform at the playhead (keyframes
 * evaluated) so the outline always matches what the compositor paints.
 */
import type { Clip } from '../types';
import { clamp, evalKeyframes } from './utils';
import { clipFrameRect, rotatePoint, unrotatePoint, type Box } from './geometry';

export const GIZMO_SCALE_MIN = 0.1;
export const GIZMO_SCALE_MAX = 4;
export const GIZMO_POS_LIMIT = 2;
/** Distance (in frame widths) within which a drag snaps to the centre line. */
export const SNAP_THRESHOLD = 0.012;

export interface Transform { x: number; y: number; scale: number; rotation: number; opacity: number }

/** The transform actually shown at `local` seconds, with keyframes applied. */
export function effectiveTransform(clip: Clip, local: number): Transform {
  return {
    x: evalKeyframes(clip.keyframes.x, local, clip.x),
    y: evalKeyframes(clip.keyframes.y, local, clip.y),
    scale: evalKeyframes(clip.keyframes.scale, local, clip.scale),
    rotation: evalKeyframes(clip.keyframes.rotation, local, clip.rotation),
    opacity: evalKeyframes(clip.keyframes.opacity, local, clip.opacity),
  };
}

/** Snap a position axis to 0 when it is close enough to the centre line. */
export function snapAxis(v: number, threshold = SNAP_THRESHOLD): number {
  return Math.abs(v) <= threshold ? 0 : v;
}

/** Move by a frame-space delta, clamped and optionally centre-snapped. */
export function movePatch(start: Transform, dxF: number, dyF: number, snap = true): { x: number; y: number } {
  let x = clamp(start.x + dxF, -GIZMO_POS_LIMIT, GIZMO_POS_LIMIT);
  let y = clamp(start.y + dyF, -GIZMO_POS_LIMIT, GIZMO_POS_LIMIT);
  if (snap) { x = snapAxis(x); y = snapAxis(y); }
  return { x, y };
}

/**
 * Scale from a corner drag: the ratio of the pointer's distance from the box
 * centre now vs. at the start. Works at any rotation because it only uses
 * distances. A degenerate start (pointer on the centre) falls back to 1.
 */
export function scaleFromDrag(
  startScale: number, cx: number, cy: number,
  sx: number, sy: number, px: number, py: number,
): number {
  const d0 = Math.hypot(sx - cx, sy - cy);
  const d1 = Math.hypot(px - cx, py - cy);
  if (d0 < 1e-4) return clamp(startScale, GIZMO_SCALE_MIN, GIZMO_SCALE_MAX);
  return clamp(startScale * (d1 / d0), GIZMO_SCALE_MIN, GIZMO_SCALE_MAX);
}

/** Normalise an angle to (-180, 180]. */
export function normAngle(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/**
 * Rotation from a handle drag: the change in the pointer's angle about the box
 * centre, added to the starting rotation. `snap` rounds to 15° steps (Shift).
 */
export function rotationFromDrag(
  cx: number, cy: number, sx: number, sy: number, px: number, py: number,
  startRotation: number, snap = false,
): number {
  const a0 = Math.atan2(sy - cy, sx - cx);
  const a1 = Math.atan2(py - cy, px - cx);
  let deg = normAngle(startRotation + ((a1 - a0) * 180) / Math.PI);
  if (snap) deg = normAngle(Math.round(deg / 15) * 15);
  return deg;
}

/**
 * Approximate on-screen box for a text clip. Text has no asset rectangle, so we
 * estimate from the content and font size (size is a fraction of frame height).
 * Only the gizmo outline uses this — rendering measures glyphs exactly.
 */
export function textGizmoBox(clip: Clip, projW: number, projH: number, t: Transform): Box {
  const text = clip.text;
  const lines = (text?.content ?? '').split('\n');
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 1);
  const size = text?.size ?? 0.08;
  const ar = projH / Math.max(1, projW);
  const w = clamp(longest * size * 0.55 * ar, 0.08, 1.6) * t.scale;
  const h = clamp(lines.length * size * 1.25, 0.05, 1.6) * t.scale;
  return { x: 0.5 + t.x - w / 2, y: 0.5 + t.y - h / 2, w, h };
}

/** The gizmo box for any clip, in normalized frame coordinates. */
export function gizmoBoxFor(clip: Clip, srcW: number, srcH: number, projW: number, projH: number, t: Transform): Box {
  if (clip.text) return textGizmoBox(clip, projW, projH, t);
  return clipFrameRect(srcW, srcH, projW, projH, { ...clip, scale: t.scale, x: t.x, y: t.y });
}

/** Box centre in frame coordinates. */
export function boxCenter(b: Box): [number, number] { return [b.x + b.w / 2, b.y + b.h / 2]; }

/** The four corner points of a (possibly rotated) box, in frame coordinates. */
export function boxCorners(b: Box, rotation: number): [number, number][] {
  const [cx, cy] = boxCenter(b);
  const pts: [number, number][] = [
    [b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h],
  ];
  return pts.map(([x, y]) => rotatePoint(x, y, cx, cy, rotation));
}

/** Is a frame point inside the (possibly rotated) box? */
export function pointInBox(b: Box, rotation: number, fx: number, fy: number): boolean {
  const [cx, cy] = boxCenter(b);
  const [bx, by] = unrotatePoint(fx, fy, cx, cy, rotation);
  return bx >= b.x && bx <= b.x + b.w && by >= b.y && by <= b.y + b.h;
}
