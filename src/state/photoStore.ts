/**
 * Photo-editor state (zustand), independent from the video timeline store.
 * Each photo has its own non-destructive edit; undo/redo operates on the active
 * photo's edit. Pixels live in IndexedDB; the project metadata autosaves.
 */
import { create } from 'zustand';
import type { ColorSettings } from '../types';
import type { PhotoEdit, PhotoExportSettings, PhotoMeta } from '../photo/types';
import { defaultPhotoEdit, defaultPhotoExport } from '../photo/types';
import { applyPreset, cropForAspect, orientedDims, rotateStep, sanitizeCrop } from '../photo/edit';
import { loadPhotoImage } from '../engine/photoRender';
import { putMedia, deleteMedia } from '../db';
import { loadPhotoProject, savePhotoProject } from '../photo/photoDB';
import { clone, debounce, uid } from '../lib/utils';

const MAX_HISTORY = 60;

export type PhotoTool = 'adjust' | 'local' | 'crop' | 'looks' | 'ai' | 'export';

interface PhotoStore {
  photos: PhotoMeta[];
  activeId: string | null;
  edits: Record<string, PhotoEdit>;
  past: PhotoEdit[];
  future: PhotoEdit[];
  exportSettings: PhotoExportSettings;
  tool: PhotoTool;
  compare: boolean;        // show original (before)
  busy: { label: string; progress: number } | null;
  loaded: boolean;

  init: () => Promise<void>;
  addPhotos: (files: File[] | FileList) => Promise<PhotoMeta[]>;
  addPhotoBlob: (blob: Blob, name: string, hasAlpha: boolean) => Promise<PhotoMeta>;
  removePhoto: (id: string) => void;
  setActive: (id: string) => void;

  beginHistory: () => void;
  patchEdit: (patch: Partial<PhotoEdit>, history?: boolean) => void;
  patchColor: (patch: Partial<ColorSettings>, history?: boolean) => void;
  setCrop: (crop: PhotoEdit['crop'], history?: boolean) => void;
  setAspect: (ratio: number | null) => void;
  rotate: (dir: 1 | -1) => void;
  flip: (axis: 'h' | 'v') => void;
  applyLook: (id: string) => void;
  reset: () => void;
  undo: () => void;
  redo: () => void;

  setExport: (patch: Partial<PhotoExportSettings>) => void;
  setTool: (t: PhotoTool) => void;
  setCompare: (v: boolean) => void;
  setBusy: (b: { label: string; progress: number } | null) => void;
}

function activeEdit(s: PhotoStore): PhotoEdit {
  return (s.activeId && s.edits[s.activeId]) || defaultPhotoEdit();
}

const persist = debounce(() => {
  const s = usePhotoStore.getState();
  void savePhotoProject({
    photos: s.photos, edits: s.edits, activeId: s.activeId,
    exportSettings: s.exportSettings, savedAt: Date.now(),
  });
}, 600);

/** Probe an image blob → metadata + thumbnail + alpha flag. */
async function probePhoto(id: string, blob: Blob, name: string): Promise<PhotoMeta> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadPhotoImage(url);
    const w = img.naturalWidth, h = img.naturalHeight;
    // thumbnail + alpha detection at low res
    const tw = 200;
    const th = Math.max(1, Math.round((h / w) * tw));
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, tw, th);
    const thumb = c.toDataURL('image/jpeg', 0.7);
    let hasAlpha = false;
    if (/png|webp|gif|avif/i.test(blob.type) || /\.png|\.webp/i.test(name)) {
      const data = ctx.getImageData(0, 0, tw, th).data;
      for (let i = 3; i < data.length; i += 4) { if (data[i] < 250) { hasAlpha = true; break; } }
    }
    return { id, name, width: w, height: h, mime: blob.type || 'image/png', size: blob.size, thumb, createdAt: Date.now(), hasAlpha };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const usePhotoStore = create<PhotoStore>((set, get) => ({
  photos: [],
  activeId: null,
  edits: {},
  past: [],
  future: [],
  exportSettings: defaultPhotoExport(),
  tool: 'adjust',
  compare: false,
  busy: null,
  loaded: false,

  init: async () => {
    if (get().loaded) return;
    try {
      const rec = await loadPhotoProject();
      if (rec) {
        // Older saved projects predate local adjustments; normalize so the
        // renderer never has to guess whether `locals` exists.
        const edits: Record<string, PhotoEdit> = {};
        for (const [id, e] of Object.entries(rec.edits || {})) {
          edits[id] = { ...defaultPhotoEdit(), ...(e as PhotoEdit), locals: (e as PhotoEdit)?.locals ?? [] };
        }
        set({
          photos: rec.photos, edits, activeId: rec.activeId,
          exportSettings: { ...defaultPhotoExport(), ...rec.exportSettings }, loaded: true,
        });
        return;
      }
    } catch { /* ignore corrupt cache */ }
    set({ loaded: true });
  },

  addPhotos: async (files) => {
    const added: PhotoMeta[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name)) continue;
      const id = uid('photo');
      try {
        await putMedia(id, file);
        const meta = await probePhoto(id, file, file.name);
        added.push(meta);
      } catch { await deleteMedia(id); }
    }
    if (added.length) {
      const edits = { ...get().edits };
      for (const m of added) edits[m.id] = defaultPhotoEdit();
      set({
        photos: [...get().photos, ...added],
        edits,
        activeId: added[added.length - 1].id,
        past: [], future: [],
      });
      persist();
    }
    return added;
  },

  addPhotoBlob: async (blob, name, hasAlpha) => {
    const id = uid('photo');
    await putMedia(id, blob);
    const meta = await probePhoto(id, blob, name);
    meta.hasAlpha = hasAlpha || meta.hasAlpha;
    set({
      photos: [...get().photos, meta],
      edits: { ...get().edits, [id]: defaultPhotoEdit() },
      activeId: id, past: [], future: [],
    });
    persist();
    return meta;
  },

  removePhoto: (id) => {
    void deleteMedia(id);
    const edits = { ...get().edits };
    delete edits[id];
    const photos = get().photos.filter((p) => p.id !== id);
    const activeId = get().activeId === id ? (photos[photos.length - 1]?.id ?? null) : get().activeId;
    set({ photos, edits, activeId, past: [], future: [] });
    persist();
  },

  setActive: (id) => {
    if (!get().edits[id]) return;
    set({ activeId: id, past: [], future: [], compare: false });
    persist();
  },

  beginHistory: () => {
    const s = get();
    const cur = activeEdit(s);
    const last = s.past[s.past.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(cur)) return;
    set({ past: [...s.past.slice(-MAX_HISTORY + 1), clone(cur)], future: [] });
  },

  patchEdit: (patch, history = true) => {
    const s = get();
    if (!s.activeId) return;
    if (history) get().beginHistory();
    const cur = activeEdit(s);
    const next = { ...cur, ...patch };
    set({ edits: { ...s.edits, [s.activeId]: next } });
    persist();
  },

  patchColor: (patch, history = true) => {
    const s = get();
    if (!s.activeId) return;
    if (history) get().beginHistory();
    const cur = activeEdit(s);
    set({ edits: { ...s.edits, [s.activeId]: { ...cur, color: { ...cur.color, ...patch }, preset: 'none' } } });
    persist();
  },

  setCrop: (crop, history = true) => get().patchEdit({ crop: sanitizeCrop(crop) }, history),

  setAspect: (ratio) => {
    const s = get();
    const meta = s.photos.find((p) => p.id === s.activeId);
    if (!meta) return;
    const o = orientedDims(meta.width, meta.height, activeEdit(s).rotation);
    get().patchEdit({ crop: cropForAspect(o.w, o.h, ratio) });
  },

  rotate: (dir) => {
    const cur = activeEdit(get());
    get().patchEdit({ rotation: rotateStep(cur.rotation, dir) });
  },

  flip: (axis) => {
    const cur = activeEdit(get());
    get().patchEdit(axis === 'h' ? { flipH: !cur.flipH } : { flipV: !cur.flipV });
  },

  applyLook: (id) => {
    const cur = activeEdit(get());
    get().patchEdit(applyPreset(cur, id));
  },

  reset: () => {
    const s = get();
    if (!s.activeId) return;
    get().beginHistory();
    set({ edits: { ...s.edits, [s.activeId]: defaultPhotoEdit() } });
    persist();
  },

  undo: () => {
    const s = get();
    if (!s.activeId || !s.past.length) return;
    const prev = s.past[s.past.length - 1];
    set({
      edits: { ...s.edits, [s.activeId]: prev },
      past: s.past.slice(0, -1),
      future: [clone(activeEdit(s)), ...s.future].slice(0, MAX_HISTORY),
    });
    persist();
  },

  redo: () => {
    const s = get();
    if (!s.activeId || !s.future.length) return;
    const next = s.future[0];
    set({
      edits: { ...s.edits, [s.activeId]: next },
      past: [...s.past, clone(activeEdit(s))].slice(-MAX_HISTORY),
      future: s.future.slice(1),
    });
    persist();
  },

  setExport: (patch) => { set({ exportSettings: { ...get().exportSettings, ...patch } }); persist(); },
  setTool: (t) => set({ tool: t }),
  setCompare: (v) => set({ compare: v }),
  setBusy: (b) => set({ busy: b }),
}));

// A selector must return a STABLE snapshot. defaultPhotoEdit() allocates a new
// object on every call, so with no active photo (always true on first open)
// useSyncExternalStore saw a new value each time and re-rendered forever —
// React #185, which unmounted the whole app. Share one frozen empty edit.
export const EMPTY_PHOTO_EDIT: PhotoEdit = Object.freeze(defaultPhotoEdit());

/** Selector: the active photo's edit (or the shared empty edit). */
export function useActiveEdit(): PhotoEdit {
  return usePhotoStore((s) => (s.activeId && s.edits[s.activeId]) || EMPTY_PHOTO_EDIT);
}

export function useActivePhoto(): PhotoMeta | null {
  return usePhotoStore((s) => s.photos.find((p) => p.id === s.activeId) ?? null);
}
