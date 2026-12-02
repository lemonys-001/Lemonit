/**
 * Shareable style presets — save a text style or a colour grade, reuse it on
 * any clip, and export/import it as a small JSON file so styles can be shared
 * the same way plugins are (no store, no account). Presets live in
 * localStorage on the device; the file format is plain and documented.
 *
 * Text presets never carry `content` (the words belong to the clip), and look
 * presets never carry `lutId` (a LUT references a local asset that would
 * dangle on another machine). Curves travel with the look.
 */
import type { ColorSettings, TextStyle } from '../types';
import { uid } from './utils';

export type PresetKind = 'text' | 'color';

export interface StylePreset {
  id: string;
  kind: PresetKind;
  name: string;
  style: Partial<TextStyle> | Partial<ColorSettings>;
  createdAt: number;
}

export const PRESET_LIMIT = 60;
export const PRESET_FILE_MAX = 256 * 1024;
const KEY = 'lemonit-presets';

const TEXT_KEYS: (keyof TextStyle)[] = [
  'font', 'size', 'color', 'weight', 'italic', 'bg', 'stroke', 'strokeWidth',
  'align', 'shadow', 'letterSpacing', 'animation', 'animDur', 'gradient', 'rtl',
];
const COLOR_KEYS: (keyof ColorSettings)[] = [
  'exposure', 'contrast', 'saturation', 'temperature', 'tint', 'gamma',
  'vignette', 'blur', 'sharpen', 'curves',
];

/** Keep only the known, shareable keys for a kind. Never mutates the input. */
export function sanitizeStyle(kind: PresetKind, style: Record<string, unknown>): Partial<TextStyle> | Partial<ColorSettings> {
  const keys = kind === 'text' ? TEXT_KEYS : COLOR_KEYS;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (style[k] !== undefined) out[k] = style[k];
  }
  return out as Partial<TextStyle> | Partial<ColorSettings>;
}

export function validatePreset(raw: unknown): { ok: boolean; preset?: StylePreset; error?: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Not a preset object' };
  const p = raw as Partial<StylePreset>;
  if (p.kind !== 'text' && p.kind !== 'color') return { ok: false, error: 'Unknown preset kind' };
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 40) return { ok: false, error: 'Preset name must be 1–40 characters' };
  if (!p.style || typeof p.style !== 'object' || Array.isArray(p.style)) return { ok: false, error: 'Preset style must be an object' };
  return {
    ok: true,
    preset: {
      id: typeof p.id === 'string' && p.id ? p.id : uid('preset'),
      kind: p.kind,
      name: p.name.trim(),
      style: sanitizeStyle(p.kind, p.style as Record<string, unknown>),
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
    },
  };
}

export function loadPresets(): StylePreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown[];
    if (!Array.isArray(raw)) return [];
    return raw.map(validatePreset).filter((r) => r.ok).map((r) => r.preset!);
  } catch { return []; }
}

function persist(list: StylePreset[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, PRESET_LIMIT))); } catch { /* private mode */ }
}

export function savePreset(kind: PresetKind, name: string, style: Record<string, unknown>): StylePreset[] {
  const v = validatePreset({ kind, name, style, id: uid('preset'), createdAt: Date.now() });
  if (!v.ok) throw new Error(v.error);
  const list = loadPresets().filter((p) => !(p.kind === kind && p.name === v.preset!.name));
  list.unshift(v.preset!);
  persist(list);
  return loadPresets();
}

export function removePreset(id: string): StylePreset[] {
  persist(loadPresets().filter((p) => p.id !== id));
  return loadPresets();
}

export interface PresetFile { app: 'lemonit'; kind: 'presets'; version: 1; presets: StylePreset[] }

export function exportPresetFile(list: StylePreset[]): PresetFile {
  return { app: 'lemonit', kind: 'presets', version: 1, presets: list };
}

export function parsePresetFile(text: string): { ok: boolean; presets?: StylePreset[]; error?: string } {
  if (text.length > PRESET_FILE_MAX) return { ok: false, error: 'Preset file is too large' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'Not valid JSON' }; }
  const f = raw as Partial<PresetFile>;
  if (f.app !== 'lemonit' || f.kind !== 'presets' || f.version !== 1 || !Array.isArray(f.presets)) {
    return { ok: false, error: 'Not a Lemonit preset file' };
  }
  const presets: StylePreset[] = [];
  for (const item of f.presets) {
    const v = validatePreset(item);
    if (!v.ok) return { ok: false, error: v.error };
    presets.push(v.preset!);
  }
  return { ok: true, presets };
}

/** Merge imported presets into the library (same kind+name replaces). */
export function importPresets(incoming: StylePreset[]): StylePreset[] {
  const list = loadPresets();
  for (const p of incoming) {
    const i = list.findIndex((x) => x.kind === p.kind && x.name === p.name);
    if (i >= 0) list[i] = p; else list.unshift(p);
  }
  persist(list);
  return loadPresets();
}
