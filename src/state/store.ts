/**
 * Central app state (zustand). The project is plain JSON; every mutating
 * action goes through `commit`, which pushes an undo snapshot. Playback and
 * UI state live outside history.
 */
import { create } from 'zustand';
import type { CrashReport } from '../lib/dataSafety';
import { withUsage, type AiUsage } from '../lib/aiLabel';
import {
  DEFAULT_SAFETY_PREFS, decideTier as decideTierImpl, detectDevice, loadSafetyPrefs,
  type DeviceProfile, type PerformanceState, type PowerState, type SafetyPrefs, type TierDecision,
} from '../lib/deviceProfile';
import type {
  Asset, Clip, ExportSettings, Project, TabId, Theme, Toast, Track, TrackKind, KeyframeProp, Ease, StageTool, DrawStroke, Marker } from '../types';
import { makeClip, makeProject, makeTrack, defaultText, defaultExport, CLIP_COLORS, normalizeClip } from '../lib/defaults';
import { neighbourTrack } from '../lib/layers';
import { drawRenderer } from '../engine/drawRender';
import { clamp, clone, projectDuration, uid, evalKeyframes } from '../lib/utils';
import { resolveStart, overwriteRange } from '../lib/overlap';
import { migrateMarkers } from '../lib/markers';

const MAX_HISTORY = 80;

export interface SafetyState {
  prefs: SafetyPrefs;
  device: DeviceProfile;
  power: PowerState;
  perf: PerformanceState;
  decision: TierDecision;
}

function initialSafety(): SafetyState {
  const prefs = typeof localStorage === 'undefined' ? DEFAULT_SAFETY_PREFS : loadSafetyPrefs();
  const device = typeof navigator === 'undefined'
    ? { mobile: false, cores: 8, memoryGB: 8, lowEnd: false, reasons: [] }
    : detectDevice();
  const power: PowerState = { supported: false, charging: true, level: 1, dischargingMinutes: null };
  const perf: PerformanceState = { frameMs: 0, droppedRatio: 0, throttled: false, reason: '' };
  return { prefs, device, power, perf, decision: decideTierImpl(prefs, device, power, perf) };
}

export interface UIState {
  mode: 'video' | 'photo';
  tab: TabId;
  theme: Theme;
  dockWidth: number;      // px, desktop left panel
  previewSplit: number;   // 0..1 fraction of height for preview area
  inspectorOpen: boolean;
  sheet: string | null;   // mobile bottom-sheet id
  showOnboarding: boolean;
  showShortcuts: boolean;
  showModelManager: boolean;
  showProjects: boolean;
  // viaTouch marks a menu opened by long-press, so the ghost click that the
  // finger's release synthesises can be swallowed instead of firing an item.
  contextMenu: { x: number; y: number; clipId: string; viaTouch?: boolean } | null;
  snapEnabled: boolean;
  /** True once the last project has been read from IndexedDB (or the read
      failed). Autosave must wait for it, or the initial empty makeProject()
      gets written as a brand-new record before the real project arrives. */
  projectLoaded: boolean;
  autosaveAt: number | null;
  /** Set when the last autosave attempt threw, so the top bar stops claiming "Saved". */
  autosaveFailed: boolean;
  pickMode: { clipId: string } | null;
  /** Set when the GPU refuses/fails a context or shader, so the UI can explain
   *  the real reason instead of a generic "WebGL unavailable". */
  gpuError: { message: string; detail: string; gpu: string } | null;
  /** Incremented to ask the preview to remount its <canvas>. A lost context
   *  cannot be revived on the same canvas element, so recovery has to go
   *  through React the same way the manual "Try again" button does. */
  gpuRemount: number;
  /** Go-to-time dialog (G). */
  showGoto: boolean;
  showPalette: boolean;
  /** Settings / data-safety modal. */
  showSettings: boolean;
  /** Home screen vs the editor. The app opens on Home until a project is chosen. */
  screen: 'home' | 'editor';
  /** What the on-canvas overlay is manipulating. */
  stageTool: StageTool;
  /** Active crop aspect preset id ('free' = unlocked). */
  cropAspect: string;
  /** Brush settings for the drawing tool. */
  brush: { color: string; width: number; opacity: number; erase: boolean };
  /** UI complexity. 'beginner' hides advanced inspector sections and dock
   *  tabs so a first-time editor sees a calm, focused surface; 'pro' shows
   *  everything. Persisted on the device. */
  skillLevel: 'beginner' | 'pro';
  /** Framing guides drawn over the preview (visual only, never exported). */
  guides: 'none' | 'thirds' | 'safe' | 'both';
  /** Loop preview playback at the end of the timeline. Persisted. */
  loopPlayback: boolean;
  /** Auto-key: record transform edits as keyframes at the playhead. Persisted. */
  autoKey: boolean;
  /** Force-open the What's New dialog (Settings → About). */
  showWhatsNew: boolean;
}

/** A destructive action awaiting the user's confirmation. */
export interface ConfirmRequest {
  title: string;
  /** Names the item and spells out what is lost. */
  body: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

interface Store {
  project: Project;
  assets: Record<string, Asset>;
  selection: string[];
  shuttle: number;
  time: number;
  playing: boolean;
  zoom: number;          // px per second
  scrollX: number;       // timeline scroll px
  exportSettings: ExportSettings;
  ui: UIState;
  confirm: ConfirmRequest | null;
  toasts: Toast[];
  busy: { label: string; progress: number } | null;
  past: Project[];
  future: Project[];
  mediaVersion: number;  // bump to signal engine that assets changed
  /** Device/battery/thermal state that drives the preview quality tier. */
  safety: SafetyState;
  /** Set when the previous session ended without a clean close. */
  crash: CrashReport | null;

  // ---- history ----
  commit: (fn: (p: Project) => void, label?: string) => void;
  beginHistory: () => void;
  update: (fn: (p: Project) => void) => void; // no history (drag frames)
  undo: () => void;
  redo: () => void;

  // ---- project ----
  newProject: (name?: string) => void;
  loadProjectData: (p: Project, assets: Asset[]) => void;
  setProjectName: (name: string) => void;
  setSettings: (s: Partial<Project['settings']>) => void;
  addMarker: (t: number) => void;
  removeMarker: (t: number) => void;
  /** Rename / recolour the marker at a time (no-op when none is there). */
  updateMarker: (t: number, patch: Partial<Omit<Marker, 't'>>) => void;

  // ---- assets ----
  addAsset: (a: Asset) => void;
  /** Patch asset metadata (probe results, relink, provenance) without history. */
  updateAsset: (id: string, patch: Partial<Asset>) => void;
  /** Append an AI-provenance entry to a clip and/or asset (no undo noise). */
  recordAiUsage: (target: { clipId?: string; assetId?: string }, feature: AiUsage['feature'], model?: string) => void;
  removeAsset: (id: string) => void;

  // ---- tracks ----
  addTrack: (kind: TrackKind) => string;
  removeTrack: (id: string) => void;
  toggleTrack: (id: string, key: 'muted' | 'hidden' | 'locked' | 'solo' | 'duck') => void;
  renameTrack: (id: string, name: string) => void;

  // ---- clips ----
  addClip: (trackId: string, partial: Partial<Clip>) => string;
  updateClip: (id: string, patch: Partial<Clip>, history?: boolean) => void;
  updateClipColor: (id: string, patch: Partial<Clip['color']>, history?: boolean) => void;
  removeClips: (ids: string[], ripple?: boolean) => void;
  splitAt: (t: number, clipIds?: string[]) => void;
  duplicateClips: (ids: string[]) => void;
  mergeClips: (ids: string[]) => void;
  /** Move a clip. 'resolve' stops it against its neighbours (a track is one
   *  lane), 'overwrite' cuts away whatever the dropped range covers, 'free'
   *  writes the raw position (used by paste/insert paths that already fit). */
  moveClip: (id: string, start: number, trackId: string, history?: boolean, mode?: 'resolve' | 'overwrite' | 'free') => void;
  setKeyframe: (clipId: string, prop: KeyframeProp, t: number, v: number, ease?: Ease) => void;
  /** Change how a keyframe interpolates towards the next one. */
  setKeyframeEase: (clipId: string, prop: KeyframeProp, t: number, ease: Ease) => void;
  removeKeyframe: (clipId: string, prop: KeyframeProp, t: number) => void;
  /** Retime every property's key at `fromT` to `toT` (timeline diamond drag). */
  moveKeyframe: (clipId: string, fromT: number, toT: number, history?: boolean) => void;
  addTextClip: (style: Partial<ReturnType<typeof defaultText>>, at?: number) => string;
  /** Create (or reuse) a freehand-drawing clip at the playhead. */
  addDrawClip: (at?: number, duration?: number) => string;
  /** Commit one finished brush stroke to a drawing clip. */
  addStroke: (clipId: string, stroke: DrawStroke) => void;
  undoStroke: (clipId: string) => void;
  clearDraw: (clipId: string) => void;
  /** Bring a layer forward (+1) or send it back (-1) in paint order. */
  moveLayer: (clipId: string, dir: 1 | -1) => boolean;
  rippleDeleteRange: (trackId: string, from: number, to: number) => void;

  // ---- selection / playback ----
  select: (ids: string[], additive?: boolean) => void;
  setTime: (t: number) => void;
  setPlaying: (p: boolean) => void;
  /** J/K/L shuttle: signed speed multiplier, 0 = stopped. */
  setShuttle: (n: number) => void;
  setZoom: (z: number) => void;
  setScrollX: (x: number) => void;

  // ---- ui ----
  setUI: (patch: Partial<UIState>) => void;
  setMode: (m: 'video' | 'photo') => void;
  setTab: (t: TabId) => void;
  toggleTheme: () => void;
  toast: (text: string, kind?: Toast['kind'], progress?: number, durationMs?: number) => number;
  updateToast: (id: number, patch: Partial<Toast>) => void;
  dismissToast: (id: number) => void;
  setBusy: (b: { label: string; progress: number } | null) => void;
  setSafety: (patch: Partial<SafetyState>) => void;
  setCrash: (c: CrashReport | null) => void;
  /** Open the shared confirmation dialog. */
  askConfirm: (req: ConfirmRequest) => void;
  closeConfirm: () => void;
  setExportSettings: (patch: Partial<ExportSettings>) => void;
}

function findClip(p: Project, id: string): { track: Track; clip: Clip } | null {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { track, clip };
  }
  return null;
}

let toastId = 0;

export const useStore = create<Store>((set, get) => ({
  project: makeProject(),
  assets: {},
  selection: [],
  shuttle: 0,
  time: 0,
  playing: false,
  zoom: 60,
  scrollX: 0,
  exportSettings: defaultExport(),
  ui: {
    mode: (localStorage.getItem('lemonit-mode') as 'video' | 'photo') || 'video',
    tab: 'edit',
    theme: (localStorage.getItem('lemonit-theme') as Theme) || 'dark',
    dockWidth: 300,
    previewSplit: 0.56,
    inspectorOpen: true,
    sheet: null,
    showOnboarding: !localStorage.getItem('lemonit-onboarded'),
    showShortcuts: false,
    showModelManager: false,
    showProjects: false,
    contextMenu: null,
    snapEnabled: true,
    projectLoaded: false,
    autosaveAt: null,
    autosaveFailed: false,
    pickMode: null,
    gpuError: null,
    gpuRemount: 0,
    showGoto: false,
    showPalette: false,
    showSettings: false,
    // Remember where the user left off: a returning editor session reopen
    // straight into the timeline, a first run lands on Home.
    screen: (() => {
      try { return localStorage.getItem('lemonit-screen') === 'editor' ? 'editor' : 'home'; }
      catch { return 'home'; }
    })(),
    stageTool: 'select',
    cropAspect: 'free',
    brush: { color: '#f5d90a', width: 0.012, opacity: 1, erase: false },
    skillLevel: (localStorage.getItem('lemonit-skill') === 'beginner' ? 'beginner' : 'pro'),
    guides: 'none',
    loopPlayback: localStorage.getItem('lemonit-loop') === '1',
    autoKey: localStorage.getItem('lemonit-autokey') === '1',
    showWhatsNew: false,
  },
  confirm: null,
  toasts: [],
  busy: null,
  past: [],
  future: [],
  mediaVersion: 0,
  safety: initialSafety(),
  crash: null,

  commit: (fn) => {
    const { project, past } = get();
    const next = clone(project);
    fn(next);
    next.updatedAt = Date.now();
    set({ project: next, past: [...past.slice(-MAX_HISTORY + 1), project], future: [] });
  },

  beginHistory: () => {
    const { project, past } = get();
    // Skip duplicate snapshots (e.g. slider clicked without moving) so undo
    // never lands on a no-op state. Projects are small JSON; this is cheap.
    const last = past[past.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(project)) return;
    set({ past: [...past.slice(-MAX_HISTORY + 1), clone(project)], future: [] });
  },

  update: (fn) => {
    const next = clone(get().project);
    fn(next);
    next.updatedAt = Date.now();
    set({ project: next });
  },

  undo: () => {
    const { past, project, future } = get();
    if (!past.length) return;
    const prev = past[past.length - 1];
    set({
      project: prev,
      past: past.slice(0, -1),
      future: [clone(project), ...future].slice(0, MAX_HISTORY),
      selection: get().selection.filter((id) => findClip(prev, id)),
    });
  },

  redo: () => {
    const { past, project, future } = get();
    if (!future.length) return;
    const next = future[0];
    set({
      project: next,
      past: [...past, clone(project)].slice(-MAX_HISTORY),
      future: future.slice(1),
      selection: get().selection.filter((id) => findClip(next, id)),
    });
  },

  newProject: (name) => {
    set({
      project: makeProject(name),
      assets: {},
      selection: [],
      time: 0,
      playing: false,
      past: [],
      future: [],
      mediaVersion: get().mediaVersion + 1,
    });
  },

  loadProjectData: (p, assets) => {
    set({
      // Older saved projects predate fields like `perspective`; fill them in so
      // the renderer never reads undefined.
      project: {
        ...p,
        settings: { ...p.settings, duckDb: p.settings.duckDb ?? -12 },
        tracks: p.tracks.map((t) => ({ ...t, solo: t.solo ?? false, duck: t.duck ?? false, clips: t.clips.map(normalizeClip) })),
        // Saved projects (IndexedDB restore, samples, backups) may predate
        // named markers; the migration is idempotent and accepts both shapes.
        markers: migrateMarkers(p.markers),
      },
      assets: Object.fromEntries(assets.map((a) => [a.id, a])),
      selection: [],
      time: 0,
      playing: false,
      past: [],
      future: [],
      mediaVersion: get().mediaVersion + 1,
    });
  },

  setProjectName: (name) => get().commit((p) => { p.name = name; }),
  setSettings: (s) => get().commit((p) => { p.settings = { ...p.settings, ...s }; }),
  addMarker: (t) => get().commit((p) => {
    if (!p.markers.some((m) => Math.abs(m.t - t) <= 0.012)) {
      p.markers = [...p.markers, { t }].sort((a, b) => a.t - b.t);
    }
  }),
  removeMarker: (t) => get().commit((p) => { p.markers = p.markers.filter((m) => Math.abs(m.t - t) > 0.012); }),
  updateMarker: (t, patch) => get().commit((p) => {
    const m = p.markers.find((x) => Math.abs(x.t - t) <= 0.012);
    if (!m) return;
    if (patch.name !== undefined) {
      const name = patch.name.trim().slice(0, 80);
      if (name) m.name = name; else delete m.name;
    }
    if (patch.color !== undefined) {
      if (patch.color) m.color = patch.color; else delete m.color;
    }
  }),

  addAsset: (a) => set({ assets: { ...get().assets, [a.id]: a }, mediaVersion: get().mediaVersion + 1 }),
  updateAsset: (id, patch) => {
    const a = get().assets[id];
    if (!a) return;
    set({ assets: { ...get().assets, [id]: { ...a, ...patch } }, mediaVersion: get().mediaVersion + 1 });
  },
  recordAiUsage: (target, feature, model) => {
    if (target.clipId) {
      const found = findClip(get().project, target.clipId);
      if (found) get().updateClip(target.clipId, { ai: withUsage(found.clip.ai, feature, model) }, false);
    }
    if (target.assetId) {
      const a = get().assets[target.assetId];
      if (a) get().updateAsset(target.assetId, { ai: withUsage(a.ai, feature, model) });
    }
  },
  removeAsset: (id) => {
    const assets = { ...get().assets };
    delete assets[id];
    get().commit((p) => {
      for (const tr of p.tracks) tr.clips = tr.clips.filter((c) => c.assetId !== id);
    });
    set({ assets, mediaVersion: get().mediaVersion + 1 });
  },

  addTrack: (kind) => {
    const id = makeTrack(kind).id;
    get().commit((p) => {
      const count = p.tracks.filter((t) => t.kind === kind).length;
      const track = makeTrack(kind, `${kind[0].toUpperCase()}${kind.slice(1)} ${count + 1}`);
      track.id = id;
      // VN-style display order, top to bottom: audio, text, overlay, video...
      const order: Record<TrackKind, number> = { audio: 0, text: 1, overlay: 2, video: 3 };
      const idx = p.tracks.findIndex((t) => order[t.kind] > order[kind]);
      if (idx === -1) p.tracks.push(track);
      else p.tracks.splice(idx, 0, track);
    });
    return id;
  },

  removeTrack: (id) => get().commit((p) => { p.tracks = p.tracks.filter((t) => t.id !== id); }),

  toggleTrack: (id, key) => get().commit((p) => {
    const t = p.tracks.find((t) => t.id === id);
    if (t) t[key] = !t[key];
  }),

  renameTrack: (id, name) => get().commit((p) => {
    const t = p.tracks.find((t) => t.id === id);
    if (t) t.name = name;
  }),

  addClip: (trackId, partial) => {
    const id = partial.id ?? uid('clip');
    get().commit((p) => {
      const track = p.tracks.find((t) => t.id === trackId);
      if (!track) return;
      const clip = makeClip(trackId, { ...partial, id });
      track.clips.push(clip);
      track.clips.sort((a, b) => a.start - b.start);
    });
    return id;
  },

  updateClip: (id, patch, history = true) => {
    const apply = (p: Project) => {
      const found = findClip(p, id);
      if (!found) return;
      Object.assign(found.clip, patch);
      found.track.clips.sort((a, b) => a.start - b.start);
    };
    if (history) get().commit(apply);
    else get().update(apply);
  },

  updateClipColor: (id, patch, history = true) => {
    const apply = (p: Project) => {
      const found = findClip(p, id);
      if (found) found.clip.color = { ...found.clip.color, ...patch };
    };
    if (history) get().commit(apply);
    else get().update(apply);
  },

  removeClips: (ids, ripple = false) => {
    get().commit((p) => {
      for (const track of p.tracks) {
        const removed = track.clips.filter((c) => ids.includes(c.id));
        if (!removed.length) continue;
        track.clips = track.clips.filter((c) => !ids.includes(c.id));
        if (ripple) {
          for (const r of removed.sort((a, b) => b.start - a.start)) {
            for (const c of track.clips) {
              if (c.start >= r.start + r.duration - 0.001) c.start = Math.max(0, c.start - r.duration);
            }
          }
        }
      }
    });
    set({ selection: get().selection.filter((id) => !ids.includes(id)) });
  },

  splitAt: (t, clipIds) => {
    const { project, selection } = get();
    const targets = clipIds ?? (selection.length ? selection : project.tracks.flatMap((tr) => tr.clips.map((c) => c.id)));
    get().commit((p) => {
      for (const track of p.tracks) {
        const newClips: Clip[] = [];
        for (const clip of track.clips) {
          if (!targets.includes(clip.id)) continue;
          const local = t - clip.start;
          if (local <= 0.02 || local >= clip.duration - 0.02) continue;
          const right: Clip = clone(clip);
          right.id = uid('clip');
          right.start = t;
          right.duration = clip.duration - local;
          right.in = clip.reversed
            ? clip.in - (clip.duration - local) * clip.speed
            : clip.in + local * clip.speed;
          if (right.reversed) right.in = Math.max(0, right.in);
          right.fadeIn = 0;
          clip.duration = local;
          clip.fadeOut = 0;
          clip.transitionOut = null;
          // split keyframes at the cut point
          right.keyframes = {};
          for (const [prop, kfs] of Object.entries(clip.keyframes)) {
            if (!kfs) continue;
            const leftKfs = kfs.filter((k) => k.t <= local).map((k) => ({ ...k }));
            const rightKfs = kfs.filter((k) => k.t >= local).map((k) => ({ ...k, t: k.t - local }));
            // ensure boundary values exist
            const vAt = evalKeyframes(kfs, local, 0);
            if (!leftKfs.some((k) => Math.abs(k.t - local) < 0.001)) leftKfs.push({ t: local, v: vAt, ease: 'linear' });
            if (!rightKfs.some((k) => Math.abs(k.t) < 0.001)) rightKfs.unshift({ t: 0, v: vAt, ease: 'linear' });
            clip.keyframes[prop as KeyframeProp] = leftKfs;
            right.keyframes[prop as KeyframeProp] = rightKfs;
          }
          newClips.push(right);
        }
        track.clips.push(...newClips);
        track.clips.sort((a, b) => a.start - b.start);
      }
    });
  },

  duplicateClips: (ids) => {
    const newIds: string[] = [];
    get().commit((p) => {
      for (const track of p.tracks) {
        for (const clip of track.clips.filter((c) => ids.includes(c.id))) {
          const copy = clone(clip);
          copy.id = uid('clip');
          copy.start = clip.start + clip.duration;
          // shift later clips to make room
          for (const other of track.clips) {
            if (other.id !== clip.id && other.start >= copy.start - 0.001) other.start += copy.duration;
          }
          track.clips.push(copy);
          newIds.push(copy.id);
        }
        track.clips.sort((a, b) => a.start - b.start);
      }
    });
    set({ selection: newIds });
  },

  mergeClips: (ids) => {
    get().commit((p) => {
      for (const track of p.tracks) {
        const sel = track.clips.filter((c) => ids.includes(c.id)).sort((a, b) => a.start - b.start);
        if (sel.length < 2) continue;
        const sameAsset = sel.every((c) => c.assetId === sel[0].assetId && c.speed === sel[0].speed && c.reversed === sel[0].reversed);
        const adjacent = sel.every((c, i) => i === 0 || Math.abs(c.start - (sel[i - 1].start + sel[i - 1].duration)) < 0.05);
        if (!sameAsset || !adjacent || track.kind === 'text') continue;
        const first = sel[0];
        const last = sel[sel.length - 1];
        first.duration = last.start + last.duration - first.start;
        first.transitionOut = last.transitionOut;
        first.fadeOut = last.fadeOut;
        track.clips = track.clips.filter((c) => !ids.includes(c.id) || c.id === first.id);
      }
    });
  },

  moveClip: (id, start, trackId, history = true, mode = 'resolve') => {
    const apply = (p: Project) => {
      const found = findClip(p, id);
      if (!found) return;
      const target = p.tracks.find((t) => t.id === trackId);
      if (!target || target.locked) return;
      const moving = found.clip;
      const dest = target.clips.filter((c) => c.id !== id);
      let next = Math.max(0, start);

      if (mode === 'overwrite') {
        // Shift-drag: the dropped range wins, neighbours are cut away.
        const res = overwriteRange(dest, next, moving.duration, () => uid());
        target.clips = res.keep.concat(res.extra);
        if (res.remove.length) {
          set({ selection: get().selection.filter((sid) => !res.remove.includes(sid)) });
        }
      } else if (mode === 'resolve') {
        next = resolveStart(dest, moving.start, moving.duration, next, moving.duration);
      }

      moving.start = next;
      if (target.id !== found.track.id) {
        found.track.clips = found.track.clips.filter((c) => c.id !== id);
        moving.trackId = target.id;
      }
      // overwrite rebuilt the lane without the moving clip, so put it back
      if (!target.clips.some((c) => c.id === id)) target.clips.push(moving);
      target.clips.sort((a, b) => a.start - b.start);
      found.track.clips.sort((a, b) => a.start - b.start);
    };
    if (history) get().commit(apply);
    else get().update(apply);
  },

  setKeyframe: (clipId, prop, t, v, ease) => get().commit((p) => {
    const found = findClip(p, clipId);
    if (!found) return;
    const kfs = found.clip.keyframes[prop] ?? [];
    const existing = kfs.find((k) => Math.abs(k.t - t) < 0.02);
    if (existing) { existing.v = v; if (ease) existing.ease = ease; }
    else kfs.push({ t, v, ease: ease ?? 'linear' });
    kfs.sort((a, b) => a.t - b.t);
    found.clip.keyframes[prop] = kfs;
  }),

  setKeyframeEase: (clipId, prop, t, ease) => get().commit((p) => {
    const found = findClip(p, clipId);
    if (!found) return;
    const kfs = found.clip.keyframes[prop];
    if (!kfs) return;
    const k = kfs.find((x) => Math.abs(x.t - t) < 0.02);
    if (k) k.ease = ease;
  }),

  removeKeyframe: (clipId, prop, t) => get().commit((p) => {
    const found = findClip(p, clipId);
    if (!found) return;
    const kfs = found.clip.keyframes[prop];
    if (!kfs) return;
    const next = kfs.filter((k) => Math.abs(k.t - t) > 0.02);
    if (next.length) found.clip.keyframes[prop] = next;
    else delete found.clip.keyframes[prop];
  }),

  moveKeyframe: (clipId, fromT, toT, history = true) => {
    const apply = (p: Project) => {
      const found = findClip(p, clipId);
      if (!found) return;
      const c = found.clip;
      const t = clamp(toT, 0, c.duration);
      for (const prop of Object.keys(c.keyframes) as KeyframeProp[]) {
        const kfs = c.keyframes[prop];
        if (!kfs?.length) continue;
        const moving = kfs.find((k) => Math.abs(k.t - fromT) < 0.02);
        if (!moving) continue;
        // Drop any key already at the destination (the drag overwrites it),
        // then retime and keep the list sorted.
        const rest = kfs.filter((k) => k !== moving && Math.abs(k.t - t) >= 0.02);
        moving.t = t;
        rest.push(moving);
        rest.sort((a, b) => a.t - b.t);
        c.keyframes[prop] = rest;
      }
    };
    if (history) get().commit(apply);
    else get().update(apply);
  },

  addTextClip: (style, at) => {
    const { project, time, addClip, addTrack } = get();
    let track = project.tracks.find((t) => t.kind === 'text');
    if (!track) track = { id: addTrack('text') } as Track;
    const start = at ?? time;
    const id = addClip(track.id, {
      name: style.content?.slice(0, 24) || 'Text',
      start,
      duration: 4,
      text: defaultText(style),
      colorTag: '#ffb84d',
    });
    set({ selection: [id] });
    return id;
  },

  addDrawClip: (at, duration) => {
    const { project, time, addClip, addTrack, selection } = get();
    // Reuse the drawing clip under the playhead so continued sketching adds to
    // the same layer instead of stacking a new clip per stroke.
    const start = at ?? time;
    const existing = project.tracks
      .flatMap((t) => t.clips)
      .find((c) => c.draw && start >= c.start - 0.001 && start < c.start + c.duration);
    if (existing) { set({ selection: [existing.id] }); return existing.id; }
    let track = project.tracks.find((t) => t.kind === 'overlay' && t.clips.some((c) => c.draw));
    if (!track) track = project.tracks.find((t) => t.kind === 'overlay' && !t.clips.length);
    if (!track) {
      const id = addTrack('overlay');
      get().commit((p) => { const t = p.tracks.find((x) => x.id === id); if (t) t.name = 'Drawing'; });
      track = get().project.tracks.find((t) => t.id === id);
    }
    if (!track) return selection[0] ?? '';
    const id = addClip(track.id, {
      name: 'Drawing',
      start,
      duration: duration ?? 4,
      draw: { strokes: [], reveal: 0 },
      colorTag: '#b8f135',
    });
    set({ selection: [id] });
    return id;
  },

  addStroke: (clipId, stroke) => {
    if (stroke.points.length < 2) return;
    get().commit((p) => {
      for (const tr of p.tracks) {
        const c = tr.clips.find((x) => x.id === clipId);
        if (c?.draw) { c.draw = { ...c.draw, strokes: [...c.draw.strokes, stroke] }; return; }
      }
    });
    drawRenderer.forget(clipId);
  },

  undoStroke: (clipId) => {
    get().commit((p) => {
      for (const tr of p.tracks) {
        const c = tr.clips.find((x) => x.id === clipId);
        if (c?.draw) { c.draw = { ...c.draw, strokes: c.draw.strokes.slice(0, -1) }; return; }
      }
    });
    drawRenderer.forget(clipId);
  },

  clearDraw: (clipId) => {
    get().commit((p) => {
      for (const tr of p.tracks) {
        const c = tr.clips.find((x) => x.id === clipId);
        if (c?.draw) { c.draw = { ...c.draw, strokes: [] }; return; }
      }
    });
    drawRenderer.forget(clipId);
  },

  moveLayer: (clipId, dir) => {
    const { project } = get();
    const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
    if (!clip) return false;
    const target = neighbourTrack(project, clip, dir);
    if (!target) return false;
    get().commit((p) => {
      for (const tr of p.tracks) {
        const i = tr.clips.findIndex((c) => c.id === clipId);
        if (i >= 0) {
          const [moved] = tr.clips.splice(i, 1);
          moved.trackId = target.id;
          const dest = p.tracks.find((t) => t.id === target.id);
          // Land clear of anything already occupying that lane at this time.
          moved.start = resolveStart(dest?.clips ?? [], moved.start, moved.duration, moved.start, moved.duration);
          dest?.clips.push(moved);
          return;
        }
      }
    });
    return true;
  },

  rippleDeleteRange: (trackId, from, to) => {
    const dur = to - from;
    if (dur <= 0.01) return;
    get().commit((p) => {
      const track = p.tracks.find((t) => t.id === trackId);
      if (!track) return;
      const keep: Clip[] = [];
      for (const c of track.clips) {
        const end = c.start + c.duration;
        if (end <= from + 0.01 || c.start >= to - 0.01) {
          if (c.start >= to - 0.01) c.start -= dur;
          keep.push(c);
          continue;
        }
        // clip overlaps the removed range
        if (c.start < from - 0.01 && end > to + 0.01) {
          // split into two, drop middle
          const right = clone(c);
          right.id = uid('clip');
          right.start = from;
          right.duration = end - to;
          right.in = c.reversed ? c.in - (to - c.start) * c.speed : c.in + (to - c.start) * c.speed;
          c.duration = from - c.start;
          keep.push(c, right);
        } else if (c.start < from - 0.01) {
          c.duration = from - c.start;
          keep.push(c);
        } else if (end > to + 0.01) {
          const shift = to - c.start;
          c.start = from;
          c.duration = end - to;
          c.in = c.reversed ? c.in - shift * c.speed : c.in + shift * c.speed;
          keep.push(c);
        }
        // fully inside -> dropped
      }
      track.clips = keep.sort((a, b) => a.start - b.start);
    });
  },

  select: (ids, additive = false) => {
    const cur = get().selection;
    set({ selection: additive ? Array.from(new Set([...cur, ...ids])) : ids });
  },
  setTime: (t) => set({ time: Math.max(0, t) }),
  setPlaying: (p) => set({ playing: p, shuttle: p ? (get().shuttle || 1) : 0 }),
  setShuttle: (n) => set({ shuttle: n, playing: n !== 0 }),
  setZoom: (z) => set({ zoom: clamp(z, 6, 600) }),
  setScrollX: (x) => set({ scrollX: Math.max(0, x) }),

  setUI: (patch) => {
    if (patch.screen) {
      try { localStorage.setItem('lemonit-screen', patch.screen); } catch { /* private mode */ }
    }
    if (patch.skillLevel) {
      try { localStorage.setItem('lemonit-skill', patch.skillLevel); } catch { /* private mode */ }
    }
    if (patch.loopPlayback !== undefined) {
      try { localStorage.setItem('lemonit-loop', patch.loopPlayback ? '1' : '0'); } catch { /* private mode */ }
    }
    if (patch.autoKey !== undefined) {
      try { localStorage.setItem('lemonit-autokey', patch.autoKey ? '1' : '0'); } catch { /* private mode */ }
    }
    set({ ui: { ...get().ui, ...patch } });
  },
  setMode: (m) => {
    localStorage.setItem('lemonit-mode', m);
    set({ ui: { ...get().ui, mode: m, sheet: null } });
  },
  setTab: (t) => {
    const { ui } = get();
    if (window.innerWidth < 860) {
      set({ ui: { ...ui, tab: t, sheet: ui.sheet === t ? null : t } });
    } else {
      set({ ui: { ...ui, tab: t, sheet: null } });
    }
  },
  toggleTheme: () => {
    const theme = get().ui.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('lemonit-theme', theme);
    set({ ui: { ...get().ui, theme } });
  },

  toast: (text, kind = 'info', progress, durationMs) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts.slice(-3), { id, text, kind, progress }] });
    if (kind !== 'progress') setTimeout(() => get().dismissToast(id), durationMs ?? 4200);
    return id;
  },
  updateToast: (id, patch) => set({ toasts: get().toasts.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  askConfirm: (req) => set({ confirm: req }),
  closeConfirm: () => set({ confirm: null }),
  setBusy: (b) => set({ busy: b }),
  setSafety: (patch) => set({ safety: { ...get().safety, ...patch } }),
  setCrash: (c) => set({ crash: c }),
  setExportSettings: (patch) => set({ exportSettings: { ...get().exportSettings, ...patch } }),
}));

/** Convenience selectors */
export const useSelectedClips = (): Clip[] => {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  return project.tracks.flatMap((t) => t.clips).filter((c) => selection.includes(c.id));
};

export function getClip(id: string): Clip | null {
  const p = useStore.getState().project;
  return findClip(p, id)?.clip ?? null;
}

export function getTrackOf(id: string): Track | null {
  const p = useStore.getState().project;
  return findClip(p, id)?.track ?? null;
}

export { projectDuration, CLIP_COLORS };
