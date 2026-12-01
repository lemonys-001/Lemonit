/**
 * Pre-flight notes shown in the Export tab.
 *
 * Both of these were found by editing a real piece end to end: a plain trim
 * left a black hole in the middle, and a music bed longer than the picture
 * added a black tail. Neither is a bug, but both are surprising if nothing
 * tells you before you spend two minutes encoding.
 */
import type { Project } from '../types';
import { formatTime } from './utils';

export interface Advisory {
  kind: 'gap' | 'tail';
  text: string;
}

/** End of the last visible video frame (base + overlay video tracks). */
export function videoEnd(project: Project): number {
  let end = 0;
  for (const t of project.tracks) {
    if (t.hidden || (t.kind !== 'video' && t.kind !== 'overlay')) continue;
    for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  }
  return end;
}

/** End of the last audible clip. */
export function audioEnd(project: Project): number {
  let end = 0;
  for (const t of project.tracks) {
    if (t.muted || t.kind === 'text') continue;
    for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  }
  return end;
}

export function exportAdvisories(project: Project): Advisory[] {
  const out: Advisory[] = [];
  const vEnd = videoEnd(project);

  // holes in the base video track render as black
  const base = project.tracks.find((t) => t.kind === 'video' && !t.hidden && t.clips.length);
  if (base) {
    const sorted = [...base.clips].sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const c of sorted) {
      if (c.start > cursor + 0.05) {
        const len = c.start - cursor;
        out.push({
          kind: 'gap',
          text: `${len.toFixed(1)}s of black at ${formatTime(cursor)} on ${base.name}. Ripple trim (Q/W) closes a gap; plain trim (I/O) leaves it.`,
        });
      }
      cursor = Math.max(cursor, c.start + c.duration);
    }
  }

  const aEnd = audioEnd(project);
  if (vEnd > 0 && aEnd > vEnd + 0.05) {
    out.push({
      kind: 'tail',
      text: `Audio runs ${(aEnd - vEnd).toFixed(1)}s past the last video frame, so the export ends on black. Trim the audio, or add a shot to cover it.`,
    });
  }
  return out;
}
