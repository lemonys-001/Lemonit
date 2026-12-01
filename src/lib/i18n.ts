/**
 * Localisation.
 *
 * Translation files are plain JSON shipped with the app under /locales, so a
 * community contribution is a pull request adding one file — no build step, no
 * service, no account. English is bundled inline as the fallback so a missing
 * or broken file can never leave the UI blank.
 *
 * Coverage is honest: `translationCoverage()` reports how much of the string
 * catalogue a locale actually translates, and the settings screen shows it.
 */

export interface LocaleInfo { code: string; name: string; englishName: string; rtl: boolean; region: string }

export const LOCALES: LocaleInfo[] = [
  { code: 'en', name: 'English', englishName: 'English', rtl: false, region: 'US' },
  { code: 'es', name: 'Español', englishName: 'Spanish', rtl: false, region: 'ES' },
  { code: 'hi', name: 'हिन्दी', englishName: 'Hindi', rtl: false, region: 'IN' },
  { code: 'te', name: 'తెలుగు', englishName: 'Telugu', rtl: false, region: 'IN' },
  { code: 'ar', name: 'العربية', englishName: 'Arabic', rtl: true, region: 'SA' },
  { code: 'de', name: 'Deutsch', englishName: 'German', rtl: false, region: 'DE' },
];

/** The English catalogue is the schema every other locale is measured against. */
export const EN: Record<string, string> = {
  'app.name': 'Lemonit',
  'app.tagline': 'Free, local-first video & photo editing',
  'nav.home': 'Home',
  'nav.editor': 'Editor',
  'nav.photo': 'Photo',
  'nav.settings': 'Settings',
  'tab.edit': 'Edit',
  'tab.layers': 'Layers',
  'tab.audio': 'Audio',
  'tab.text': 'Text',
  'tab.draw': 'Draw',
  'tab.effects': 'Effects',
  'tab.ai': 'AI',
  'tab.export': 'Export',
  'home.newProject': 'New project',
  'home.openProject': 'Open a project',
  'home.importMedia': 'Import media',
  'home.recent': 'Jump back in',
  'home.samples': 'Sample projects',
  'settings.title': 'Settings',
  'settings.general': 'General',
  'settings.data': 'Data & storage',
  'settings.performance': 'Performance',
  'settings.privacy': 'Privacy',
  'settings.shortcuts': 'Shortcuts',
  'settings.language': 'Language',
  'settings.about': 'About',
  'settings.theme': 'Theme',
  'settings.theme.dark': 'Dark',
  'settings.theme.light': 'Light',
  'settings.highContrast': 'High contrast',
  'settings.uiScale': 'Interface size',
  'settings.reduceMotion': 'Reduce motion',
  'settings.autosave': 'Autosave',
  'settings.backups': 'Local backups',
  'settings.storage': 'Storage used',
  'settings.cleanOrphans': 'Remove orphaned files',
  'settings.clearWaveforms': 'Clear waveform cache',
  'settings.lowEnd': 'Low-end device mode',
  'settings.batterySaver': 'Battery saver',
  'settings.thermalGuard': 'Thermal guard',
  'settings.telemetry': 'Crash reports',
  'settings.telemetryOff': 'Off — nothing leaves this device',
  'settings.updateCheck': 'Check for updates',
  'settings.bugReport': 'Report a bug',
  'settings.changelog': "What's new",
  'settings.licenses': 'Licenses',
  'settings.support': 'Support the project',
  'common.close': 'Close',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.remove': 'Remove',
  'common.restore': 'Restore',
  'common.download': 'Download',
  'common.import': 'Import',
  'common.export': 'Export',
  'common.reset': 'Reset',
  'common.on': 'On',
  'common.off': 'Off',
  'common.auto': 'Auto',
  'export.noWatermark': 'No watermark. No upload. Everything is rendered on this device.',
  'recovery.title': 'Recover your last session?',
  'recovery.body': 'Lemonit closed unexpectedly. Your autosaved project is still on this device.',
  'recovery.restore': 'Restore it',
  'recovery.discard': 'Start fresh',
  'privacy.localFirst': 'All editing and AI run on this device.',
};

const CATALOGUES = new Map<string, Record<string, string>>([['en', EN]]);
let current = 'en';
const listeners = new Set<() => void>();

const KEY = 'lemonit-locale';

export function getLocale(): string { return current; }

export function localeInfo(code = current): LocaleInfo {
  return LOCALES.find((l) => l.code === code) ?? LOCALES[0];
}

export function isRTL(code = current): boolean { return localeInfo(code).rtl; }

export function onLocaleChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Translate a key, with {placeholder} interpolation and English fallback. */
export function t(key: string, vars?: Record<string, string | number>): string {
  const table = CATALOGUES.get(current) ?? EN;
  let out = table[key] ?? EN[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  return out;
}

export function availableKeys(): string[] { return Object.keys(EN); }

export function translationCoverage(code: string): { translated: number; total: number; percent: number } {
  const table = CATALOGUES.get(code);
  const total = Object.keys(EN).length;
  if (!table || code === 'en') return { translated: total, total, percent: 100 };
  const translated = Object.keys(EN).filter((k) => typeof table[k] === 'string' && table[k] && table[k] !== EN[k]).length;
  return { translated, total, percent: Math.round((translated / total) * 100) };
}

function applyDocument(code: string) {
  if (typeof document === 'undefined') return;
  const info = localeInfo(code);
  document.documentElement.lang = code;
  document.documentElement.dir = info.rtl ? 'rtl' : 'ltr';
  document.documentElement.dataset.locale = code;
}

/** Load a locale file from /locales and switch to it. */
export async function setLocale(code: string): Promise<void> {
  const info = localeInfo(code);
  if (!CATALOGUES.has(info.code)) {
    try {
      const url = new URL(`locales/${info.code}.json`, document.baseURI).href;
      const res = await fetch(url, { cache: 'force-cache' });
      if (res.ok) {
        const json = (await res.json()) as Record<string, string>;
        CATALOGUES.set(info.code, json);
      }
    } catch { /* fall back to English rather than break the UI */ }
  }
  current = info.code;
  try { localStorage.setItem(KEY, info.code); } catch { /* private mode */ }
  applyDocument(info.code);
  for (const fn of listeners) fn();
}

/** Restore the saved locale at startup. */
export async function initLocale(): Promise<string> {
  let saved = 'en';
  try { saved = localStorage.getItem(KEY) || ''; } catch { /* ignore */ }
  if (!saved) {
    const nav = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2) : 'en';
    saved = LOCALES.some((l) => l.code === nav) ? nav : 'en';
  }
  await setLocale(saved);
  return current;
}

// ---- regional formats ----

export function formatNumber(n: number, opts?: Intl.NumberFormatOptions): string {
  try { return new Intl.NumberFormat(localeTag(), opts).format(n); } catch { return String(n); }
}

export function formatDate(ts: number, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }): string {
  try { return new Intl.DateTimeFormat(localeTag(), opts).format(new Date(ts)); } catch { return new Date(ts).toISOString(); }
}

export function formatBytesLocalized(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${formatNumber(v, { maximumFractionDigits: i === 0 ? 0 : 1 })} ${units[i]}`;
}

export function localeTag(): string {
  const info = localeInfo();
  return `${info.code}-${info.region}`;
}

/** Test seam / offline seeding: register a catalogue without a fetch. */
export function registerCatalogue(code: string, table: Record<string, string>): void {
  CATALOGUES.set(code, table);
}
