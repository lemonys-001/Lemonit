/**
 * Layer ordering. The compositor paints video, then overlay, then text, and
 * within a kind it walks tracks in project order — so the LAST painted clip is
 * the one the user sees on top. The Layers panel has to present that same order
 * reversed (top of the list = front of the frame), and "bring forward" has to
 * mean "paint later", not "move up the array".
 *
 * Kept pure and separate so the panel, the keyboard shortcuts and the tests all
 * agree on what "forward" means.
 */
import type { Clip, Project, Track, TrackKind } from '../types';

export const PAINT_ORDER: Record<TrackKind, number> = { video: 0, overlay: 1, text: 2, audio: 3 };

export interface LayerRow {
  clip: Clip;
  track: Track;
  /** 0 = frontmost. */
  depth: number;
}

/** Visible layers, frontmost first. Audio is included but never paints. */
export function layerRows(project: Project): LayerRow[] {
  const painted = [...project.tracks]
    .filter((t) => t.kind !== 'audio')
    .sort((a, b) => PAINT_ORDER[a.kind] - PAINT_ORDER[b.kind]);
  const rows: LayerRow[] = [];
  for (const track of painted) {
    // Later start wins a tie only for display; painting order inside a track is
    // by start time, so mirror that exactly.
    const clips = [...track.clips].sort((a, b) => a.start - b.start);
    for (const clip of clips) rows.push({ clip, track, depth: 0 });
  }
  rows.reverse();
  rows.forEach((r, i) => { r.depth = i; });
  return rows;
}

/** Every layer including audio, frontmost first, for the panel list. */
export function allLayerRows(project: Project): LayerRow[] {
  const visual = layerRows(project);
  const audio: LayerRow[] = [];
  for (const track of project.tracks.filter((t) => t.kind === 'audio')) {
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) audio.push({ clip, track, depth: 0 });
  }
  const rows = [...visual, ...audio.reverse()];
  rows.forEach((r, i) => { r.depth = i; });
  return rows;
}

/**
 * Which track a clip should move to when the user brings it forward (+1) or
 * sends it back (-1). Returns null at the edge of its kind, so the caller can
 * offer to create a new track instead of silently doing nothing.
 */
export function neighbourTrack(project: Project, clip: Clip, dir: 1 | -1): Track | null {
  const current = project.tracks.find((t) => t.id === clip.trackId);
  if (!current || current.kind === 'audio') return null;
  const sameKind = project.tracks
    .filter((t) => t.kind === current.kind)
    .sort((a, b) => project.tracks.indexOf(a) - project.tracks.indexOf(b));
  const i = sameKind.findIndex((t) => t.id === current.id);
  // Painting walks same-kind tracks in project order, so a HIGHER index paints
  // later = further forward.
  const next = sameKind[i + dir];
  return next ?? null;
}

/** Human label for a layer row, matching what the timeline shows. */
export function layerLabel(clip: Clip): string {
  if (clip.text) return clip.text.content.slice(0, 40) || 'Text';
  if (clip.draw) return clip.name || 'Drawing';
  return clip.name;
}

export type LayerKindLabel = 'Video' | 'Overlay' | 'Text' | 'Audio';

export function layerKind(clip: Clip, track: Track): LayerKindLabel {
  if (clip.draw) return 'Overlay';
  if (clip.text) return 'Text';
  if (track.kind === 'audio') return 'Audio';
  if (track.kind === 'overlay') return 'Overlay';
  return 'Video';
}
