/**
 * Subtitle import/export: SubRip (.srt), WebVTT (.vtt) and Advanced SubStation
 * Alpha (.ass/.ssa).
 *
 * Parsing is deliberately forgiving about the things real files get wrong —
 * BOMs, CRLF, comma decimal separators, missing blank lines, VTT cue settings,
 * HTML-ish inline tags — because a caption file that half-imports is worse than
 * one that refuses.
 */

export interface Cue {
  start: number;   // seconds
  end: number;     // seconds
  text: string;
  /** Optional speaker / style name (ASS) or VTT cue id. */
  name?: string;
  /** ASS alignment (numpad 1..9) or VTT align, when present. */
  align?: number;
}

export type SubtitleFormat = 'srt' | 'vtt' | 'ass';

export function detectSubtitleFormat(name: string, body = ''): SubtitleFormat {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'ass' || ext === 'ssa') return 'ass';
  if (ext === 'vtt') return 'vtt';
  if (ext === 'srt') return 'srt';
  if (/^﻿?\s*WEBVTT/.test(body)) return 'vtt';
  if (/\[Script Info\]/i.test(body)) return 'ass';
  return 'srt';
}

/** "00:01:02,500" | "00:01:02.500" | "01:02.500" | "1:02:03.45" → seconds. */
export function parseTimestamp(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  const m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d{1,3})?)$/);
  if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  const hms = s.match(/^(\d+(?:\.\d+)?)$/);
  if (hms) return Number(hms[1]);
  return null;
}

export function srtTimestamp(sec: number): string {
  const t = Math.max(0, sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const ms = Math.round((t - Math.floor(t)) * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  // Rounding 0.9996 up must not produce "…:60,000".
  if (ms === 1000) return srtTimestamp(Math.floor(t) + 1);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

export function vttTimestamp(sec: number): string {
  return srtTimestamp(sec).replace(',', '.');
}

/** ASS uses centiseconds and a single-digit hour field. */
export function assTimestamp(sec: number): string {
  const t = Math.max(0, sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.round((t - Math.floor(t)) * 100);
  if (cs === 100) return assTimestamp(Math.floor(t) + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

/** Strip the inline markup subtitle formats allow, keeping the words. */
export function stripTags(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')            // ASS override blocks
    .replace(/<[^>]+>/g, '')                 // SRT/VTT <i>, <b>, <c.class>, <v Name>
    .replace(/\\N|\\n/g, '\n')               // ASS hard/soft line breaks
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/** Speaker label from a VTT voice span, if any. */
function voiceName(text: string): string | undefined {
  const m = text.match(/<v(?:\.[^\s>]+)?\s+([^>]+)>/);
  return m ? m[1].trim() : undefined;
}

const ARROW = /^\s*(\S+)\s*-->\s*(\S+)(.*)$/;

function parseTimedCues(body: string, isVtt: boolean): Cue[] {
  const text = body.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const cues: Cue[] = [];
  let i = 0;
  let pendingId: string | undefined;
  while (i < lines.length) {
    const line = lines[i];
    const arrow = line.match(ARROW);
    if (!arrow) {
      if (line.trim() && !/^WEBVTT/.test(line) && !/^NOTE/.test(line) && !/^STYLE/.test(line) && !/^REGION/.test(line)) {
        pendingId = line.trim();
      }
      i++;
      continue;
    }
    const start = parseTimestamp(arrow[1]);
    const end = parseTimestamp(arrow[2]);
    const settings = arrow[3] ?? '';
    i++;
    const bodyLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== '' && !ARROW.test(lines[i])) {
      bodyLines.push(lines[i]);
      i++;
    }
    if (start === null || end === null || end <= start) { pendingId = undefined; continue; }
    const rawText = bodyLines.join('\n');
    const alignMatch = settings.match(/align:(start|center|end|left|right)/);
    const align = alignMatch
      ? ({ start: 7, left: 7, center: 8, end: 9, right: 9 } as Record<string, number>)[alignMatch[1]]
      : undefined;
    const cue: Cue = { start, end, text: stripTags(rawText) };
    const name = voiceName(rawText) ?? (isVtt ? undefined : pendingId && !/^\d+$/.test(pendingId) ? pendingId : undefined);
    if (name) cue.name = name;
    if (align) cue.align = align;
    if (cue.text) cues.push(cue);
    pendingId = undefined;
  }
  return cues;
}

function parseAss(body: string): Cue[] {
  const text = body.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  let fields = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
  const cues: Cue[] = [];
  let inEvents = false;
  for (const line of lines) {
    if (/^\[/.test(line)) { inEvents = /^\[events\]/i.test(line.trim()); continue; }
    if (!inEvents) continue;
    if (/^Format:/i.test(line)) {
      fields = line.slice(line.indexOf(':') + 1).split(',').map((x) => x.trim());
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;
    const rest = line.slice(line.indexOf(':') + 1).replace(/^\s/, '');
    // Text is the LAST field and may itself contain commas.
    const parts = rest.split(',');
    const head = parts.slice(0, fields.length - 1);
    const textField = fields[fields.length - 1].toLowerCase() === 'text'
      ? parts.slice(fields.length - 1).join(',')
      : parts[parts.length - 1];
    const get = (name: string) => head[fields.findIndex((f) => f.toLowerCase() === name.toLowerCase())]?.trim();
    const start = parseTimestamp(get('Start') ?? '');
    const end = parseTimestamp(get('End') ?? '');
    if (start === null || end === null || end <= start) continue;
    const alignBlock = textField.match(/\{[^}]*\\an(\d)/);
    const cue: Cue = { start, end, text: stripTags(textField) };
    const name = get('Name');
    if (name) cue.name = name;
    if (alignBlock) cue.align = Number(alignBlock[1]);
    if (cue.text) cues.push(cue);
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function parseSubtitles(body: string, format?: SubtitleFormat, name = ''): Cue[] {
  const fmt = format ?? detectSubtitleFormat(name, body);
  const cues = fmt === 'ass' ? parseAss(body) : parseTimedCues(body, fmt === 'vtt');
  return cues.sort((a, b) => a.start - b.start);
}

export function toSRT(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTimestamp(c.start)} --> ${srtTimestamp(c.end)}\n${c.text}\n`).join('\n');
}

export function toVTT(cues: Cue[]): string {
  const body = cues.map((c) => {
    const head = c.name ? `${c.name}\n` : '';
    const align = c.align === 7 ? ' align:left' : c.align === 9 ? ' align:right' : '';
    return `${head}${vttTimestamp(c.start)} --> ${vttTimestamp(c.end)}${align}\n${c.text}\n`;
  }).join('\n');
  return `WEBVTT\n\n${body}`;
}

const ASS_HEADER = `[Script Info]
Title: Lemonit subtitles
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Inter,64,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,3,1,2,80,80,80,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

export function toASS(cues: Cue[], opts: { width?: number; height?: number; font?: string; size?: number } = {}): string {
  let header = ASS_HEADER;
  if (opts.width) header = header.replace('PlayResX: 1920', `PlayResX: ${opts.width}`);
  if (opts.height) header = header.replace('PlayResY: 1080', `PlayResY: ${opts.height}`);
  if (opts.font) header = header.replace('Style: Default,Inter,', `Style: Default,${opts.font},`);
  if (opts.size) header = header.replace(/(Style: Default,[^,]+,)\d+,/, `$1${opts.size},`);
  const events = cues.map((c) => {
    const align = c.align && c.align >= 1 && c.align <= 9 ? `{\\an${c.align}}` : '';
    const text = align + c.text.replace(/\n/g, '\\N');
    return `Dialogue: 0,${assTimestamp(c.start)},${assTimestamp(c.end)},Default,${c.name ?? ''},0,0,0,,${text}`;
  }).join('\n');
  return header + events + '\n';
}

export function serializeSubtitles(cues: Cue[], format: SubtitleFormat, opts?: { width?: number; height?: number }): string {
  if (format === 'vtt') return toVTT(cues);
  if (format === 'ass') return toASS(cues, opts);
  return toSRT(cues);
}

/**
 * Drop overlaps by trimming the earlier cue, and clamp to the timeline. Editors
 * and burn-in renderers both misbehave when two cues claim the same instant.
 */
export function normalizeCues(cues: Cue[], duration = Infinity, minDuration = 0.2): Cue[] {
  const sorted = cues.slice().sort((a, b) => a.start - b.start);
  const out: Cue[] = [];
  for (const c of sorted) {
    const start = Math.max(0, Math.min(c.start, duration));
    let end = Math.max(start + minDuration, Math.min(c.end, duration));
    const prev = out[out.length - 1];
    if (prev && prev.end > start) prev.end = Math.max(prev.start + minDuration, start);
    if (end <= start) continue;
    out.push({ ...c, start, end });
  }
  return out;
}
