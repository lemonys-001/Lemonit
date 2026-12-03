/** Factory functions & presets for new projects, tracks and clips. */
import type {
  Clip, ColorSettings, Project, TextStyle, Track, TrackKind, TransitionType, ExportSettings, PerspectiveSettings } from '../types';
import { uid } from './utils';

export const CLIP_COLORS = ['#5b8cff', '#9d6bff', '#ff6b9d', '#ffb84d', '#4dd0a6', '#4dc3ff', '#ff8a5c'];

export function defaultColor(): ColorSettings {
  return {
    exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0,
    gamma: 1, vignette: 0, blur: 0, sharpen: 0, lutId: null, curves: null,
  };
}

export function defaultText(partial?: Partial<TextStyle>): TextStyle {
  return {
    content: 'Your text',
    font: 'Inter',
    size: 0.09,
    color: '#ffffff',
    weight: 700,
    italic: false,
    bg: null,
    stroke: null,
    strokeWidth: 0.06,
    align: 'center',
    shadow: true,
    letterSpacing: 0,
    animation: 'fade',
    animDur: 0.5,
    gradient: null,
    rtl: false,
    ...partial,
  };
}

export function defaultPerspective(): PerspectiveSettings {
  return {
    tiltX: 0, tiltY: 0, distance: 2.5,
    pin: { tl: [0, 0], tr: [0, 0], br: [0, 0], bl: [0, 0] },
  };
}

/**
 * Fill in fields added after a project was saved. Clips are persisted as plain
 * JSON, so an older file has no `perspective`; without this the renderer would
 * read undefined and throw.
 */
export function normalizeClip(clip: Clip): Clip {
  const d = defaultPerspective();
  const p = (clip as Partial<Clip>).perspective;
  return {
    ...clip,
    perspective: p
      ? {
          tiltX: p.tiltX ?? 0, tiltY: p.tiltY ?? 0, distance: p.distance ?? d.distance,
          pin: {
            tl: p.pin?.tl ?? [0, 0], tr: p.pin?.tr ?? [0, 0],
            br: p.pin?.br ?? [0, 0], bl: p.pin?.bl ?? [0, 0],
          },
        }
      : d,
    // Older projects predate mask rotation and freehand drawing.
    mask: clip.mask ? { ...clip.mask, rotation: clip.mask.rotation ?? 0 } : makeClip('').mask,
    draw: (clip as Partial<Clip>).draw ?? null,
    enhance: (clip as Partial<Clip>).enhance ?? { denoise: 0, voice: false },
    // Older text clips predate gradient fill and the RTL hint.
    text: clip.text ? { ...defaultText(), ...clip.text } : clip.text,
  };
}

export function makeClip(trackId: string, partial?: Partial<Clip>): Clip {
  return {
    id: uid('clip'),
    trackId,
    assetId: null,
    name: 'Clip',
    start: 0,
    duration: 4,
    in: 0,
    speed: 1,
    reversed: false,
    x: 0, y: 0,
    scale: 1,
    rotation: 0,
    flipH: false, flipV: false,
    opacity: 1,
    blend: 'normal',
    crop: { l: 0, t: 0, r: 0, b: 0 },
    perspective: defaultPerspective(),
    color: defaultColor(),
    chroma: { enabled: false, color: '#00ff00', similarity: 0.32, smooth: 0.1 },
    mask: { enabled: false, shape: 'rect', x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0.05, invert: false, rotation: 0 },
    keyframes: {},
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    eq: { low: 0, mid: 0, high: 0 },
    enhance: { denoise: 0, voice: false },
    text: null,
    draw: null,
    transitionOut: null,
    colorTag: CLIP_COLORS[Math.floor(Math.random() * CLIP_COLORS.length)],
    ...partial,
  };
}

export function makeTrack(kind: TrackKind, name?: string): Track {
  const names: Record<TrackKind, string> = {
    video: 'Video', overlay: 'Overlay', text: 'Text', audio: 'Audio',
  };
  return { id: uid('trk'), kind, name: name ?? names[kind], muted: false, hidden: false, locked: false, solo: false, duck: false, clips: [] };
}

export function makeProject(name = 'Untitled project'): Project {
  return {
    id: uid('proj'),
    name,
    version: 1,
    settings: { width: 1920, height: 1080, fps: 30, background: '#000000', duckDb: -12 },
    // VN-style display order, top to bottom: audio, text, overlay, then the
    // base video filmstrip. The compositor paints by kind independently, so
    // this only changes how the lanes stack in the timeline.
    tracks: [makeTrack('audio', 'Audio 1'), makeTrack('text', 'Text'), makeTrack('overlay', 'Overlay'), makeTrack('video', 'Video 1')],
    markers: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export const RESOLUTIONS: Record<string, { w: number; h: number }> = {
  '480p': { w: 854, h: 480 },
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '1440p': { w: 2560, h: 1440 },
  '4k': { w: 3840, h: 2160 },
};

export const ASPECT_PRESETS: Record<string, { w: number; h: number; label: string }> = {
  '16:9': { w: 1920, h: 1080, label: '16:9 · Landscape' },
  '9:16': { w: 1080, h: 1920, label: '9:16 · Reels / Shorts' },
  '1:1': { w: 1080, h: 1080, label: '1:1 · Square' },
  '4:5': { w: 1080, h: 1350, label: '4:5 · Portrait' },
};

export const TRANSITIONS: { id: TransitionType; label: string }[] = [
  { id: 'crossfade', label: 'Crossfade' },
  { id: 'fadeblack', label: 'Fade to black' },
  { id: 'fadewhite', label: 'Fade to white' },
  { id: 'wipeleft', label: 'Wipe left' },
  { id: 'wiperight', label: 'Wipe right' },
  { id: 'slideleft', label: 'Slide left' },
  { id: 'slideright', label: 'Slide right' },
  { id: 'circleopen', label: 'Circle open' },
  { id: 'zoomin', label: 'Zoom in' },
  { id: 'pixelize', label: 'Pixelize' },
];

/** Built-in color looks, expressed as grading parameters (no LUT file needed). */
export const FILTER_PRESETS: { id: string; label: string; color: Partial<ColorSettings> }[] = [
  { id: 'none', label: 'Original', color: {} },
  { id: 'vivid', label: 'Vivid', color: { saturation: 0.35, contrast: 0.15 } },
  { id: 'warm', label: 'Warm', color: { temperature: 0.45, saturation: 0.1 } },
  { id: 'cool', label: 'Cool', color: { temperature: -0.45, saturation: 0.05 } },
  { id: 'mono', label: 'B & W', color: { saturation: -1, contrast: 0.12 } },
  { id: 'cinematic', label: 'Cinematic', color: { contrast: 0.22, saturation: -0.12, temperature: -0.15, vignette: 0.35, gamma: 0.95 } },
  { id: 'vintage', label: 'Vintage', color: { temperature: 0.3, saturation: -0.3, contrast: -0.08, vignette: 0.3, gamma: 1.08 } },
  { id: 'dreamy', label: 'Dreamy', color: { exposure: 0.12, saturation: 0.15, blur: 1.2, gamma: 1.05 } },
  { id: 'noir', label: 'Noir', color: { saturation: -1, contrast: 0.45, vignette: 0.55, gamma: 0.85 } },
  { id: 'sunset', label: 'Sunset', color: { temperature: 0.6, tint: 0.15, saturation: 0.25, contrast: 0.1 } },
];

export const FONT_OPTIONS = [
  'Inter', 'Arial', 'Georgia', 'Courier New', 'Verdana', 'Times New Roman',
  'Trebuchet MS', 'Impact', 'Comic Sans MS', 'Palatino',
];

export const STICKER_SETS: { label: string; items: string[] }[] = [
  { label: 'Reactions', items: ['😀', '😂', '😍', '🔥', '', '🎉', '', '👏', '😮', '😢', '😡', '🤯'] },
  { label: 'Social', items: ['❤️', '👍', '', '💬', '📌', '🎵', '', '▶️', '✨', '⭐', '💡', '🚀'] },
  { label: 'Shapes', items: ['⬛', '⚪', '', '', '', '🟣', '🔺', '', '💠', '️', '➡️', '⬅️'] },
];

export function defaultExport(): ExportSettings {
  return {
    format: 'mp4',
    resolution: '1080p',
    fps: 30,
    bitrateMbps: 8,
    quality: 'high',
    preset: 'source',
    engine: 'auto',
    range: 'all',
  };
}

/** SRT timestamp helper. */
export function srtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec % 1) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}
