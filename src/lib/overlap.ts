/**
 * Track occupancy rules.
 *
 * A track is a single lane: two clips must never occupy the same time range.
 * Dragging used to write the raw pointer position straight into `clip.start`,
 * so a clip could be dropped on top of its neighbour and both would claim the
 * same frames (the exporter then composited them over each other).
 *
 * Two behaviours, matching a traditional NLE:
 *   - normal drag  -> the clip stops against its neighbour ("resolve")
 *   - Shift-drag   -> the dropped range wins and the neighbours are cut away
 *                     ("overwrite")
 *
 * Pure functions so the rules can be unit-tested without a DOM.
 */
import type { Clip } from '../types';

/** Smallest gap we tolerate between two clips, in seconds. */
export const EPS = 1e-3;

export function clipEnd(c: Clip): number {
  return c.start + c.duration;
}

export function overlaps(aStart: number, aDur: number, b: Clip): boolean {
  return aStart < clipEnd(b) - EPS && aStart + aDur > b.start + EPS;
}

/**
 * Nearest legal start for a moving clip, given where the pointer wants it.
 *
 * Clamping is direction-aware: moving right stops at the next clip's start,
 * moving left stops at the previous clip's end. That keeps a drag feeling
 * like it "bumps into" its neighbour instead of teleporting across it.
 */
export function resolveStart(
  others: Clip[],
  origStart: number,
  origDur: number,
  desired: number,
  duration: number,
): number {
  let start = Math.max(0, desired);
  if (start >= origStart) {
    // travelling right: cannot cross the first clip that begins after our old end
    for (const c of others) {
      if (c.start >= origStart + origDur - EPS) {
        start = Math.min(start, Math.max(0, c.start - duration));
      }
    }
  } else {
    // travelling left: cannot cross the last clip that ended before our old start
    for (const c of others) {
      if (clipEnd(c) <= origStart + EPS) {
        start = Math.max(start, clipEnd(c));
      }
    }
  }
  // A track that was already overlapping (older projects) must not get worse.
  if (others.some((c) => overlaps(start, duration, c))) {
    const free = (t: number) => t >= 0 && !others.some((c) => overlaps(t, duration, c));
    if (free(origStart)) return origStart;
    // walk outwards from the desired position for the closest free slot
    for (let d = 0.05; d <= 600; d += 0.05) {
      if (free(desired + d)) return desired + d;
      if (free(desired - d)) return Math.max(0, desired - d);
    }
    return origStart;
  }
  return start;
}

export interface OverwriteResult {
  /** Clips to keep, already trimmed. */
  keep: Clip[];
  /** Ids to delete entirely. */
  remove: string[];
  /** Extra pieces created when a clip was cut in two. */
  extra: Clip[];
}

/**
 * Cut away everything the dropped range covers. `makeId` is injected so tests
 * can produce deterministic ids.
 */
export function overwriteRange(
  others: Clip[],
  start: number,
  duration: number,
  makeId: () => string,
): OverwriteResult {
  const end = start + duration;
  const keep: Clip[] = [];
  const remove: string[] = [];
  const extra: Clip[] = [];

  for (const c of others) {
    if (!overlaps(start, duration, c)) { keep.push(c); continue; }
    const cEnd = clipEnd(c);
    const leftRoom = start - c.start;
    const rightRoom = cEnd - end;

    if (leftRoom > EPS && rightRoom > EPS) {
      // The drop lands in the middle: keep both sides.
      const right: Clip = {
        ...structuredClone(c),
        id: makeId(),
        start: end,
        duration: rightRoom,
        in: c.reversed ? c.in : c.in + (end - c.start) * c.speed,
        transitionOut: c.transitionOut,
      };
      right.transitionOut = c.transitionOut;
      const left: Clip = { ...c, duration: leftRoom, transitionOut: null };
      keep.push(left);
      extra.push(right);
      continue;
    }
    if (leftRoom > EPS) {
      keep.push({ ...c, duration: leftRoom, transitionOut: null });
      continue;
    }
    if (rightRoom > EPS) {
      const consumed = end - c.start;
      keep.push({
        ...c,
        start: end,
        duration: rightRoom,
        in: c.reversed ? c.in : c.in + consumed * c.speed,
      });
      continue;
    }
    remove.push(c.id);
  }
  return { keep, remove, extra };
}
