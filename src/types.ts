/**
 * Lemonit data model.
 * A project is a pure-JSON description of a timeline (non-destructive edits).
 * Media bytes live separately in IndexedDB keyed by asset id.
 */

export type TrackKind = 'video' | 'overlay' | 'text' | 'audio';
export type AssetKind = 'video' | 'audio' | 'image' | 'lut';
export type BlendMode = 'normal' | 'screen' | 'multiply' | 'overlay' | 'add' | 'darken' | 'lighten';
export type TransitionType =
  | 'crossfade' | 'fadeblack' | 'fadewhite' | 'wipeleft' | 'wiperight'
  | 'slideleft' | 'slideright' | 'circleopen' | 'zoomin' | 'pixelize';
export type TextAnimation = 'none' | 'fade' | 'rise' | 'pop' | 'typewriter' | 'slide';
/** 'ease' is the legacy spelling of 'easeInOut' and still loads from old files. */
export type Ease = 'linear' | 'ease' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold';
export type KeyframeProp =
  | 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume'
  | 'tiltX' | 'tiltY';

/**
 * Corner-pin warp, as fractions of the clip's fitted half-size.
 * Order: top-left, top-right, bottom-right, bottom-left.
 */
export interface CornerPin {
  tl: [number, number];
  tr: [number, number];
  br: [number, number];
  bl: [number, number];
}

export interface PerspectiveSettings {
  /** Rotation about the horizontal / vertical axis, degrees (-60..60). */
  tiltX: number;
  tiltY: number;
  /** Virtual camera distance; smaller = stronger foreshortening. */
  distance: number;
  pin: CornerPin;
}

export interface Keyframe { t: number; v: number; ease: Ease }
export interface CurvePoint { x: number; y: number }

export interface ColorSettings {
  exposure: number;    // -1..1
  contrast: number;    // -1..1
  saturation: number;  // -1..1
  temperature: number; // -1..1  (cool -> warm)
  tint: number;        // -1..1  (green -> magenta)
  gamma: number;       // 0.2..3
  vignette: number;    // 0..1
  blur: number;        // 0..20 px at project resolution
  sharpen: number;     // 0..1
  lutId: string | null;
  curves: { r: CurvePoint[]; g: CurvePoint[]; b: CurvePoint[] } | null;
}

export interface ChromaSettings {
  enabled: boolean;
  color: string;      // hex
  similarity: number; // 0..1
  smooth: number;     // 0..1
}

/** 'linear' is a soft half-plane split; 'mirror' keeps a symmetric band. */
export type MaskShape = 'rect' | 'ellipse' | 'linear' | 'mirror';

export interface MaskSettings {
  enabled: boolean;
  shape: MaskShape;
  x: number; y: number; w: number; h: number; // normalized 0..1 in clip space
  feather: number;  // 0..0.5
  invert: boolean;
  /** Degrees, about the mask centre. */
  rotation: number;
}

/**
 * One freehand brush stroke. Points are normalized to the PROJECT frame
 * (0..1), flat [x0,y0,x1,y1,...] so a long stroke stays cheap to clone and
 * serialize. Width is a fraction of project height, so a stroke keeps its
 * weight when the project resolution changes.
 */
export interface DrawStroke {
  id: string;
  points: number[];
  color: string;
  width: number;
  opacity: number;
  /** Eraser strokes punch holes in earlier strokes instead of adding ink. */
  erase: boolean;
}

export interface DrawSettings {
  strokes: DrawStroke[];
  /** Seconds to draw the strokes on, in order. 0 = fully visible immediately. */
  reveal: number;
}

export interface TextStyle {
  content: string;
  font: string;
  size: number;        // fraction of project height
  color: string;
  weight: number;
  italic: boolean;
  bg: string | null;   // background box color
  stroke: string | null;
  strokeWidth: number; // fraction of font size
  align: 'left' | 'center' | 'right';
  shadow: boolean;
  letterSpacing: number; // em fraction
  animation: TextAnimation;
  animDur: number;       // seconds
  /** Optional two-colour gradient fill (CapCut/Resolve style). Null = solid `color`. */
  gradient: { from: string; to: string; angle: number } | null;
  /** Right-to-left shaping hint for Arabic/Hebrew text (uses canvas direction). */
  rtl: boolean;
}

export interface EQSettings { low: number; mid: number; high: number } // dB, -12..12

/** Cleanup applied identically in preview and export (lib/audioEnhance.ts). */
export interface AudioEnhanceSettings { denoise: number; voice: boolean }

export interface Clip {
  id: string;
  trackId: string;
  assetId: string | null;
  name: string;
  start: number;     // timeline seconds
  duration: number;  // timeline seconds
  in: number;        // source seconds
  speed: number;     // 0.1..8
  reversed: boolean;
  // transform (x/y normalized to project dims, 0 = centered)
  x: number; y: number;
  scale: number;
  rotation: number;  // degrees
  flipH: boolean; flipV: boolean;
  opacity: number;   // 0..1
  blend: BlendMode;
  crop: { l: number; t: number; r: number; b: number }; // fractions
  /** 3D tilt + corner-pin warp. */
  perspective: PerspectiveSettings;
  color: ColorSettings;
  chroma: ChromaSettings;
  mask: MaskSettings;
  keyframes: Partial<Record<KeyframeProp, Keyframe[]>>;
  // audio
  volume: number;    // 0..2
  fadeIn: number;    // seconds
  fadeOut: number;
  eq: EQSettings;
  enhance: AudioEnhanceSettings;
  // text / sticker
  text: TextStyle | null;
  /** Freehand drawing overlay. Like text, it rasterizes to a project-sized
   *  RGBA canvas, so preview and export share one code path. */
  draw: DrawSettings | null;
  transitionOut: { type: TransitionType; duration: number } | null;
  colorTag: string;
  /** On-device AI features that produced or altered this clip. Optional so
   *  projects written before provenance tracking still load unchanged. */
  ai?: import('./lib/aiLabel').AiUsage[];
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  /** When any track is soloed, only soloed tracks are audible. */
  solo: boolean;
  /** Dip this track under other audible tracks (music bed under dialogue). */
  duck: boolean;
  clips: Clip[];
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  background: string;
  /** How far a ducked track dips, in dB (negative). */
  duckDb: number;
}

export interface Marker {
  t: number;
  /** Optional user-visible label, e.g. "Chorus" or "Cut to B-roll". */
  name?: string;
  /** Hex colour used on the ruler and the scrub bar. */
  color?: string;
}

export interface Project {
  id: string;
  name: string;
  version: 1;
  settings: ProjectSettings;
  tracks: Track[];
  /**
   * Timeline markers. Old projects stored bare numbers; `migrateMarkers()` in
   * lib/markers.ts lifts those into this shape on every load path, so the
   * version stays 1 and existing .lemonit files keep working.
   */
  markers: Marker[];
  createdAt: number;
  updatedAt: number;
}

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  mime: string;
  size: number;
  duration: number; // seconds (0 for images)
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  thumb: string | null;  // small data-URL
  proxyOf: string | null; // if this asset is a proxy, the original asset id
  createdAt: number;
  /** Where a converted import came from (RAW preview, PSD composite, HEIC…). */
  origin?: { format: string; label: string; note?: string };
  /** Technical facts read from the container, when probed. */
  probe?: {
    vfr: boolean; rotation: number; color: string; bitDepth: number;
    container: string; videoCodec: string; audioCodec: string;
  };
  /** Set when auto-fix produced a corrected copy. */
  fixedFrom?: string;
  ai?: import('./lib/aiLabel').AiUsage[];
  /** Optional library bin (folder) label. Null/undefined = unsorted. */
  bin?: string | null;
}

export type TabId = 'edit' | 'layers' | 'audio' | 'text' | 'draw' | 'effects' | 'ai' | 'export';

/** What the on-canvas overlay is manipulating. */
export type StageTool = 'select' | 'crop' | 'mask' | 'draw';
export type Theme = 'dark' | 'light';

export interface ExportSettings {
  format: import('./lib/formats').ExportFormatId;
  resolution: '480p' | '720p' | '1080p' | '1440p' | '4k' | 'source';
  fps: number;
  bitrateMbps: number;
  quality: 'low' | 'medium' | 'high';
  preset: '16:9' | '9:16' | '1:1' | '4:5' | 'source';
  engine: 'auto' | 'webcodecs' | 'ffmpeg';
  range: 'all' | 'selection';
}

export interface AIModelInfo {
  id: string;
  label: string;
  description: string;
  sizeMB: number;
  variants: { id: string; label: string; sizeMB: number }[];
  kind: 'captions' | 'matting' | 'tts' | 'denoise';
}

export interface Toast { id: number; text: string; kind: 'info' | 'success' | 'error' | 'progress'; progress?: number }
