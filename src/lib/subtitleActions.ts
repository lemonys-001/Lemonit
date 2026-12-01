/**
 * Subtitles ↔ timeline. Cues become real text clips (editable, styleable,
 * keyframable) rather than a locked caption track, and text clips export back
 * out to SRT / VTT / ASS.
 */
import type { Project } from '../types';
import { useStore } from '../state/store';
import { defaultText } from './defaults';
import { downloadBlob } from './utils';
import {
  normalizeCues, parseSubtitles, serializeSubtitles, detectSubtitleFormat,
  type Cue, type SubtitleFormat,
} from './subtitles';
import { withUsage } from './aiLabel';

export interface SubtitleStyle {
  font: string;
  /** Fraction of project height, matching TextStyle.size. */
  size: number;
  color: string;
  stroke: string | null;
  bg: string | null;
  align: 'left' | 'center' | 'right';
  /** Vertical position as a fraction from the top (0.85 = lower third). */
  y: number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  font: 'Inter', size: 0.055, color: '#ffffff', stroke: '#000000', bg: null,
  align: 'center', y: 0.86,
};

/** Every text clip that reads like a subtitle, in timeline order. */
export function cuesFromProject(project: Project): Cue[] {
  const cues: Cue[] = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (!clip.text?.content?.trim()) continue;
      cues.push({ start: clip.start, end: clip.start + clip.duration, text: clip.text.content });
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

export async function importSubtitleFile(file: File, style: SubtitleStyle = DEFAULT_SUBTITLE_STYLE): Promise<number> {
  const body = await file.text();
  const format = detectSubtitleFormat(file.name, body);
  const parsed = parseSubtitles(body, format, file.name);
  if (!parsed.length) throw new Error(`No usable cues found in ${file.name}. Check that it is a valid ${format.toUpperCase()} file.`);
  const s = useStore.getState();
  const duration = Math.max(1, ...s.project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
  const cues = normalizeCues(parsed, Math.max(duration, parsed[parsed.length - 1].end + 1));
  const trackId = s.project.tracks.find((t) => t.kind === 'text')?.id ?? s.addTrack('text');
  const project = useStore.getState().project;
  const h = project.settings.height;
  useStore.getState().beginHistory();
  for (const cue of cues) {
    const align = cue.align === 7 ? 'left' : cue.align === 9 ? 'right' : style.align;
    const id = useStore.getState().addClip(trackId, {
      name: cue.text.slice(0, 28) || 'Subtitle',
      start: cue.start,
      duration: Math.max(0.2, cue.end - cue.start),
      text: defaultText({
        content: cue.text, font: style.font, size: style.size, color: style.color,
        stroke: style.stroke, strokeWidth: 0.08, bg: style.bg, align,
        animation: 'none', shadow: true,
      }),
      y: (style.y - 0.5) * h,
    });
    // Remember where the words came from when the file was an AI caption export.
    if (/caption|whisper|auto/i.test(file.name)) {
      useStore.getState().updateClip(id, { ai: withUsage(undefined, 'captions', 'whisper') }, false);
    }
  }
  useStore.getState().toast(`Imported ${cues.length} subtitle${cues.length === 1 ? '' : 's'} from ${format.toUpperCase()}`, 'success');
  return cues.length;
}

export function exportSubtitleFile(format: SubtitleFormat): number {
  const s = useStore.getState();
  const cues = normalizeCues(cuesFromProject(s.project));
  if (!cues.length) throw new Error('There is no text on the timeline to export as subtitles.');
  const body = serializeSubtitles(cues, format, { width: s.project.settings.width, height: s.project.settings.height });
  const mime = format === 'vtt' ? 'text/vtt' : format === 'ass' ? 'text/x-ssa' : 'application/x-subrip';
  const name = `${s.project.name.replace(/[^\w\- ]+/g, '').trim() || 'subtitles'}.${format}`;
  downloadBlob(new Blob([body], { type: mime }), name);
  return cues.length;
}

/** Import AI captions straight from the caption panel without a file round-trip. */
export function cuesToTextClips(cues: Cue[], style: SubtitleStyle = DEFAULT_SUBTITLE_STYLE): number {
  const s = useStore.getState();
  const trackId = s.project.tracks.find((t) => t.kind === 'text')?.id ?? s.addTrack('text');
  const h = useStore.getState().project.settings.height;
  s.beginHistory();
  for (const cue of normalizeCues(cues)) {
    const id = useStore.getState().addClip(trackId, {
      name: cue.text.slice(0, 28) || 'Caption',
      start: cue.start, duration: Math.max(0.2, cue.end - cue.start),
      text: defaultText({
        content: cue.text, font: style.font, size: style.size, color: style.color,
        stroke: style.stroke, strokeWidth: 0.08, align: style.align, animation: 'none',
      }),
      y: (style.y - 0.5) * h,
      ai: withUsage(undefined, 'captions', 'whisper'),
    });
    void id;
  }
  return cues.length;
}
