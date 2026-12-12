/**
 * Timeline interchange: FCP 7 XML (xmeml), CMX 3600 EDL, FCPXML, and import of
 * CapCut / VN draft files.
 *
 * The neutral shape is `ParsedTimeline`, so every reader produces the same thing
 * and one writer path builds a Lemonit project from it. Frames are the unit of
 * truth in EDL and xmeml; seconds everywhere else. All time maths goes through
 * `framesToSeconds` so a 29.97 timeline does not drift by a frame per cut.
 */
import type { Asset, Clip, Project, TrackKind } from '../types';
import { defaultText, makeClip, makeTrack } from './defaults';
import { migrateMarkers } from './markers';
import { uid } from './utils';
import {
  child, childText, children, find, findAll, node, parseXml, xmlDocument, type XmlNode,
} from './xml';

export interface ParsedClip {
  name: string;
  /** Source file name or path as the other editor recorded it. */
  file: string;
  /** Timeline position, seconds. */
  start: number;
  /** Source in-point, seconds. */
  in: number;
  /** Timeline duration, seconds. */
  duration: number;
  kind: 'video' | 'audio' | 'text';
  text?: string;
  speed?: number;
  volume?: number;
  /** Transition placed before this clip, when the format records one. */
  transition?: { type: string; duration: number };
}

export interface ParsedTrack {
  kind: TrackKind;
  name: string;
  clips: ParsedClip[];
}

export interface ParsedTimeline {
  name: string;
  fps: number;
  width: number;
  height: number;
  duration: number;
  tracks: ParsedTrack[];
  markers: number[];
  source: string;
  /** Honest limitations of this particular import. */
  warnings: string[];
}

export function framesToSeconds(frames: number, fps: number): number {
  return frames / (fps || 30);
}

export function secondsToFrames(sec: number, fps: number): number {
  return Math.round(sec * (fps || 30));
}

/** Drop-frame-aware timecode. 29.97 DF skips frame numbers 0 and 1 each minute. */
export function framesToTimecode(frames: number, fps: number, dropFrame = false): string {
  const f = Math.max(0, Math.round(frames));
  const nominal = Math.round(fps);
  if (dropFrame && (nominal === 30 || nominal === 60)) {
    // SMPTE: renumber by adding back the frame numbers that were skipped.
    const drop = nominal === 30 ? 2 : 4;
    const per10Min = nominal * 600 - drop * 9;
    const perMin = nominal * 60 - drop;
    const d = Math.floor(f / per10Min);
    const m = f % per10Min;
    const adjusted = f + drop * 9 * d + (m > drop ? drop * Math.floor((m - drop) / perMin) : 0);
    const p = (n: number) => String(n).padStart(2, '0');
    const ff = adjusted % nominal;
    const ss = Math.floor(adjusted / nominal) % 60;
    const mm = Math.floor(adjusted / (nominal * 60)) % 60;
    const hh = Math.floor(adjusted / (nominal * 3600)) % 24;
    return `${p(hh)}:${p(mm)}:${p(ss)};${p(ff)}`;
  }
  const p = (n: number) => String(n).padStart(2, '0');
  const ff = f % nominal;
  const total = Math.floor(f / nominal);
  return `${p(Math.floor(total / 3600))}:${p(Math.floor((total % 3600) / 60))}:${p(total % 60)}:${p(ff)}`;
}

export function timecodeToFrames(tc: string, fps: number): number {
  const parts = tc.trim().split(/[:;]/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return 0;
  const [h, m, s, f] = parts;
  const nominal = Math.round(fps);
  const drop = tc.includes(';') && (nominal === 30 || nominal === 60);
  const totalMinutes = h * 60 + m;
  let frames = ((h * 3600 + m * 60 + s) * nominal) + f;
  if (drop) {
    const dropPerMin = nominal === 30 ? 2 : 4;
    frames -= dropPerMin * (totalMinutes - Math.floor(totalMinutes / 10));
  }
  return frames;
}

// ---------------------------------------------------------------------------
// FCP 7 XML (xmeml) — Premiere, Resolve, FCP 7 all read this
// ---------------------------------------------------------------------------

function rateNode(fps: number): XmlNode {
  const ntsc = Math.abs(fps - Math.round(fps)) > 0.01;
  return node('rate', {}, [
    node('timebase', {}, [], String(Math.round(fps))),
    node('ntsc', {}, [], ntsc ? 'TRUE' : 'FALSE'),
  ]);
}

export function toFCP7XML(project: Project, assets: Record<string, Asset>): string {
  const fps = project.settings.fps;
  const total = project.tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
  const fileNodes = new Map<string, XmlNode>();
  const mediaTracks: XmlNode[] = [];

  for (const kind of ['video', 'audio'] as const) {
    const tracks = project.tracks.filter((t) => (kind === 'audio' ? t.kind === 'audio' : t.kind !== 'audio'));
    for (const track of tracks) {
      const items: XmlNode[] = [];
      for (const clip of track.clips) {
        if (kind === 'video' && clip.assetId && assets[clip.assetId]?.kind === 'audio') continue;
        const asset = clip.assetId ? assets[clip.assetId] : null;
        if (kind === 'audio' && asset && asset.kind === 'image') continue;
        const srcFrames = secondsToFrames(clip.in, fps);
        const durFrames = secondsToFrames(clip.duration * clip.speed, fps);
        const startFrames = secondsToFrames(clip.start, fps);
        const fileId = asset ? `file-${asset.id}` : `file-${clip.id}`;
        if (asset && !fileNodes.has(fileId)) {
          fileNodes.set(fileId, node('file', { id: fileId }, [
            node('name', {}, [], asset.name),
            node('pathurl', {}, [], `file://localhost/${encodeURIComponent(asset.name)}`),
            rateNode(fps),
            node('duration', {}, [], String(secondsToFrames(asset.duration, fps))),
            node('media', {}, [
              asset.kind === 'audio'
                ? node('audio', {}, [node('channelcount', {}, [], '2')])
                : node('video', {}, [
                  node('samplecharacteristics', {}, [
                    node('width', {}, [], String(asset.width || project.settings.width)),
                    node('height', {}, [], String(asset.height || project.settings.height)),
                  ]),
                ]),
            ]),
          ]));
        }
        const children2 = [
          node('name', {}, [], clip.name),
          rateNode(fps),
          node('duration', {}, [], String(durFrames)),
          node('start', {}, [], String(startFrames)),
          node('end', {}, [], String(startFrames + secondsToFrames(clip.duration, fps))),
          node('in', {}, [], String(srcFrames)),
          node('out', {}, [], String(srcFrames + durFrames)),
        ];
        if (asset) children2.push(node('file', { id: fileId }));
        if (clip.text) {
          children2.push(node('effect', {}, [
            node('name', {}, [], 'Text'),
            node('effectid', {}, [], 'Text'),
            node('effecttype', {}, [], 'generator'),
            node('mediatype', {}, [], 'video'),
            node('parameter', { authoringApp: 'Lemonit' }, [
              node('parameterid', {}, [], 'str'),
              node('name', {}, [], 'Text'),
              node('value', {}, [], clip.text.content),
            ]),
          ]));
        }
        if (kind === 'audio') {
          children2.push(node('sourcetrack', {}, [
            node('mediatype', {}, [], 'audio'),
            node('trackindex', {}, [], '1'),
          ]));
          children2.push(node('filter', {}, [
            node('effect', {}, [
              node('name', {}, [], 'Audio Levels'),
              node('effectid', {}, [], 'audiolevels'),
              node('effecttype', {}, [], 'audiolevels'),
              node('mediatype', {}, [], 'audio'),
              node('parameter', {}, [
                node('parameterid', {}, [], 'level'),
                node('value', {}, [], String(clip.volume)),
              ]),
            ]),
          ]));
        }
        items.push(node('clipitem', { id: `clipitem-${clip.id}` }, children2));
      }
      mediaTracks.push(node('track', {}, items));
    }
  }

  const videoTracks = mediaTracks.slice(0, project.tracks.filter((t) => t.kind !== 'audio').length);
  const audioTracks = mediaTracks.slice(videoTracks.length);
  const sequence = node('sequence', { id: `sequence-${project.id}` }, [
    node('name', {}, [], project.name),
    node('duration', {}, [], String(secondsToFrames(total, fps))),
    rateNode(fps),
    node('timecode', {}, [rateNode(fps), node('string', {}, [], '01:00:00:00'), node('frame', {}, [], String(Math.round(3600 * fps)))]),
    node('media', {}, [
      node('video', {}, [
        node('format', {}, [node('samplecharacteristics', {}, [
          rateNode(fps),
          node('width', {}, [], String(project.settings.width)),
          node('height', {}, [], String(project.settings.height)),
          node('pixelaspectratio', {}, [], 'square'),
          node('fielddominance', {}, [], 'none'),
        ])]),
        ...videoTracks,
      ]),
      node('audio', {}, audioTracks),
    ]),
    ...project.markers.map((m) => node('marker', {}, [
      node('name', {}, [], m.name || `Marker ${Math.round(m.t * 100) / 100}s`),
      node('in', {}, [], String(secondsToFrames(m.t, fps))),
      node('out', {}, [], '-1'),
    ])),
  ]);

  const root = node('xmeml', { version: '5' }, [
    node('project', {}, [node('name', {}, [], project.name), node('children', {}, [sequence])]),
    ...fileNodes.values(),
  ]);
  return xmlDocument(root, '<!DOCTYPE xmeml>');
}

function readRate(n: XmlNode | undefined, fallback: number): number {
  if (!n) return fallback;
  const tb = Number(childText(n, 'timebase', String(fallback)));
  const ntsc = childText(n, 'ntsc', 'FALSE').toUpperCase() === 'TRUE';
  if (!Number.isFinite(tb) || tb <= 0) return fallback;
  return ntsc ? tb / 1.001 : tb;
}

export function fromFCP7XML(text: string): ParsedTimeline {
  const doc = parseXml(text);
  const seq = find(doc, 'sequence');
  if (!seq) throw new Error('No <sequence> found — this does not look like an FCP 7 XML timeline.');
  const fps = readRate(child(seq, 'rate'), 30);
  const format = find(seq, 'samplecharacteristics');
  const width = Number(childText(format ?? seq, 'width', '1920')) || 1920;
  const height = Number(childText(format ?? seq, 'height', '1080')) || 1080;
  const files = new Map<string, { name: string; path: string }>();
  for (const f of findAll(doc, 'file')) {
    const id = f.attrs.id;
    if (!id) continue;
    const name = childText(f, 'name', '');
    const path = childText(f, 'pathurl', '');
    if (name || path) files.set(id, { name, path: decodeURIComponent(path.replace(/^file:\/\/(localhost)?\//, '')) });
  }
  const tracks: ParsedTrack[] = [];
  const warnings: string[] = [];
  const media = child(seq, 'media');
  for (const kind of ['video', 'audio'] as const) {
    const section = media ? child(media, kind) : undefined;
    if (!section) continue;
    children(section, 'track').forEach((tr, ti) => {
      const clips: ParsedClip[] = [];
      for (const item of children(tr, 'clipitem')) {
        const startF = Number(childText(item, 'start', '0'));
        const endF = Number(childText(item, 'end', '0'));
        const inF = Number(childText(item, 'in', '0'));
        const outF = Number(childText(item, 'out', '0'));
        if (endF <= startF || startF < 0) continue;
        const fileRef = child(item, 'file');
        const ref = fileRef?.attrs.id ? files.get(fileRef.attrs.id) : undefined;
        const name = childText(item, 'name', ref?.name || 'Clip');
        const effectText = findAll(item, 'parameter').find((p) => childText(p, 'parameterid') === 'str');
        const clip: ParsedClip = {
          name,
          file: ref?.path || ref?.name || name,
          start: framesToSeconds(startF, fps),
          in: framesToSeconds(inF, fps),
          duration: framesToSeconds(endF - startF, fps),
          kind: effectText ? 'text' : kind,
        };
        if (effectText) clip.text = childText(effectText, 'value', '');
        const level = findAll(item, 'parameter').find((p) => childText(p, 'parameterid') === 'level');
        if (level) clip.volume = Number(childText(level, 'value', '1'));
        const trans = children(item, 'transitionitem');
        if (trans.length) warnings.push(`Transition on "${name}" was not imported; Lemonit transitions are set per clip.`);
        if (outF > inF && Math.abs((outF - inF) - (endF - startF)) > 1) {
          clip.speed = (outF - inF) / (endF - startF);
        }
        clips.push(clip);
      }
      if (clips.length) tracks.push({ kind, name: `${kind === 'video' ? 'V' : 'A'}${ti + 1}`, clips });
    });
  }
  const markers = findAll(seq, 'marker')
    .map((m) => framesToSeconds(Number(childText(m, 'in', '0')), fps))
    .filter((t) => t >= 0);
  const duration = tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
  if (findAll(seq, 'filter').length) warnings.push('Filters and colour corrections are not transferred by FCP 7 XML; re-grade in Lemonit.');
  return { name: childText(seq, 'name', 'Imported timeline'), fps, width, height, duration, tracks, markers, source: 'FCP 7 XML', warnings };
}

// ---------------------------------------------------------------------------
// CMX 3600 EDL
// ---------------------------------------------------------------------------

export function toEDL(project: Project, assets: Record<string, Asset>, opts: { title?: string; dropFrame?: boolean } = {}): string {
  const fps = project.settings.fps;
  const df = opts.dropFrame ?? Math.abs(fps - 29.97) < 0.02;
  const lines = [`TITLE: ${opts.title ?? project.name}`, `FCM: ${df ? 'DROP FRAME' : 'NON-DROP FRAME'}`, ''];
  let event = 1;
  const videoTracks = project.tracks.filter((t) => t.kind !== 'audio');
  for (const track of videoTracks) {
    const sorted = track.clips.slice().sort((a, b) => a.start - b.start);
    for (const clip of sorted) {
      const asset = clip.assetId ? assets[clip.assetId] : null;
      const hasVideo = !asset || asset.kind !== 'audio';
      const hasAudio = !!asset && asset.kind !== 'image';
      const chan = hasVideo && hasAudio ? 'B' : hasAudio ? 'A' : 'V';
      const reel = (asset?.name ?? clip.name).replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase() || 'AX';
      const srcIn = secondsToFrames(clip.in, fps);
      const srcOut = srcIn + secondsToFrames(clip.duration * clip.speed, fps);
      const recIn = secondsToFrames(clip.start, fps);
      const recOut = recIn + secondsToFrames(clip.duration, fps);
      lines.push(
        `${String(event).padStart(3, '0')}  ${reel.padEnd(8)} ${chan.padEnd(5)} C        ` +
        `${framesToTimecode(srcIn, fps, df)} ${framesToTimecode(srcOut, fps, df)} ` +
        `${framesToTimecode(recIn, fps, df)} ${framesToTimecode(recOut, fps, df)}`,
      );
      lines.push(`* FROM CLIP NAME: ${asset?.name ?? clip.name}`);
      if (clip.speed !== 1) lines.push(`* M2 ${reel.padEnd(8)} ${(clip.speed * fps).toFixed(0)}`);
      if (clip.text) lines.push(`* LOC: ${framesToTimecode(recIn, fps, df)} WHITE ${clip.text.content.replace(/\n/g, ' ').slice(0, 60)}`);
      lines.push('');
      event++;
    }
  }
  return lines.join('\n');
}

export function fromEDL(text: string, fps = 30): ParsedTimeline {
  const lines = text.split(/\r?\n/);
  const title = lines.find((l) => /^TITLE:/i.test(l))?.slice(6).trim() || 'EDL import';
  const df = /DROP FRAME/i.test(text) && !/NON-DROP/i.test(text);
  const rate = df ? 29.97 : fps;
  const video: ParsedClip[] = [];
  const audio: ParsedClip[] = [];
  const warnings: string[] = [];
  let pendingName = '';
  let pendingSpeed: number | undefined;
  const eventRe = /^\s*(\d{1,4})\s+(\S+)\s+(V|A|A2|B|AA|AA\/V|W\d*)\s+(C|D|W\d+|K)\s+(?:O\s+)?(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})\s+(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})\s+(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})\s+(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})/;
  for (const line of lines) {
    const m = line.match(eventRe);
    if (m) {
      const srcIn = timecodeToFrames(m[5], rate);
      const srcOut = timecodeToFrames(m[6], rate);
      const recIn = timecodeToFrames(m[7], rate);
      const recOut = timecodeToFrames(m[8], rate);
      if (recOut <= recIn) continue;
      const clip: ParsedClip = {
        name: pendingName || m[2],
        file: pendingName || m[2],
        start: framesToSeconds(recIn, rate),
        in: framesToSeconds(srcIn, rate),
        duration: framesToSeconds(recOut - recIn, rate),
        kind: m[3] === 'V' ? 'video' : m[3] === 'B' || m[3] === 'AA/V' ? 'video' : 'audio',
      };
      if (pendingSpeed) clip.speed = pendingSpeed;
      if (m[3] === 'B' || m[3] === 'AA' || m[3] === 'AA/V') {
        audio.push({ ...clip, kind: 'audio' });
        warnings.push(`Event ${m[1]} carries both video and audio; it was split onto two tracks.`);
      }
      (clip.kind === 'audio' ? audio : video).push(clip);
      pendingName = '';
      pendingSpeed = undefined;
      continue;
    }
    const name = line.match(/^\*\s*FROM CLIP NAME:\s*(.+)$/i);
    if (name) { pendingName = name[1].trim(); continue; }
    const speed = line.match(/^\*\s*M2\s+\S+\s+(-?[\d.]+)/i);
    if (speed) { pendingSpeed = Number(speed[1]) / Math.round(rate); continue; }
    if (/^\*\s*(ASC|BL|ASC_SOP|ASC_SAT)/i.test(line)) warnings.push('ASC CDL colour values in the EDL were not applied; re-grade in Lemonit.');
  }
  const tracks: ParsedTrack[] = [];
  if (video.length) tracks.push({ kind: 'video', name: 'V1', clips: video });
  if (audio.length) tracks.push({ kind: 'audio', name: 'A1', clips: audio });
  const duration = [...video, ...audio].reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  if (!tracks.length) throw new Error('No CMX 3600 events found in this EDL.');
  warnings.push('An EDL stores reel names, not files: match each clip to media in the bin.');
  return { name: title, fps: rate, width: 1920, height: 1080, duration, tracks, markers: [], source: 'CMX 3600 EDL', warnings };
}

// ---------------------------------------------------------------------------
// FCPXML (Final Cut Pro X / Resolve / Premiere read 1.8+)
// ---------------------------------------------------------------------------

/** FCPXML writes every time as a rational string like "15015/500s". */
export function rational(sec: number, fps: number): string {
  if (!Number.isFinite(sec) || sec === 0) return '0s';
  // Quantise to the frame grid, then express as an exact fraction.
  const frames = Math.round(sec * fps);
  // NTSC rates are exactly n*1000/1001, so 29.97 frames are 1001/30000 s.
  const ntsc = Math.abs(fps - Math.round(fps)) > 0.01;
  const den = ntsc ? Math.round(fps * 1001) : Math.round(fps);
  const num = ntsc ? frames * 1001 : frames;
  const g = gcd(Math.abs(num), den);
  return `${num / g}/${den / g}s`;
}

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a || 1; }

export function parseRational(s: string | undefined, fps = 30): number {
  if (!s) return 0;
  const t = s.trim();
  if (t.endsWith('s')) {
    const body = t.slice(0, -1);
    if (body.includes('/')) {
      const [n, d] = body.split('/').map(Number);
      return d ? n / d : 0;
    }
    return Number(body) || 0;
  }
  // Bare frame counts appear in some exports.
  const n = Number(t);
  return Number.isFinite(n) ? n / fps : 0;
}

export function toFCPXML(project: Project, assets: Record<string, Asset>): string {
  const fps = project.settings.fps;
  const frameDuration = rational(1 / fps, fps);
  const resources: XmlNode[] = [
    node('format', {
      id: 'r1', name: `FFVideoFormat${project.settings.height}p${Math.round(fps * 100) / 100}`,
      frameDuration, width: project.settings.width, height: project.settings.height,
      colorSpace: '1-1-1 (Rec. 709)',
    }),
  ];
  const used = new Map<string, string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const asset = clip.assetId ? assets[clip.assetId] : null;
      if (!asset || used.has(asset.id)) continue;
      const rid = `r${used.size + 2}`;
      used.set(asset.id, rid);
      const hasVideo = asset.kind !== 'audio';
      const hasAudio = asset.kind !== 'image';
      resources.push(node('asset', {
        id: rid, name: asset.name.replace(/\.[^.]+$/, ''),
        src: `file:///${encodeURIComponent(asset.name)}`,
        start: '0s', duration: rational(asset.duration || clip.duration, fps),
        hasVideo: hasVideo ? '1' : '0', hasAudio: hasAudio ? '1' : '0',
        format: 'r1', audioSources: '1', audioChannels: '2',
      }));
    }
  }
  const spineChildren: XmlNode[] = [];
  const mainTrack = project.tracks.find((t) => t.kind === 'video') ?? project.tracks[0];
  const others = project.tracks.filter((t) => t !== mainTrack);
  const makeClipNode = (clip: Clip, lane?: number): XmlNode => {
    const asset = clip.assetId ? assets[clip.assetId] : null;
    const rid = asset ? used.get(asset.id) : undefined;
    const attrs: Record<string, string | number> = {
      name: clip.name, offset: rational(clip.start, fps),
      duration: rational(clip.duration, fps), start: rational(clip.in, fps),
    };
    if (rid) attrs.ref = rid;
    if (lane !== undefined) attrs.lane = lane;
    const kids: XmlNode[] = [];
    if (clip.speed !== 1) kids.push(node('timeMap', {}, [
      node('timept', { time: '0s', value: '0s', interp: 'linear' }),
      node('timept', { time: rational(clip.duration, fps), value: rational(clip.duration * clip.speed, fps), interp: 'linear' }),
    ]));
    if (clip.text) kids.push(node('title', { name: clip.text.content.slice(0, 40), lane: (lane ?? 0) + 1, offset: rational(clip.start, fps), duration: rational(clip.duration, fps) }, [
      node('text', {}, [node('text-style', { ref: 'ts1' }, [], clip.text.content)]),
    ]));
    if (clip.volume !== 1) kids.push(node('adjust-volume', { amount: `${Math.round(20 * Math.log10(Math.max(0.001, clip.volume)))}dB` }));
    if (!rid) {
      return node('gap', { name: clip.name, offset: attrs.offset, duration: attrs.duration, start: '0s' }, kids);
    }
    return node(asset && asset.kind === 'audio' ? 'audio' : 'asset-clip', attrs, kids);
  };
  if (mainTrack) {
    const sorted = mainTrack.clips.slice().sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const clip of sorted) {
      if (clip.start > cursor + 1e-6) {
        spineChildren.push(node('gap', { name: 'Gap', offset: rational(cursor, fps), duration: rational(clip.start - cursor, fps), start: '0s' }));
      }
      spineChildren.push(makeClipNode(clip));
      cursor = Math.max(cursor, clip.start + clip.duration);
    }
    others.forEach((track, i) => {
      for (const clip of track.clips) spineChildren.push(makeClipNode(clip, i + 1));
    });
  }
  const total = project.tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
  const sequence = node('sequence', { format: 'r1', tcStart: '0s', tcFormat: 'NDF', duration: rational(total, fps) }, [
    node('spine', {}, spineChildren),
  ]);
  const event = node('event', { name: `${project.name} event` }, [node('project', { name: project.name }, [sequence])]);
  const root = node('fcpxml', { version: '1.10' }, [
    node('resources', {}, resources),
    node('library', {}, [event]),
  ]);
  return xmlDocument(root, '<!DOCTYPE fcpxml>');
}

export function fromFCPXML(text: string): ParsedTimeline {
  const doc = parseXml(text);
  if (!find(doc, 'fcpxml')) throw new Error('No <fcpxml> root — this is not a Final Cut Pro XML file.');
  const format = find(doc, 'format');
  const frameDuration = parseRational(format?.attrs.frameDuration, 30);
  const fps = frameDuration > 0 ? Math.round((1 / frameDuration) * 1000) / 1000 : 30;
  const width = Number(format?.attrs.width ?? 1920) || 1920;
  const height = Number(format?.attrs.height ?? 1080) || 1080;
  const assetsById = new Map<string, { name: string; src: string; hasAudio: boolean }>();
  for (const a of findAll(doc, 'asset')) {
    if (!a.attrs.id) continue;
    assetsById.set(a.attrs.id, {
      name: a.attrs.name ?? '',
      src: decodeURIComponent((a.attrs.src ?? '').replace(/^file:\/\/\/?/, '')),
      hasAudio: a.attrs.hasAudio !== '0',
    });
  }
  const tracks = new Map<number, ParsedClip[]>();
  const warnings: string[] = [];
  const spine = find(doc, 'spine');
  if (!spine) throw new Error('This FCPXML has no <spine>; nothing to import.');

  const walk = (parent: XmlNode, baseOffset: number, laneBase: number) => {
    let cursor = baseOffset;
    for (const el of parent.children) {
      const offset = el.attrs.offset !== undefined ? parseRational(el.attrs.offset, fps) : cursor;
      const duration = parseRational(el.attrs.duration, fps);
      const lane = Number(el.attrs.lane ?? laneBase) || laneBase;
      if (el.name === 'asset-clip' || el.name === 'audio' || el.name === 'clip' || el.name === 'ref-clip' || el.name === 'audition') {
        const ref = assetsById.get(el.attrs.ref ?? '');
        const start = parseRational(el.attrs.start, fps);
        const title = find(el, 'title');
        const textNode = title ? find(title, 'text-style') : undefined;
        const clip: ParsedClip = {
          name: el.attrs.name ?? ref?.name ?? 'Clip',
          file: ref?.src || ref?.name || el.attrs.name || '',
          start: offset,
          in: start,
          duration: duration || 1,
          kind: el.name === 'audio' ? 'audio' : textNode ? 'text' : 'video',
        };
        if (textNode) clip.text = textNode.text;
        const tm = find(el, 'timeMap');
        if (tm) {
          const pts = children(tm, 'timept');
          if (pts.length >= 2) {
            const t0 = parseRational(pts[0].attrs.time, fps), t1 = parseRational(pts[pts.length - 1].attrs.time, fps);
            const v0 = parseRational(pts[0].attrs.value, fps), v1 = parseRational(pts[pts.length - 1].attrs.value, fps);
            if (t1 - t0 > 0) clip.speed = (v1 - v0) / (t1 - t0);
          }
          if (pts.length > 2) warnings.push('Multi-point speed ramps were reduced to one constant speed.');
        }
        const vol = find(el, 'adjust-volume');
        if (vol?.attrs.amount) clip.volume = Math.pow(10, parseFloat(vol.attrs.amount) / 20);
        if (!tracks.has(lane)) tracks.set(lane, []);
        tracks.get(lane)!.push(clip);
        // Nested elements (compound clips, connected titles) sit inside.
        walk(el, offset, lane + 1);
        cursor = offset + (duration || 0);
      } else if (el.name === 'gap') {
        walk(el, offset, lane);
        cursor = offset + (duration || 0);
      } else if (el.name === 'transition') {
        warnings.push(`Transition "${el.attrs.name ?? ''}" was not imported.`);
      } else {
        walk(el, offset, lane);
      }
    }
  };
  walk(spine, 0, 0);

  const parsedTracks: ParsedTrack[] = [...tracks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([lane, clips]) => ({
      kind: clips.every((c) => c.kind === 'audio') ? 'audio' : 'video',
      name: lane === 0 ? 'V1' : `Lane ${lane}`,
      clips: clips.sort((a, b) => a.start - b.start),
    }));
  if (findAll(doc, 'filter-video').length || findAll(doc, 'color-adjustment').length) {
    warnings.push('Final Cut colour adjustments are not transferred; re-grade in Lemonit.');
  }
  const duration = parsedTracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
  return {
    name: find(doc, 'project')?.attrs.name ?? 'FCPXML import',
    fps, width, height, duration, tracks: parsedTracks, markers: [], source: 'FCPXML', warnings,
  };
}

// ---------------------------------------------------------------------------
// CapCut / VN drafts
// ---------------------------------------------------------------------------

/** CapCut stores every duration in microseconds. */
const US = 1_000_000;

interface CapCutSegment {
  material_id?: string;
  target_timerange?: { start: number; duration: number };
  source_timerange?: { start: number; duration: number };
  speed?: number;
  volume?: number;
  extra_material_refs?: string[];
}

export function isCapCutDraft(json: unknown): boolean {
  const j = json as Record<string, unknown> | null;
  return !!j && typeof j === 'object'
    && Array.isArray((j as { tracks?: unknown }).tracks)
    && !!j.materials && typeof j.materials === 'object';
}

export function fromCapCut(json: unknown): ParsedTimeline {
  const j = json as {
    name?: string; duration?: number; fps?: number;
    canvas_config?: { width?: number; height?: number };
    tracks?: { type?: string; attribute?: number; segments?: CapCutSegment[] }[];
    materials?: {
      videos?: { id: string; path?: string; material_name?: string; duration?: number; width?: number; height?: number; type?: string }[];
      audios?: { id: string; path?: string; material_name?: string; name?: string }[];
      texts?: { id: string; content?: string; text?: string }[];
      canvases?: unknown[];
    };
  };
  if (!isCapCutDraft(json)) throw new Error('This JSON is not a CapCut draft (no tracks + materials).');
  const fps = Number(j.fps ?? 30) || 30;
  const width = Number(j.canvas_config?.width ?? 1080) || 1080;
  const height = Number(j.canvas_config?.height ?? 1920) || 1920;
  const byId = new Map<string, { name: string; path: string; kind: 'video' | 'audio' | 'text'; text?: string }>();
  for (const v of j.materials?.videos ?? []) {
    byId.set(v.id, { name: v.material_name || v.path?.split(/[\\/]/).pop() || 'Video', path: v.path ?? '', kind: v.type === 'photo' ? 'video' : 'video' });
  }
  for (const a of j.materials?.audios ?? []) {
    byId.set(a.id, { name: a.material_name || a.name || a.path?.split(/[\\/]/).pop() || 'Audio', path: a.path ?? '', kind: 'audio' });
  }
  for (const t of j.materials?.texts ?? []) {
    let content = t.content ?? t.text ?? '';
    // CapCut stores rich text as a JSON string with a "text" field.
    if (content.trim().startsWith('{')) {
      try { content = (JSON.parse(content) as { text?: string }).text ?? content; } catch { /* keep raw */ }
    }
    byId.set(t.id, { name: content.slice(0, 30) || 'Text', path: '', kind: 'text', text: content });
  }
  const warnings: string[] = [];
  const tracks: ParsedTrack[] = [];
  (j.tracks ?? []).forEach((tr, ti) => {
    const clips: ParsedClip[] = [];
    for (const seg of tr.segments ?? []) {
      const target = seg.target_timerange;
      if (!target || target.duration <= 0) continue;
      const mat = seg.material_id ? byId.get(seg.material_id) : undefined;
      const kind: ParsedClip['kind'] = tr.type === 'audio' ? 'audio' : mat?.kind === 'text' || tr.type === 'text' ? 'text' : mat?.kind === 'audio' ? 'audio' : 'video';
      const clip: ParsedClip = {
        name: mat?.name ?? `${tr.type ?? 'clip'} ${clips.length + 1}`,
        file: mat?.path ?? '',
        start: target.start / US,
        in: (seg.source_timerange?.start ?? 0) / US,
        duration: target.duration / US,
        kind,
      };
      if (mat?.text) clip.text = mat.text;
      if (seg.speed && seg.speed !== 1) clip.speed = seg.speed;
      if (seg.volume !== undefined) clip.volume = seg.volume;
      clips.push(clip);
    }
    if (!clips.length) return;
    const kind: TrackKind = clips.every((c) => c.kind === 'audio') ? 'audio' : 'video';
    tracks.push({ kind, name: `${kind === 'video' ? 'V' : 'A'}${ti + 1}`, clips });
  });
  if (!tracks.length) throw new Error('This CapCut draft has no usable segments.');
  warnings.push('CapCut effects, keyframes, auto-captions and stickers are not transferred — only clips, timing, speed, volume and text.');
  warnings.push('CapCut stores absolute paths from the original device. Re-import the media files and Lemonit will match them by name.');
  const duration = tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
  return { name: j.name || 'CapCut draft', fps, width, height, duration, tracks, markers: [], source: 'CapCut draft', warnings };
}

/**
 * VN (VlogNow) exports a JSON timeline whose shape has changed across versions.
 * We accept the documented `tracks`/`clips` shape and the flatter `timeline`
 * shape, and say so loudly when neither matches instead of guessing.
 */
export function isVNDraft(json: unknown): boolean {
  const j = json as Record<string, unknown> | null;
  if (!j || typeof j !== 'object') return false;
  if (typeof j.app === 'string' && /vn|vlognow/i.test(j.app)) return true;
  const tl = j.timeline as Record<string, unknown> | undefined;
  return !!tl && Array.isArray(tl.tracks);
}

export function fromVN(json: unknown): ParsedTimeline {
  const j = json as {
    name?: string; projectName?: string; fps?: number; frameRate?: number;
    width?: number; height?: number; resolution?: { width?: number; height?: number };
    timeline?: { tracks?: unknown[] }; tracks?: unknown[];
  };
  const rawTracks = (j.timeline?.tracks ?? j.tracks) as {
    type?: string; kind?: string; clips?: {
      name?: string; path?: string; file?: string; src?: string;
      start?: number; offset?: number; begin?: number;
      duration?: number; length?: number; trimStart?: number; trimIn?: number; in?: number;
      speed?: number; volume?: number; text?: string;
    }[];
  }[] | undefined;
  if (!rawTracks?.length) throw new Error('This JSON is not a VN timeline (no timeline.tracks or tracks array).');
  const fps = Number(j.fps ?? j.frameRate ?? 30) || 30;
  const width = Number(j.width ?? j.resolution?.width ?? 1920) || 1920;
  const height = Number(j.height ?? j.resolution?.height ?? 1080) || 1080;
  // VN writes milliseconds in newer exports and seconds in older ones. A
  // timeline whose first clip starts at 3000 is milliseconds, not 50 minutes.
  const times = rawTracks.flatMap((t) => (t.clips ?? []).flatMap((c) => [
    Number(c.start ?? c.offset ?? c.begin ?? 0), Number(c.duration ?? c.length ?? 0),
  ]));
  const maxTime = Math.max(0, ...times);
  const scale = maxTime > 3600 ? 1 / 1000 : 1;
  const warnings: string[] = [];
  if (scale !== 1) warnings.push('VN times were read as milliseconds.');
  const tracks: ParsedTrack[] = [];
  rawTracks.forEach((tr, ti) => {
    const clips: ParsedClip[] = [];
    for (const c of tr.clips ?? []) {
      const start = Number(c.start ?? c.offset ?? c.begin ?? 0) * scale;
      const duration = Number(c.duration ?? c.length ?? 0) * scale;
      if (duration <= 0) continue;
      const file = c.path ?? c.file ?? c.src ?? '';
      const kind: ParsedClip['kind'] = (tr.type ?? tr.kind) === 'audio' ? 'audio' : c.text ? 'text' : 'video';
      const clip: ParsedClip = {
        name: c.name || file.split(/[\\/]/).pop() || `Clip ${clips.length + 1}`,
        file, start, in: Number(c.trimStart ?? c.trimIn ?? c.in ?? 0) * scale, duration, kind,
      };
      if (c.text) clip.text = c.text;
      if (c.speed && c.speed !== 1) clip.speed = c.speed;
      if (c.volume !== undefined) clip.volume = c.volume;
      clips.push(clip);
    }
    if (clips.length) {
      const kind: TrackKind = clips.every((c) => c.kind === 'audio') ? 'audio' : 'video';
      tracks.push({ kind, name: `${kind === 'video' ? 'V' : 'A'}${ti + 1}`, clips });
    }
  });
  if (!tracks.length) throw new Error('This VN timeline has no clips with a duration.');
  warnings.push('VN filters, transitions and keyframes are not transferred.');
  const duration = tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
  return { name: j.name || j.projectName || 'VN timeline', fps, width, height, duration, tracks, markers: [], source: 'VN timeline', warnings };
}

// ---------------------------------------------------------------------------
// Detection + building a Lemonit project
// ---------------------------------------------------------------------------

export type InterchangeKind = 'fcpxml' | 'xmeml' | 'edl' | 'capcut' | 'vn' | 'lemonit';

export function detectInterchange(name: string, body: string): InterchangeKind | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const head = body.slice(0, 4000);
  if (ext === 'edl' || /^\s*(TITLE:|FCM:)/im.test(head) && /\d{2}:\d{2}:\d{2}[:;]\d{2}\s+\d{2}:\d{2}:\d{2}[:;]\d{2}/.test(head)) return 'edl';
  if (/<fcpxml/i.test(head)) return 'fcpxml';
  if (/<xmeml/i.test(head)) return 'xmeml';
  if (ext === 'fcpxml') return 'fcpxml';
  if (ext === 'xml') return /<fcpxml/i.test(body) ? 'fcpxml' : 'xmeml';
  if (ext === 'json' || ext === 'lemonit' || head.trim().startsWith('{')) {
    try {
      const json = JSON.parse(body) as Record<string, unknown>;
      if (json.version === 1 && Array.isArray(json.tracks) && json.settings) return 'lemonit';
      if (isCapCutDraft(json)) return 'capcut';
      if (isVNDraft(json)) return 'vn';
    } catch { return null; }
  }
  return null;
}

export function parseInterchange(name: string, body: string, fps = 30): ParsedTimeline {
  const kind = detectInterchange(name, body);
  switch (kind) {
    case 'fcpxml': return fromFCPXML(body);
    case 'xmeml': return fromFCP7XML(body);
    case 'edl': return fromEDL(body, fps);
    case 'capcut': return fromCapCut(JSON.parse(body));
    case 'vn': return fromVN(JSON.parse(body));
    default: throw new Error('Unrecognised timeline file. Supported: FCPXML, FCP 7 XML (xmeml), CMX 3600 EDL, CapCut draft JSON, VN timeline JSON.');
  }
}

/** Match a foreign file reference to a media-bin asset by base name. */
export function matchAssetName(file: string, assets: Record<string, Asset>): Asset | null {
  const base = decodeURIComponent(file).split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (!base) return null;
  const list = Object.values(assets);
  const exact = list.find((a) => a.name.toLowerCase() === base);
  if (exact) return exact;
  const stem = base.replace(/\.[^.]+$/, '');
  const byStem = list.find((a) => a.name.toLowerCase().replace(/\.[^.]+$/, '') === stem);
  if (byStem) return byStem;
  // EDLs carry 8-character reel names, often the first 8 chars of the file.
  const reel = stem.replace(/[^a-z0-9]/g, '').slice(0, 8);
  if (reel.length >= 4) {
    const byReel = list.find((a) => a.name.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(reel));
    if (byReel) return byReel;
  }
  return null;
}

export interface BuildResult {
  project: Project;
  unmatched: string[];
  warnings: string[];
}

/**
 * Turn a parsed timeline into a real project. Clips whose media is not in the
 * bin become text placeholders on a video track so the cut is still visible and
 * can be relinked, instead of silently disappearing.
 */
export function buildProjectFromTimeline(parsed: ParsedTimeline, assets: Record<string, Asset>): BuildResult {
  const unmatched: string[] = [];
  const tracks = parsed.tracks.map((pt) => {
    const track = makeTrack(pt.kind, pt.name);
    for (const pc of pt.clips) {
      const asset = pc.file ? matchAssetName(pc.file, assets) : null;
      if (!asset && pc.kind !== 'text' && pc.file && !unmatched.includes(pc.file)) unmatched.push(pc.file);
      const clip = makeClip(track.id, {
        assetId: asset?.id ?? null,
        name: pc.name,
        start: Math.max(0, pc.start),
        duration: Math.max(0.04, pc.duration),
        in: Math.max(0, pc.in),
        speed: pc.speed && pc.speed > 0 ? Math.min(8, Math.max(0.1, pc.speed)) : 1,
        volume: pc.volume !== undefined ? Math.min(2, Math.max(0, pc.volume)) : 1,
      });
      if (pc.text) {
        clip.text = defaultText({ content: pc.text, animation: 'none' });
      }
      track.clips.push(clip);
    }
    return track;
  });
  const project: Project = {
    id: uid('proj'),
    name: parsed.name,
    version: 1,
    settings: { width: parsed.width, height: parsed.height, fps: parsed.fps, background: '#000000', duckDb: -12 },
    tracks,
    markers: migrateMarkers(parsed.markers),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const warnings = [...parsed.warnings];
  if (unmatched.length) {
    warnings.push(`${unmatched.length} referenced file${unmatched.length === 1 ? '' : 's'} were not in the bin. Import the media, then use Relink media.`);
  }
  return { project, unmatched, warnings };
}
