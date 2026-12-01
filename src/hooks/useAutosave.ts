/** Debounced autosave of the project + asset metadata to IndexedDB. */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { saveProject } from '../db';
import { errorMessage } from '../lib/utils';
import { loadPrefs } from '../lib/prefs';

/** Only nag once per failure streak, not on every keystroke. */
let warned = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function persistNow() {
  const { project, assets, setUI, toast, ui } = useStore.getState();
  // Do not write the placeholder project that exists before IndexedDB answers:
  // it created empty duplicate "Untitled project" rows on slow devices.
  if (!ui.projectLoaded) return;
  void saveProject(project, assets)
    .then(() => {
      setUI({ autosaveAt: Date.now(), autosaveFailed: false });
      if (warned) {
        warned = false;
        toast('Autosave is working again', 'success');
      }
    })
    .catch((err: unknown) => {
      // A silent catch left the top bar saying "Saved" while nothing was
      // written — the user only found out after losing work.
      setUI({ autosaveAt: null, autosaveFailed: true });
      if (!warned) {
        warned = true;
        const msg = errorMessage(err);
        toast(`Autosave failed: ${msg}. Export a .lemonit file to keep your work.`, 'error');
      }
    });
}

/** Read the delay fresh each time so the settings slider takes effect at once. */
function schedulePersist() {
  if (timer) clearTimeout(timer);
  const ms = Math.round(loadPrefs().autosaveSeconds * 1000);
  timer = setTimeout(persistNow, ms);
}

export function useAutosave() {
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const loaded = useStore((s) => s.ui.projectLoaded);
  useEffect(() => { if (loaded) schedulePersist(); }, [project, assets, loaded]);
}
