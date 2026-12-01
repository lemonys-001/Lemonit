/**
 * Visibility preference for the native "v1.2.1 · Updates" chip.
 *
 * The chip sits over the timeline permanently, so it needs to be dismissible
 * and stay dismissed across launches. Kept in localStorage (not the project)
 * because it is a device/UI preference, not project data.
 */
import { useCallback, useSyncExternalStore } from 'react';

const KEY = 'lemonit-update-chip-hidden';
const listeners = new Set<() => void>();

function read(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

let cached = read();

function write(hidden: boolean) {
  cached = hidden;
  try {
    if (hidden) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch { /* private mode: keep the in-memory value */ }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // Another tab / the storage event should stay in sync.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) { cached = read(); cb(); }
  };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(cb); window.removeEventListener('storage', onStorage); };
}

/** True when the user hid the update chip. */
export function useUpdateChipHidden(): boolean {
  return useSyncExternalStore(subscribe, () => cached, () => false);
}

export function setUpdateChipHidden(hidden: boolean) { write(hidden); }

export function useUpdateChipToggle(): [boolean, () => void] {
  const hidden = useUpdateChipHidden();
  const toggle = useCallback(() => write(!hidden), [hidden]);
  return [hidden, toggle];
}
