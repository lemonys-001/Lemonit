/** Projects dialog: open / delete autosaved projects, new, import/export. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { listProjects, loadProject, deleteProject, saveProject, type SavedProject } from '../db';
import { exportProjectFile, importProjectFile } from '../engine/projectIO';
import { detectInterchange } from '../lib/interchange';
import { importTimelineFile } from '../lib/interchangeActions';
import { PROJECT_ACCEPT } from '../lib/formats';
import { downloadBlob, formatBytes, errorMessage } from '../lib/utils';
import { Modal } from './ui';
import { IconFolder, IconPlus, IconUpload, IconDownload, IconTrash } from './Icons';

export function Projects() {
  const setUI = useStore((s) => s.setUI);
  const project = useStore((s) => s.project);
  const [list, setList] = useState<SavedProject[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = async () => setList(await listProjects());
  useEffect(() => { void refresh(); }, []);

  const open = async (id: string) => {
    const rec = await loadProject(id);
    if (rec) {
      useStore.getState().loadProjectData(rec.project, rec.assets);
      setUI({ showProjects: false });
      useStore.getState().toast(`Opened "${rec.project.name}"`, 'success');
    }
  };

  const clipCount = (p: SavedProject['project']) => p.tracks.reduce((n, t) => n + t.clips.length, 0);
  const currentClips = clipCount(project);

  /** Deleting a saved project also drops its media blobs — say so first. */
  const askDelete = (p: SavedProject) => {
    const n = clipCount(p.project);
    useStore.getState().askConfirm({
      title: 'Delete project?',
      body: `"${p.project.name}" (${n} clip${n === 1 ? '' : 's'}, ${p.assets.length} media file${p.assets.length === 1 ? '' : 's'}) will be removed from this device, along with any media no other project uses. This cannot be undone — export a .lemonit file first if you want a backup.`,
      confirmLabel: 'Delete project',
      danger: true,
      onConfirm: () => {
        void (async () => {
          await deleteProject(p.id);
          await refresh();
          // The open project just vanished from the library; start a clean one
          // so autosave does not immediately write it back.
          if (p.id === useStore.getState().project.id) useStore.getState().newProject();
          useStore.getState().toast(`Deleted "${p.project.name}"`, 'success');
        })();
      },
    });
  };

  /** New project used to wipe the editor with no warning. */
  const newProject = () => {
    const start = () => {
      useStore.getState().newProject();
      setUI({ showProjects: false });
    };
    if (currentClips === 0) { start(); return; }
    useStore.getState().askConfirm({
      title: 'Start a new project?',
      body: `The editor will be cleared. "${project.name}" stays in your project library (${currentClips} clip${currentClips === 1 ? '' : 's'}) and autosaves before you switch, so you can reopen it from Projects.`,
      confirmLabel: 'New project',
      onConfirm: () => {
        // Flush the current project to IndexedDB before replacing it, so it is
        // guaranteed to be in the library even if autosave had not fired yet.
        void (async () => {
          const { project: cur, assets } = useStore.getState();
          try { await saveProject(cur, assets); } catch { /* surfaced by autosave */ }
          start();
        })();
      },
    });
  };

  return (
    <Modal title="Projects" onClose={() => setUI({ showProjects: false })} wide
      footer={
        <>
          <button className="btn" onClick={() => fileRef.current?.click()}><IconUpload style={{ width: 14, height: 14 }} /> Import .lemonit</button>
          <button className="btn" onClick={async () => { const b = await exportProjectFile(true); downloadBlob(b, `${project.name}.lemonit`); }}>
            <IconDownload style={{ width: 14, height: 14 }} /> Export current
          </button>
          <button className="btn primary" onClick={newProject}><IconPlus style={{ width: 14, height: 14 }} /> New project</button>
        </>
      }>
      <input ref={fileRef} type="file" accept={`${PROJECT_ACCEPT},application/zip,application/json,application/xml`} hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        if (f) {
          try {
            const kind = detectInterchange(f.name, await f.text());
            if (kind && kind !== 'lemonit') await importTimelineFile(f);
            else await importProjectFile(f);
            setUI({ showProjects: false });
          } catch (err) { useStore.getState().toast(errorMessage(err), 'error', 9000); }
        }
        e.target.value = '';
      }} />
      <p className="small faint" style={{ marginTop: 0 }}>Projects autosave to this device (IndexedDB). Export a .lemonit file to back up or move a project — it includes the media.</p>
      {list.length === 0 ? (
        <div className="empty-hint"><IconFolder /><div>No saved projects yet.</div></div>
      ) : (
        list.map((p) => (
          <div key={p.id} className="model-row">
            <div className="m-info">
              <div className="m-name">{p.project.name} {p.id === project.id && <span className="badge-pill">current</span>}</div>
              <div className="m-desc">
                {clipCount(p.project)} clip{clipCount(p.project) === 1 ? '' : 's'} ·{' '}
                {p.assets.length} media file{p.assets.length === 1 ? '' : 's'} · saved {new Date(p.savedAt).toLocaleString()}
              </div>
            </div>
            <div className="m-actions">
              <button className="btn sm" onClick={() => void open(p.id)} aria-label={`Open ${p.project.name}`}>Open</button>
              <button className="icon-btn" onClick={() => askDelete(p)} title="Delete" aria-label={`Delete ${p.project.name}`}><IconTrash /></button>
            </div>
          </div>
        ))
      )}
    </Modal>
  );
}
