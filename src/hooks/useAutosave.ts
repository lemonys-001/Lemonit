/** Debounced autosave of the project + asset metadata to IndexedDB. */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { saveProject } from '../db';
import { debounce } from '../lib/utils';

const persist = debounce(() => {
  const { project, assets, setUI } = useStore.getState();
  void saveProject(project, assets).then(() => setUI({ autosaveAt: Date.now() })).catch(() => undefined);
}, 1200);

export function useAutosave() {
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  useEffect(() => { persist(); }, [project, assets]);
}
