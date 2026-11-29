/** Edit tab: media library, import, project aspect presets. */
import { useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { importFiles, createProxy } from '../../engine/media';
import { addAssetToTimeline } from '../../lib/actions';
import { ASPECT_PRESETS } from '../../lib/defaults';
import { formatBytes, formatDuration } from '../../lib/utils';
import { IconUpload, IconFilm, IconMusic, IconPlus, IconTrash, IconGrid, IconFolder } from '../Icons';
import { EmptyHint } from '../ui';

export function MediaPanel() {
  const assets = useStore((s) => s.assets);
  const project = useStore((s) => s.project);
  const setSettings = useStore((s) => s.setSettings);
  const removeAsset = useStore((s) => s.removeAsset);
  const setUI = useStore((s) => s.setUI);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragover, setDragover] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const list = Object.values(assets).filter((a) => !a.proxyOf).sort((a, b) => b.createdAt - a.createdAt);

  const onFiles = async (files: FileList | File[]) => {
    const { added } = await importFiles(files);
    if (added.length) useStore.getState().toast(`Imported ${added.length} file${added.length > 1 ? 's' : ''}`, 'success');
  };

  return (
    <div>
      <div
        className={`import-zone ${dragover ? 'dragover' : ''}`}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragover(true); }}
        onDragLeave={() => setDragover(false)}
        onDrop={(e) => { e.preventDefault(); setDragover(false); void onFiles(e.dataTransfer.files); }}
      >
        <IconUpload />
        <div><b>Import media</b></div>
        <div className="small faint">Video · Audio · Images · .cube LUTs</div>
        <input ref={fileRef} type="file" multiple hidden accept="video/*,audio/*,image/*,.cube" onChange={(e) => { if (e.target.files) void onFiles(e.target.files); e.target.value = ''; }} />
      </div>

      <div className="panel-section">
        <div className="panel-label">Project shape</div>
        <div className="seg" style={{ flexWrap: 'wrap' }}>
          {Object.entries(ASPECT_PRESETS).map(([id, p]) => {
            const active = project.settings.width / project.settings.height === p.w / p.h;
            return (
              <button key={id} className={active ? 'active' : ''} onClick={() => setSettings({ width: p.w, height: p.h })} title={p.label}>
                {id}
              </button>
            );
          })}
        </div>
      </div>

      <div className="panel-section">
        <div className="panel-label">Library ({list.length})</div>
        {list.length === 0 ? (
          <EmptyHint icon={<IconGrid />}>Your imported media appears here. Drag a card onto the timeline.</EmptyHint>
        ) : (
          <div className="media-grid">
            {list.map((a) => (
              <div
                key={a.id}
                className="media-card"
                draggable
                onDragStart={(e) => e.dataTransfer.setData('application/x-lemonit-asset', a.id)}
                onClick={() => addAssetToTimeline(a)}
                title={`${a.name} — click or drag to add`}
              >
                {a.thumb ? <img src={a.thumb} alt={a.name} /> : (
                  <div className="mc-placeholder">{a.kind === 'audio' ? <IconMusic /> : <IconFilm />}</div>
                )}
                {a.duration > 0 && <span className="mc-dur">{formatDuration(a.duration)}</span>}
                <div className="mc-add"><IconPlus /></div>
                <div className="mc-menu" onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === a.id ? null : a.id); }}>
                  <button className="icon-btn" style={{ width: 24, height: 24, background: 'rgba(0,0,0,0.5)' }}><IconGrid style={{ width: 13, height: 13 }} /></button>
                </div>
                {menuFor === a.id && (
                  <div className="ctx-menu" style={{ position: 'absolute', top: 30, left: 3, zIndex: 50 }} onClick={(e) => e.stopPropagation()}>
                    <button className="ctx-item" onClick={() => { addAssetToTimeline(a); setMenuFor(null); }}><IconPlus /> Add to timeline</button>
                    {a.kind === 'video' && a.size > 80 * 1024 * 1024 && (
                      <button className="ctx-item" onClick={() => { void createProxy(a); setMenuFor(null); }}><IconFilm /> Create proxy</button>
                    )}
                    <div className="ctx-sep" />
                    <div className="ctx-item faint small" style={{ cursor: 'default' }}>{formatBytes(a.size)} · {a.width}×{a.height}</div>
                    <button className="ctx-item danger" onClick={() => { removeAsset(a.id); setMenuFor(null); }}><IconTrash /> Remove</button>
                  </div>
                )}
                <span className="mc-name">{a.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <button className="btn block ghost" onClick={() => setUI({ showProjects: true })}><IconFolder style={{ width: 15, height: 15 }} /> Open / manage projects</button>
    </div>
  );
}
