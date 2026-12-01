/** Photo-editor data model. Edits are pure JSON; pixels live in IndexedDB. */
import type { ColorSettings } from '../types';
import { defaultColor } from '../lib/defaults';
import type { LocalAdjust } from './locals';

export interface PhotoMeta {
  id: string;
  name: string;
  width: number;
  height: number;
  mime: string;
  size: number;
  thumb: string | null;
  createdAt: number;
  hasAlpha: boolean;
}

export type StepRotation = 0 | 90 | 180 | 270;

export interface PhotoEdit {
  color: ColorSettings;
  crop: { l: number; t: number; r: number; b: number }; // fractions of the oriented source
  rotation: StepRotation;   // 90° steps
  straighten: number;       // fine rotation, degrees (-45..45)
  flipH: boolean;
  flipV: boolean;
  preset: string;           // id of the active look (for UI highlight)
  /** Masked local adjustments, applied in order over the global grade. */
  locals: LocalAdjust[];
}

export interface PhotoExportSettings {
  format: 'png' | 'jpeg' | 'webp';
  quality: number;          // 0..1 (jpeg/webp)
  scale: number;            // 0.25..4 relative to the cropped source
  background: string;       // flatten color for JPEG / opaque export
}

export function defaultPhotoEdit(): PhotoEdit {
  return {
    color: defaultColor(),
    crop: { l: 0, t: 0, r: 0, b: 0 },
    rotation: 0,
    straighten: 0,
    flipH: false,
    flipV: false,
    preset: 'none',
    locals: [],
  };
}

export function defaultPhotoExport(): PhotoExportSettings {
  return { format: 'png', quality: 0.92, scale: 1, background: '#ffffff' };
}

/** One-tap looks. Reuses the video filter language plus a few photo extras. */
export const PHOTO_PRESETS: { id: string; label: string; color: Partial<ColorSettings> }[] = [
  { id: 'none', label: 'Original', color: {} },
  { id: 'auto', label: 'Auto', color: {} }, // handled specially (histogram)
  { id: 'vivid', label: 'Vivid', color: { saturation: 0.35, contrast: 0.15 } },
  { id: 'warm', label: 'Warm', color: { temperature: 0.45, saturation: 0.1 } },
  { id: 'cool', label: 'Cool', color: { temperature: -0.45, saturation: 0.05 } },
  { id: 'mono', label: 'B & W', color: { saturation: -1, contrast: 0.12 } },
  { id: 'noir', label: 'Noir', color: { saturation: -1, contrast: 0.45, vignette: 0.55, gamma: 0.85 } },
  { id: 'cinematic', label: 'Cinematic', color: { contrast: 0.22, saturation: -0.12, temperature: -0.15, vignette: 0.35, gamma: 0.95 } },
  { id: 'vintage', label: 'Vintage', color: { temperature: 0.3, saturation: -0.3, contrast: -0.08, vignette: 0.3, gamma: 1.08 } },
  { id: 'dreamy', label: 'Dreamy', color: { exposure: 0.12, saturation: 0.15, blur: 1.2, gamma: 1.05 } },
  { id: 'sunset', label: 'Sunset', color: { temperature: 0.6, tint: 0.15, saturation: 0.25, contrast: 0.1 } },
  { id: 'portrait', label: 'Portrait', color: { exposure: 0.06, contrast: 0.08, saturation: 0.06, temperature: 0.12, sharpen: 0.2, vignette: 0.18 } },
  { id: 'landscape', label: 'Landscape', color: { contrast: 0.18, saturation: 0.28, sharpen: 0.3, temperature: -0.06 } },
  { id: 'food', label: 'Food', color: { temperature: 0.22, saturation: 0.3, contrast: 0.12, exposure: 0.05 } },
];

export const PHOTO_ASPECTS: { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '5:4', label: '5:4', ratio: 5 / 4 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
];
