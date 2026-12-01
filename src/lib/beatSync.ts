/**
 * Beat-synced cutting: turn a detected beat grid into edit decisions.
 *
 * Pure functions over times so the behaviour is testable without a timeline.
 * The actions that apply them use the existing split/trim primitives, so a
 * beat cut is an ordinary set of clips afterwards — nothing special is stored
 * and export needs no new path.
 */
import type { BeatResult } from './beats';
import { beatGrid } from './beats';

export interface Span { start: number; duration: number }

/** Cut points strictly inside a clip, on every Nth beat. */
export function cutPoints(result: BeatResult, clip: Span, every = 1): number[] {
  const end = clip.start + clip.duration;
  return beatGrid(result, end, every).filter((t) => t > clip.start + 0.02 && t < end - 0.02);
}

/**
 * Snap a span's start and end to the nearest beat, keeping it at least one beat
 * long. Used by "make every clip a whole number of beats".
 */
export function snapSpan(result: BeatResult, clip: Span, minBeats = 1): Span {
  if (!result.bpm || !result.beats.length) return { ...clip };
  const period = 60 / result.bpm;
  const origin = result.beats[0];
  const toGrid = (t: number) => origin + Math.round((t - origin) / period) * period;
  const start = toGrid(clip.start);
  let end = toGrid(clip.start + clip.duration);
  if (end - start < period * minBeats) end = start + period * minBeats;
  return { start: r(start), duration: r(end - start) };
}

/**
 * Distribute `count` clips across consecutive beats, one clip per N beats.
 * Returns the start/duration each clip should take, in order.
 */
export function assignBeats(result: BeatResult, count: number, from: number, every = 1): Span[] {
  if (!result.bpm || count <= 0) return [];
  const period = (60 / result.bpm) * Math.max(1, Math.round(every));
  const out: Span[] = [];
  for (let i = 0; i < count; i++) out.push({ start: r(from + i * period), duration: r(period) });
  return out;
}

/**
 * Speed multiplier that makes a clip last exactly `beats` beats. Clamped to the
 * range the engine supports so the result is always renderable.
 */
export function speedForBeats(result: BeatResult, sourceDuration: number, beats: number): number {
  if (!result.bpm || beats <= 0 || sourceDuration <= 0) return 1;
  const want = (60 / result.bpm) * beats;
  const speed = sourceDuration / want;
  return r(Math.max(0.0625, Math.min(16, speed)));
}

/**
 * A "smart cut" plan: keep the loud parts of a clip and drop the quiet ones.
 * `regions` are the silent spans (from the existing silence detector), in
 * TIMELINE seconds. Padding keeps a breath around each kept section so words
 * are not clipped.
 */
export function keepRegions(clip: Span, silent: { start: number; end: number }[], padding = 0.06, minKeep = 0.15): Span[] {
  const end = clip.start + clip.duration;
  const cuts = silent
    .map((s) => ({ start: Math.max(clip.start, s.start + padding), end: Math.min(end, s.end - padding) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  let cursor = clip.start;
  for (const c of cuts) {
    if (c.start > cursor) out.push({ start: r(cursor), duration: r(c.start - cursor) });
    cursor = Math.max(cursor, c.end);
  }
  if (end > cursor) out.push({ start: r(cursor), duration: r(end - cursor) });
  return out.filter((s) => s.duration >= minKeep);
}

/** Total running time after a smart cut, for the UI's "saves N seconds" label. */
export function keptDuration(spans: Span[]): number {
  return r(spans.reduce((a, s) => a + s.duration, 0));
}

const r = (v: number) => Math.round(v * 1000) / 1000;
