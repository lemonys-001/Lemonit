/**
 * Track mix rules shared by the preview player, the Web Audio mixdown and the
 * FFmpeg fallback graph, so what you hear while editing is what gets exported.
 *
 * - solo: when any track is soloed, only soloed tracks are audible.
 * - duck: a track marked "duck" dips whenever another audible track has sound
 *   at that moment (the classic music-bed-under-dialogue automation).
 */
import type { Track } from '../types';

export type Region = [number, number];

/** Solo wins over everything except mute. */
export function isAudible(track: Track, tracks: Track[]): boolean {
  if (track.muted || track.kind === 'text') return false;
  const anySolo = tracks.some((t) => t.solo && !t.muted);
  return !anySolo || !!track.solo;
}

/** Times when a track other than `duckId` has audible material. */
export function duckRegions(tracks: Track[], duckId: string): Region[] {
  const spans: Region[] = [];
  for (const t of tracks) {
    if (t.id === duckId || t.duck || !isAudible(t, tracks)) continue;
    for (const c of t.clips) {
      if (c.assetId === null && !c.text) continue;
      spans.push([c.start, c.start + c.duration]);
    }
  }
  return mergeRegions(spans);
}

export function mergeRegions(spans: Region[]): Region[] {
  if (!spans.length) return [];
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const out: Region[] = [sorted[0].slice() as Region];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    const [s, e] = sorted[i];
    if (s <= last[1] + 1e-3) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export function inRegions(regions: Region[], t: number): boolean {
  for (const [s, e] of regions) if (t >= s && t < e) return true;
  return false;
}

/** Linear gain for a ducked track at absolute time `t`. */
export function duckGainAt(regions: Region[], t: number, duckDb: number): number {
  return inRegions(regions, t) ? Math.pow(10, duckDb / 20) : 1;
}

/**
 * FFmpeg `volume` expression reproducing the same automation. The fallback
 * graph has no per-sample automation, so the dip is spelled out as nested
 * if(between(t,..)) terms over the merged speech regions.
 */
export function duckVolumeExpr(regions: Region[], duckDb: number): string {
  const g = Math.pow(10, duckDb / 20);
  let expr = '1';
  for (let i = regions.length - 1; i >= 0; i--) {
    const [s, e] = regions[i];
    expr = `if(between(t\\,${s.toFixed(3)}\\,${e.toFixed(3)})\\,${g.toFixed(4)}\\,${expr})`;
  }
  return expr;
}
