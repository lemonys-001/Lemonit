/** Debounced autosave of the project + asset metadata to IndexedDB. */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { saveProject } from '../db';
import { debounce } from '../lib/utils';

/** Only nag once per failure streak, not on every keystroke. */
let warned = false;

const persist = debounce(() => {
  const { project, assets, setUI, toast } = useStore.getState();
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
        const msg = (err as Error)?.message ?? 'unknown error';
        toast(`Autosave failed: ${msg}. Export a .lemonit file to keep your work.`, 'error');
      }
    });
}, 1200);

export function useAutosave() {
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  useEffect(() => { persist(); }, [project, assets]);
}
