/**
 * Shared PWA install prompt. `beforeinstallprompt` fires once, long before any
 * menu is opened, so the event is captured at module load and shared — the top
 * bar button and the mobile overflow menu both read the same state.
 */
import { useEffect, useState } from 'react';

export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

let pending: InstallPromptEvent | null = null;
let installed = typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    pending = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    pending = null;
    emit();
  });
}

/** True when the app is already running as an installed/standalone app. */
export function isInstalled() {
  return installed;
}

/**
 * Trigger the native install prompt. Returns false when the browser has not
 * offered one, so the caller can show the manual "Add to Home Screen" hint.
 */
export async function promptInstall(): Promise<boolean> {
  if (!pending) return false;
  const evt = pending;
  pending = null;
  emit();
  await evt.prompt();
  await evt.userChoice;
  return true;
}

export function useInstallPrompt() {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  return { canInstall: !!pending, installed };
}
