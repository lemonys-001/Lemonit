/**
 * Repeat (loop) clips back-to-back with ripple. Pure: given a track and the
 * selected ids, returns a new clip array with N copies of each target inserted
 * immediately after it and later clips shifted right to make room. The whole
 * operation is one undo step in the caller. Mirrors the ripple behaviour of
 * duplicateClips so the timeline never overlaps.
 */
import type { Clip, Track } from '../types';
import { uid } from './utils';

export const REPEAT_MAX = 20;

export function repeatClipsInTrack(
  track: Pick<Track, 'clips'>,
  ids: string[],
  times: number,
): { clips: Clip[]; newIds: string[] } {
  const n = Math.max(1, Math.min(REPEAT_MAX, Math.round(times)));
  // Copy the clip objects so we can shift `start` without touching the input.
  const clips: Clip[] = track.clips.map((c) => ({ ...c }));
  const newIds: string[] = [];
  const targets = clips.filter((c) => ids.includes(c.id)).sort((a, b) => a.start - b.start);
  for (const clip of targets) {
    let insertAt = clip.start + clip.duration;
    for (let i = 0; i < n; i++) {
      const copy = JSON.parse(JSON.stringify(clip)) as Clip;
      copy.id = uid('clip');
      copy.start = insertAt;
      for (const other of clips) {
        if (other.id !== clip.id && other.start >= insertAt - 0.001) other.start += copy.duration;
      }
      clips.push(copy);
      newIds.push(copy.id);
      insertAt += copy.duration;
    }
  }
  clips.sort((a, b) => a.start - b.start);
  return { clips, newIds };
}
