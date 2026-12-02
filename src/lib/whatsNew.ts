/**
 * "What's new" — a small, honest release-notes dialog shown once per version.
 * The notes are bundled (no network), and the last-seen version is stored on
 * the device. Only versions with an entry here produce a dialog.
 */

export interface WhatsNewEntry { title: string; items: { heading: string; body: string }[] }

export const WHATS_NEW: Record<string, WhatsNewEntry> = {
  '1.5.0': {
    title: 'What’s new in Lemonit 1.5.0',
    items: [
      { heading: 'Loop & repeat', body: 'Repeat a clip ×2 or ×3 from the context menu or the palette — later clips ripple to make room.' },
      { heading: 'Fit / Fill framing', body: 'One tap to letterbox a clip inside the frame or scale it to cover the frame.' },
      { heading: 'Media bins', body: 'Organise the library into bins and filter by them, like a classic project panel.' },
      { heading: 'Shareable presets', body: 'Save text styles and colour looks, then export/import them as JSON to share with anyone.' },
      { heading: 'Preview guides', body: 'Rule-of-thirds and title/action-safe overlays, plus a loop-playback toggle.' },
    ],
  },
};

const KEY = 'lemonit-seen-version';

export function lastSeenVersion(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

export function markVersionSeen(version: string): void {
  try { localStorage.setItem(KEY, version); } catch { /* private mode */ }
}

/** Show the dialog only when this version has notes and hasn't been seen. */
export function shouldShowWhatsNew(seen: string | null, current: string): boolean {
  return !!WHATS_NEW[current] && seen !== current;
}
