/**
 * Timeline markers.
 *
 * Markers used to be bare numbers (`project.markers: number[]`). A marker list
 * where every entry looks the same is barely better than remembering a timecode,
 * so they carry an optional name and colour now.
 *
 * The on-disk format is unchanged for old files: `migrateMarkers()` accepts a
 * `number[]`, a `{ t, name?, color? }[]`, or a mix, and always returns the new
 * shape. Project files are versioned `1`, so this runs on every load path
 * (IndexedDB restore, `.lemonit` import, interchange) and keeps old projects
 * readable — no schema bump, no breaking change.
 */
import type { Marker } from '../types';

export const MARKER_COLORS = ['#f5d90a', '#4a9eff', '#4dd0a6', '#ff6b9d', '#9d6bff', '#ff8a5c'] as const;

/** Accept every historical shape and return the current one. */
export function migrateMarkers(raw: unknown): Marker[] {
  if (!Array.isArray(raw)) return [];
  const out: Marker[] = [];
  for (const item of raw) {
    if (typeof item === 'number' && isFinite(item)) {
      out.push({ t: item });
    } else if (item && typeof item === 'object') {
      const m = item as { t?: unknown; name?: unknown; color?: unknown };
      if (typeof m.t !== 'number' || !isFinite(m.t)) continue;
      const marker: Marker = { t: m.t };
      if (typeof m.name === 'string' && m.name.trim()) marker.name = m.name.trim().slice(0, 80);
      if (typeof m.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(m.color)) marker.color = m.color;
      out.push(marker);
    }
  }
  // De-duplicate by time (older code could add two at the same frame).
  const seen: Marker[] = [];
  for (const m of out.sort((a, b) => a.t - b.t)) {
    if (seen.some((s) => Math.abs(s.t - m.t) < 0.005)) continue;
    seen.push(m);
  }
  return seen;
}

export const markerTime = (m: Marker | number): number => (typeof m === 'number' ? m : m.t);

export function findMarkerAt(markers: Marker[], t: number, eps = 0.012): Marker | undefined {
  return markers.find((m) => Math.abs(m.t - t) <= eps);
}

/** Next / previous marker time strictly past the playhead. */
export function nextMarkerTime(markers: Marker[], t: number, dir: -1 | 1): number | undefined {
  const times = markers.map((m) => m.t).sort((a, b) => a - b);
  return dir > 0 ? times.find((x) => x > t + 0.01) : [...times].reverse().find((x) => x < t - 0.01);
}

export function markerLabel(m: Marker, format: (t: number) => string): string {
  return m.name ? `${m.name} — ${format(m.t)}` : `Marker at ${format(m.t)}`;
}
