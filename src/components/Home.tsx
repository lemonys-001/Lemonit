/**
 * Home screen: the first thing the app shows. Start a project at a chosen
 * shape, reopen recent work, jump into the photo editor, or import a saved
 * .lemonit file. Previously the app dropped straight into an empty timeline,
 * which gave a new user nothing to act on.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { listProjects, loadProject, deleteProject, type SavedProject } from '../db';
import { importProjectFile } from '../engine/projectIO';
import { detectInterchange } from '../lib/interchange';
import { importTimelineFile } from '../lib/interchangeActions';
import { IMPORT_ACCEPT, PROJECT_ACCEPT } from '../lib/formats';
import { importFiles } from '../engine/media';
import { t as tr } from '../lib/i18n';
import { useLocale } from '../hooks/useLocale';
import { SAMPLES, buildSample } from '../lib/samples';
import { addAssetToTimeline } from '../lib/actions';
import { formatBytes, errorMessage } from '../lib/utils';
import { projectDuration } from '../lib/utils';
import {
  IconLemon, IconPlus, IconUpload, IconPhoto, IconBook, IconTrash, IconFilm, IconFolder,
} from './Icons';

interface Shape { id: string; label: string; hint: string; w: number; h: number }

const SHAPES: Shape[] = [
  { id: '16:9', label: 'Landscape', hint: '16:9 · YouTube', w: 1920, h: 1080 },
  { id: '9:16', label: 'Vertical', hint: '9:16 · Reels / Shorts', w: 1080, h: 1920 },
  { id: '1:1', label: 'Square', hint: '1:1 · Feed', w: 1080, h: 1080 },
  { id: '4:5', label: 'Portrait', hint: '4:5 · Instagram', w: 1080, h: 1350 },
];

function ago(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d}d ago`;
}

function duration(p: SavedProject['project']): string {
  const d = projectDuration(p.tracks);
  const m = Math.floor(d / 60), s = Math.floor(d % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function Home() {
  useLocale(); // re-render when the language changes
  const setUI = useStore((s) => s.setUI);
  const [list, setList] = useState<SavedProject[]>([]);
  const [loading, setLoading] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const mediaRef = useRef<HTMLInputElement>(null);
  const pendingShape = useRef<Shape>(SHAPES[0]);

  const refresh = async () => {
    try { setList(await listProjects()); }
    catch { /* a private-mode device may refuse IndexedDB; Home still works */ }
    finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, []);

  const enter = () => setUI({ screen: 'editor', showOnboarding: false });

  const openSample = (id: string) => {
    const sample = buildSample(id);
    if (!sample) return;
    const st = useStore.getState();
    st.loadProjectData(sample.project, sample.assets);
    // Open on a frame where the first title is fully faded in, so the preview
    // shows real content instead of the black t=0 of a fade-in.
    st.setTime(0.6);
    enter();
    st.toast(`Opened sample "${sample.project.name}" — it's yours to edit and export`, 'success', 6000);
  };

  const start = (shape: Shape) => {
    const st = useStore.getState();
    st.newProject();
    st.setSettings({ width: shape.w, height: shape.h });
    st.toast(`New ${shape.label.toLowerCase()} project · ${shape.w}×${shape.h}`, 'success');
    enter();
  };

  /** Import straight from Home: create the project, then fill it. */
  const startWithMedia = (shape: Shape) => {
    pendingShape.current = shape;
    mediaRef.current?.click();
  };

  const onMediaPicked = async (files: FileList | null) => {
    if (!files?.length) return;
    const shape = pendingShape.current;
    const st = useStore.getState();
    st.newProject();
    st.setSettings({ width: shape.w, height: shape.h });
    enter();
    try {
      const { added, errors } = await importFiles(Array.from(files));
      for (const a of added) addAssetToTimeline(a);
      if (added.length) st.toast(`Imported ${added.length} file${added.length === 1 ? '' : 's'}`, 'success');
      for (const e of errors) st.toast(e, 'error');
    } catch (err) {
      st.toast(errorMessage(err), 'error');
    }
  };

  const open = async (id: string) => {
    try {
      const rec = await loadProject(id);
      if (!rec) { useStore.getState().toast('That project could not be read', 'error'); return; }
      useStore.getState().loadProjectData(rec.project, rec.assets);
      enter();
      useStore.getState().toast(`Opened "${rec.project.name}"`, 'success');
    } catch (err) {
      useStore.getState().toast(errorMessage(err), 'error');
    }
  };

  /**
   * Accepts our own .lemonit projects and other editors' timelines (FCPXML,
   * FCP 7 XML, EDL, CapCut and VN drafts). Foreign timelines are matched against
   * the media bin by file name, and anything missing is reported.
   */
  const onProjectFile = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    try {
      const kind = detectInterchange(f.name, await f.text());
      if (kind && kind !== 'lemonit') {
        const report = await importTimelineFile(f);
        enter();
        if (report.unmatched.length) {
          useStore.getState().toast(
            `Imported ${report.clips} clips. Missing media: ${report.unmatched.slice(0, 3).join(', ')}${report.unmatched.length > 3 ? '…' : ''}. Import those files to relink.`,
            'info', 12000,
          );
        }
        return;
      }
      await importProjectFile(f);
      enter();
      useStore.getState().toast(`Imported "${f.name}"`, 'success');
    } catch (err) {
      useStore.getState().toast(errorMessage(err), 'error', 9000);
    }
  };

  const askDelete = (p: SavedProject) => {
    const n = p.project.tracks.reduce((a, t) => a + t.clips.length, 0);
    useStore.getState().askConfirm({
      title: 'Delete project?',
      body: `"${p.project.name}" (${n} clip${n === 1 ? '' : 's'}, ${p.assets.length} media file${p.assets.length === 1 ? '' : 's'}) will be removed from this device, along with any media no other project uses. This cannot be undone.`,
      confirmLabel: 'Delete project',
      danger: true,
      onConfirm: () => {
        void (async () => {
          await deleteProject(p.id);
          await refresh();
          useStore.getState().toast('Project deleted', 'success');
        })();
      },
    });
  };

  const thumbFor = (p: SavedProject): string | null => p.assets.find((a) => a.thumb)?.thumb ?? null;

  return (
    <div className="home">
      <header className="home-head">
        <div className="home-brand"><IconLemon /><span>Lemonit</span></div>
        <div className="home-actions">
          <button className="btn ghost sm" onClick={() => setUI({ mode: 'photo', screen: 'editor' })}>
            <IconPhoto /> Photo editor
          </button>
          <a className="btn ghost sm" href="docs/" target="_blank" rel="noreferrer"><IconBook /> Docs</a>
        </div>
      </header>

      <div className="home-body">
        <section className="home-hero">
          <h1>Make something worth watching.</h1>
          <p className="home-sub">
            A full video editor that runs entirely on your device. Nothing is uploaded —
            your footage never leaves this browser.
          </p>
        </section>

        <section className="home-section">
          <div className="home-section-head">
            <h2>Start a project</h2>
            <button className="btn ghost sm" onClick={() => fileRef.current?.click()}>
              <IconUpload /> Open .lemonit file
            </button>
          </div>
          <div className="shape-grid">
            {SHAPES.map((s) => (
              <div key={s.id} className="shape-card">
                <button className="shape-new" onClick={() => start(s)} aria-label={`New ${s.label} project, ${s.hint}`}>
                  <span className="shape-frame" style={{ aspectRatio: `${s.w} / ${s.h}` }} />
                  <span className="shape-label">{s.label}</span>
                  <span className="shape-hint">{s.hint}</span>
                </button>
                <button className="shape-import" onClick={() => startWithMedia(s)}
                  aria-label={`New ${s.label} project and import media`}>
                  <IconPlus /> {tr('home.importMedia')}
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="home-section">
          <div className="home-section-head"><h2>{tr('home.samples')}</h2></div>
          <div className="sample-grid">
            {SAMPLES.map((smp) => (
              <button key={smp.id} className="sample-card" onClick={() => openSample(smp.id)}>
                <span className="sample-shape">{smp.shape}</span>
                <span className="sample-name">{smp.name}</span>
                <span className="small faint">{smp.description}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="home-section">
          <div className="home-section-head">
            <h2>Recent projects</h2>
            {list.length > 0 && <span className="small faint">{list.length} on this device</span>}
          </div>
          {loading ? (
            <div className="home-empty small faint">Looking for saved work…</div>
          ) : list.length === 0 ? (
            <div className="home-empty">
              <IconFolder />
              <div>Nothing saved yet</div>
              <div className="small faint">Projects save automatically as you edit, and show up here.</div>
            </div>
          ) : (
            <div className="recent-grid">
              {list.map((p) => {
                const thumb = thumbFor(p);
                const clips = p.project.tracks.reduce((a, t) => a + t.clips.length, 0);
                return (
                  <div key={p.id} className="recent-card">
                    <button className="recent-open" onClick={() => void open(p.id)}
                      aria-label={`Open ${p.project.name}`}>
                      <span className="recent-thumb" style={{ aspectRatio: `${p.project.settings.width} / ${p.project.settings.height}` }}>
                        {thumb ? <img src={thumb} alt="" /> : <IconFilm />}
                      </span>
                      <span className="recent-meta">
                        <span className="recent-name">{p.project.name}</span>
                        <span className="small faint">
                          {duration(p.project)} · {clips} clip{clips === 1 ? '' : 's'} · {ago(p.savedAt)}
                        </span>
                        <span className="small faint">
                          {p.project.settings.width}×{p.project.settings.height}
                          {p.assets.length > 0 && ` · ${formatBytes(p.assets.reduce((a, x) => a + x.size, 0))}`}
                        </span>
                      </span>
                    </button>
                    <button className="icon-btn recent-del" onClick={() => askDelete(p)}
                      aria-label={`Delete ${p.project.name}`} title="Delete project"><IconTrash /></button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="home-section">
          <div className="home-section-head"><h2>{tr('home.recent')}</h2></div>
          <div className="home-quick">
            <button className="btn" onClick={enter}><IconFilm /> Open the editor</button>
            <button className="btn" onClick={() => setUI({ mode: 'photo', screen: 'editor' })}><IconPhoto /> Edit a photo</button>
            <button className="btn" onClick={() => { enter(); setUI({ showShortcuts: true }); }}><IconBook /> Keyboard shortcuts</button>
          </div>
        </section>
      </div>

      <input ref={fileRef} type="file" accept={`${PROJECT_ACCEPT},application/json,application/xml,text/xml`} hidden
        onChange={(e) => { void onProjectFile(e.target.files); e.target.value = ''; }} />
      <input ref={mediaRef} type="file" accept={IMPORT_ACCEPT} multiple hidden
        onChange={(e) => { void onMediaPicked(e.target.files); e.target.value = ''; }} />
    </div>
  );
}
