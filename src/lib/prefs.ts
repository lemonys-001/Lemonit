/**
 * Local preferences. Everything here is stored on the device; nothing is sent
 * anywhere. Crash reporting is opt-in and, even when enabled, only prepares a
 * GitHub issue the user can read and edit before submitting.
 */

export interface Prefs {
  highContrast: boolean;
  uiScale: number;          // 0.85 .. 1.4
  reduceMotion: boolean;
  autosaveSeconds: number;  // debounce window
  backupLimit: number;
  updateCheck: boolean;
  crashReports: boolean;
  showTips: boolean;
  /** Remembered last settings tab. */
  settingsTab: string;
}

export const DEFAULT_PREFS: Prefs = {
  highContrast: false, uiScale: 1, reduceMotion: false,
  autosaveSeconds: 1.2, backupLimit: 5,
  updateCheck: false, crashReports: false, showTips: true,
  settingsTab: 'general',
};

const KEY = 'lemonit-prefs';

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Prefs>;
    const merged = { ...DEFAULT_PREFS, ...raw };
    merged.uiScale = Math.min(1.4, Math.max(0.85, Number(merged.uiScale) || 1));
    merged.autosaveSeconds = Math.min(10, Math.max(0.3, Number(merged.autosaveSeconds) || 1.2));
    merged.backupLimit = Math.min(20, Math.max(1, Math.round(Number(merged.backupLimit) || 5)));
    return merged;
  } catch { return { ...DEFAULT_PREFS }; }
}

export function savePrefs(patch: Partial<Prefs>): Prefs {
  const next = { ...loadPrefs(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  applyPrefs(next);
  return next;
}

/** Apply the visual preferences to the document root. */
export function applyPrefs(p: Prefs = loadPrefs()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.contrast = p.highContrast ? 'high' : 'normal';
  root.dataset.motion = p.reduceMotion ? 'reduced' : 'full';
  root.style.setProperty('--ui-scale', String(p.uiScale));
  // The scale multiplies the type ramp, so every rem-free font-size follows.
  root.style.setProperty('--fs-sm', `${Math.round(11 * p.uiScale)}px`);
  root.style.setProperty('--fs-md', `${Math.round(13 * p.uiScale)}px`);
  root.style.setProperty('--fs-lg', `${Math.round(17 * p.uiScale)}px`);
}

export const REPO_URL = 'https://github.com/lemonys-001/Lemonit';
export const SPONSORS_URL = 'https://github.com/sponsors/lemonys-001';

export interface CrashDraft { title: string; body: string; url: string }

/**
 * Build a prefilled bug report. The user sees the exact text before anything
 * leaves the device, and submitting is a normal GitHub page they control.
 */
export function buildBugReport(info: {
  version: string; userAgent: string; screen: string; locale: string;
  project?: { tracks: number; clips: number; width: number; height: number; fps: number };
  lastError?: string;
  storage?: { usage: number; quota: number };
}): CrashDraft {
  const title = '[Bug] ';
  const body = [
    '**What happened?**',
    '',
    '<!-- Describe what you did and what went wrong. -->',
    '',
    '**What did you expect?**',
    '',
    '**Steps to reproduce**',
    '1. ',
    '',
    '---',
    '<details><summary>Environment (collected locally, edit freely)</summary>',
    '',
    '```json',
    JSON.stringify({
      lemonit: info.version,
      userAgent: info.userAgent,
      screen: info.screen,
      locale: info.locale,
      project: info.project,
      storage: info.storage,
      lastError: info.lastError,
    }, null, 2),
    '```',
    '',
    '</details>',
  ].join('\n');
  const url = `${REPO_URL}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}&labels=bug`;
  return { title, body, url };
}

/** What a crash report would contain, for the privacy preview. */
export function crashReportFields(): string[] {
  return [
    'Lemonit version',
    'Browser user-agent string',
    'Window size and pixel ratio',
    'Selected language',
    'Project shape: track count, clip count, resolution, frame rate',
    'Storage usage and quota (numbers only)',
    'The last error message, if any',
  ];
}

export function neverSent(): string[] {
  return [
    'Your media files, thumbnails or audio',
    'Project names, file names or paths',
    'Timeline contents, text or captions',
    'Anything that identifies you — there is no account and no ID',
  ];
}
