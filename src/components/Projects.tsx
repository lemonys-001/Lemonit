/** Projects dialog: open / delete autosaved projects, new, import/export. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { listProjects, loadProject, deleteProject, type SavedProject } from '../db';
import { exportProjectFile, importProjectFile } from '../engine/projectIO';
import { downloadBlob, formatBytes } from '../lib/utils';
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

  const newProject = () => {
    useStore.getState().newProject();
    setUI({ showProjects: false });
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
      <input ref={fileRef} type="file" accept=".lemonit,application/zip" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        if (f) {
          try { await importProjectFile(f); setUI({ showProjects: false }); }
          catch (err) { useStore.getState().toast((err as Error).message, 'error'); }
        }
        e.target.value = '';
      }} />
      <p className="small faint" style={{ marginTop: 0 }}>Projects autosave to this device (IndexedDB). Export a .lemonit file to back up or move a project — it includes the media.</p>
      {list.length === 0 ? (
        <div className="empty-hint"><IconFolder /><div>No saved projects yet.</div></div>
      ) : (
        list.map((p) => (
          <div key={p.id} className="model-row" style={{ cursor: 'pointer' }} onClick={() => void open(p.id)}>
            <div className="m-info">
              <div className="m-name">{p.project.name} {p.id === project.id && <span className="badge-pill">current</span>}</div>
              <div className="m-desc">
                {p.project.tracks.reduce((n, t) => n + t.clips.length, 0)} clips · {p.assets.length} media · saved {new Date(p.savedAt).toLocaleString()}
              </div>
            </div>
            <div className="m-actions" onClick={(e) => e.stopPropagation()}>
              <button className="btn sm" onClick={() => void open(p.id)}>Open</button>
              <button className="icon-btn" onClick={async () => { await deleteProject(p.id); await refresh(); }} title="Delete"><IconTrash /></button>
            </div>
          </div>
        ))
      )}
    </Modal>
  );
}
