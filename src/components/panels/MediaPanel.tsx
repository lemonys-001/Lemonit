/** Edit tab: media library, import, project aspect presets. */
import { useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { importFiles, createProxy, revokeAsset } from '../../engine/media';
import { deleteMedia } from '../../db';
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

  /**
   * Removing an asset also drops every clip that uses it, so confirm first and
   * name the cost. deleteMedia() then purges the stored blob + waveform peaks,
   * which removeAsset() alone left orphaned in IndexedDB forever.
   */
  const askRemove = (a: (typeof list)[number]) => {
    const used = project.tracks.reduce((n, t) => n + t.clips.filter((c) => c.assetId === a.id).length, 0);
    const proxies = Object.values(assets).filter((x) => x.proxyOf === a.id);
    useStore.getState().askConfirm({
      title: 'Remove media?',
      body: `"${a.name}" will be deleted from this device${used ? ` and ${used} clip${used === 1 ? '' : 's'} on the timeline will be removed with it` : ''}. This cannot be undone.`,
      confirmLabel: 'Remove',
      danger: true,
      onConfirm: () => {
        void (async () => {
          for (const px of proxies) {
            removeAsset(px.id);
            revokeAsset(px.id);
            await deleteMedia(px.id).catch(() => undefined);
          }
          removeAsset(a.id);
          revokeAsset(a.id);
          await deleteMedia(a.id).catch(() => undefined);
          setMenuFor(null);
          useStore.getState().toast(`Removed "${a.name}"`, 'success');
        })();
      },
    });
  };

  return (
    <div>
      <div
        className={`import-zone ${dragover ? 'dragover' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Import media files"
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); }
        }}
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
              <button key={id} className={active ? 'active' : ''} onClick={() => setSettings({ width: p.w, height: p.h })} title={p.label} aria-label={p.label} aria-pressed={active}>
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
                role="button"
                tabIndex={0}
                aria-label={`Add ${a.name} to the timeline`}
                onDragStart={(e) => e.dataTransfer.setData('application/x-lemonit-asset', a.id)}
                onClick={() => addAssetToTimeline(a)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addAssetToTimeline(a); }
                }}
                title={`${a.name} — click or drag to add`}
              >
                {a.thumb ? <img src={a.thumb} alt={a.name} /> : (
                  <div className="mc-placeholder">{a.kind === 'audio' ? <IconMusic /> : <IconFilm />}</div>
                )}
                {a.duration > 0 && <span className="mc-dur">{formatDuration(a.duration)}</span>}
                <div className="mc-add"><IconPlus /></div>
                <div className="mc-menu" onClick={(e) => e.stopPropagation()}>
                  <button className="icon-btn" aria-label={`Options for ${a.name}`} aria-haspopup="menu"
                    aria-expanded={menuFor === a.id}
                    onClick={() => setMenuFor(menuFor === a.id ? null : a.id)}>
                    <IconGrid style={{ width: 15, height: 15 }} />
                  </button>
                </div>
                {menuFor === a.id && (
                  <div className="ctx-menu" role="menu" aria-label={`${a.name} options`} style={{ position: 'absolute', top: 40, left: 3, zIndex: 50 }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setMenuFor(null); } }}>
                    <button className="ctx-item" role="menuitem" onClick={() => { addAssetToTimeline(a); setMenuFor(null); }}><IconPlus /> Add to timeline</button>
                    {a.kind === 'video' && a.size > 80 * 1024 * 1024 && (
                      <button className="ctx-item" role="menuitem" onClick={() => { void createProxy(a); setMenuFor(null); }}><IconFilm /> Create proxy</button>
                    )}
                    <div className="ctx-sep" />
                    <div className="ctx-item faint small" style={{ cursor: 'default' }}>{formatBytes(a.size)} · {a.width}×{a.height}</div>
                    <button className="ctx-item danger" role="menuitem" onClick={() => askRemove(a)}><IconTrash /> Remove</button>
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
