/**
 * User-imported fonts.
 *
 * Font bytes live in the same IndexedDB media store as everything else (no
 * schema migration, so existing installs keep working); the registry of names
 * is small and lives in localStorage. Fonts are registered with the FontFace
 * API, which makes them available to the canvas text renderer and to CSS.
 *
 * Only fonts the user picked are loaded. Nothing is fetched from a font CDN.
 */
import { getMedia, putMedia, deleteMedia } from '../db';
import { FONT_ACCEPT, extOf } from './formats';
import { uid } from './utils';

export interface FontEntry { id: string; family: string; fileName: string; weight: number; style: 'normal' | 'italic'; addedAt: number }

const KEY = 'lemonit-fonts';

/** Fonts that ship with the app or are safe system fallbacks. */
export const BUILTIN_FONTS = ['Inter', 'system-ui', 'Georgia', 'Times New Roman', 'Courier New', 'Impact', 'Arial Black', 'Verdana'];

export function listFonts(): FontEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]') as FontEntry[];
    return Array.isArray(raw) ? raw.filter((f) => f && f.id && f.family) : [];
  } catch { return []; }
}

function saveFonts(entries: FontEntry[]) {
  localStorage.setItem(KEY, JSON.stringify(entries));
}

/** Family name from the file name: "MyFont-Bold.ttf" → "MyFont". */
export function familyFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  return base
    .replace(/[-_](regular|bold|italic|light|medium|semibold|black|thin|extrabold|oblique|variable)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim() || 'Imported font';
}

export function guessWeight(fileName: string): number {
  const n = fileName.toLowerCase();
  if (/thin|hairline/.test(n)) return 100;
  if (/extralight|ultralight/.test(n)) return 200;
  if (/light/.test(n)) return 300;
  if (/medium/.test(n)) return 500;
  if (/semibold|demibold/.test(n)) return 600;
  if (/extrabold|ultrabold/.test(n)) return 800;
  if (/black|heavy/.test(n)) return 900;
  if (/bold/.test(n)) return 700;
  return 400;
}

async function register(entry: FontEntry, data: ArrayBuffer): Promise<void> {
  const face = new FontFace(entry.family, data, { weight: String(entry.weight), style: entry.style });
  await face.load();
  document.fonts.add(face);
}

/** Import one font file. Returns the entry, or throws with a readable reason. */
export async function importFont(file: File): Promise<FontEntry> {
  const ext = extOf(file.name);
  if (!FONT_ACCEPT.split(',').includes(`.${ext}`)) {
    throw new Error(`${file.name}: fonts must be ${FONT_ACCEPT.replace(/\./g, '')}`);
  }
  if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name} is larger than 25 MB`);
  const data = await file.arrayBuffer();
  const entry: FontEntry = {
    id: uid('font'),
    family: familyFromFile(file.name),
    fileName: file.name,
    weight: guessWeight(file.name),
    style: /italic|oblique/i.test(file.name) ? 'italic' : 'normal',
    addedAt: Date.now(),
  };
  try {
    await register(entry, data.slice(0));
  } catch {
    throw new Error(`${file.name} could not be loaded as a font. Check that it is a valid, uncorrupted font file.`);
  }
  await putMedia(entry.id, new Blob([data], { type: `font/${ext}` }));
  saveFonts([...listFonts(), entry]);
  return entry;
}

/** Re-register every saved font at startup. Failures are non-fatal. */
export async function loadSavedFonts(): Promise<number> {
  let ok = 0;
  for (const entry of listFonts()) {
    try {
      const blob = await getMedia(entry.id);
      if (!blob) continue;
      await register(entry, await blob.arrayBuffer());
      ok++;
    } catch { /* a corrupt or deleted font must not block the app */ }
  }
  return ok;
}

export async function removeFont(id: string): Promise<void> {
  const entries = listFonts();
  const entry = entries.find((f) => f.id === id);
  saveFonts(entries.filter((f) => f.id !== id));
  await deleteMedia(id).catch(() => undefined);
  if (entry) {
    for (const face of Array.from(document.fonts)) {
      if (face.family.replace(/["']/g, '') === entry.family) document.fonts.delete(face);
    }
  }
}

/** Everything the text font picker should offer. */
export function fontChoices(): { family: string; imported: boolean }[] {
  const imported = listFonts().map((f) => ({ family: f.family, imported: true }));
  const seen = new Set(imported.map((f) => f.family));
  return [...imported, ...BUILTIN_FONTS.filter((f) => !seen.has(f)).map((family) => ({ family, imported: false }))];
}
