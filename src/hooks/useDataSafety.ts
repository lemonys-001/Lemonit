/**
 * Wires the data-safety layer into the app lifecycle:
 *  - a session marker so an unexpected exit can be detected and recovered
 *  - undo history persisted alongside the project, restored on load
 *  - battery + frame-time watchers feeding the preview quality tier
 *
 * All of it is local. No network call is made from this hook.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import {
  beginSession, clearCrash, detectCrash, heartbeat, markCleanExit,
  loadHistory, saveHistory, createBackup,
} from '../lib/dataSafety';
import { decideTier, FrameWatchdog, saveSafetyPrefs, watchPower } from '../lib/deviceProfile';
import { debounce } from '../lib/utils';

const persistHistory = debounce((projectId: string, past: unknown[], future: unknown[]) => {
  void saveHistory(projectId, past as never, future as never).catch(() => undefined);
}, 2500);

/** One automatic backup every 10 minutes of editing, rotated to the last 5. */
const AUTO_BACKUP_MS = 10 * 60 * 1000;

export function useDataSafety() {
  const projectId = useStore((s) => s.project.id);
  const loaded = useStore((s) => s.ui.projectLoaded);
  const past = useStore((s) => s.past);
  const future = useStore((s) => s.future);
  const prefs = useStore((s) => s.safety.prefs);
  const started = useRef<string | null>(null);
  const lastBackup = useRef(0);
  // Crash detection must finish before a new session marker is written, or it
  // overwrites the very marker detection is about to read (reproduced: the
  // recovery offer never appeared after a real crash).
  const [crashChecked, setCrashChecked] = useState(false);

  // ---- crash detection, once per app start ----
  useEffect(() => {
    void (async () => {
      try {
        const report = await detectCrash();
        if (report.crashed && report.recoverable) useStore.getState().setCrash(report);
        else await clearCrash();
      } finally {
        setCrashChecked(true);
      }
    })();
  }, []);

  // ---- this tab is going away on purpose ----
  // Registered at mount, not at project load: a reload straight after the
  // first paint must still be recorded as a clean exit.
  useEffect(() => {
    const bye = () => markCleanExit();
    const onHide = () => { if (document.visibilityState === 'hidden') markCleanExit(); };
    window.addEventListener('pagehide', bye);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', bye);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  // ---- session marker ----
  useEffect(() => {
    if (!crashChecked || !loaded || !projectId) return;
    if (started.current !== projectId) {
      started.current = projectId;
      void beginSession(useStore.getState().project);
      void loadHistory(projectId).then((h) => {
        if (!h || !h.past.length) return;
        // Only restore a stack that belongs to the project we just loaded.
        const s = useStore.getState();
        if (s.project.id === projectId && s.past.length === 0) {
          useStore.setState({ past: h.past, future: h.future });
          s.toast(`Restored ${h.past.length} undo step${h.past.length === 1 ? '' : 's'} from your last session`, 'info', 7000);
        }
      }).catch(() => undefined);
    }
  }, [crashChecked, loaded, projectId]);

  // ---- history + heartbeat + rotated backups ----
  useEffect(() => {
    if (!loaded || !projectId) return;
    persistHistory(projectId, past, future);
    void heartbeat(1).catch(() => undefined);
    const now = Date.now();
    if (now - lastBackup.current > AUTO_BACKUP_MS && past.length > 0) {
      lastBackup.current = now;
      const s = useStore.getState();
      void createBackup(s.project, s.assets).catch(() => undefined);
    }
  }, [past, future, loaded, projectId]);

  // ---- battery ----
  useEffect(() => {
    let off: (() => void) | null = null;
    let cancelled = false;
    void watchPower((power) => {
      if (cancelled) return;
      const s = useStore.getState().safety;
      useStore.getState().setSafety({ power, decision: decideTier(s.prefs, s.device, power, s.perf) });
    }).then((fn) => { if (cancelled) fn(); else off = fn; });
    return () => { cancelled = true; off?.(); };
  }, []);

  // ---- frame-time watchdog ----
  useEffect(() => {
    const watchdog = new FrameWatchdog(30);
    let last = performance.now();
    let raf = 0;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      const now = performance.now();
      const dt = now - last;
      last = now;
      // Only judge frames while something is actually playing.
      if (useStore.getState().playing && watchdog.sample(dt)) {
        const s = useStore.getState().safety;
        const perf = watchdog.state();
        const decision = decideTier(s.prefs, s.device, s.power, perf);
        useStore.getState().setSafety({ perf, decision });
        if (decision.tier === 'saver' && perf.reason) {
          useStore.getState().toast(perf.reason, 'info', 9000);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, []);

  // ---- prefs changes recompute the tier immediately ----
  useEffect(() => {
    const s = useStore.getState().safety;
    useStore.getState().setSafety({ decision: decideTier(prefs, s.device, s.power, s.perf) });
    saveSafetyPrefs(prefs);
  }, [prefs]);
}
