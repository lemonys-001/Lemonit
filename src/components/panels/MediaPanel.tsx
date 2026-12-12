/** Edit tab: media library, import, project aspect presets. */
import { useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { importFiles, createProxy, revokeAsset } from '../../engine/media';
import { deleteMedia } from '../../db';
import { addAssetToTimeline } from '../../lib/actions';
import { ASPECT_PRESETS } from '../../lib/defaults';
import { formatBytes, formatDuration } from '../../lib/utils';
import { IconUpload, IconFilm, IconMusic, IconPlus, IconTrash, IconGrid, IconFolder, IconVideo } from '../Icons';
import { EmptyHint } from '../ui';
import { RecordPanel } from '../RecordPanel';
import { canRecord } from '../../lib/screenRecord';
import { IMPORT_ACCEPT, PROJECT_ACCEPT, SUBTITLE_ACCEPT, FONT_ACCEPT, classifyFile } from '../../lib/formats';
import { importTimelineFile } from '../../lib/interchangeActions';
import { importSubtitleFile } from '../../lib/subtitleActions';
import { importFont } from '../../lib/fonts';
import { checkAsset, fixAsset } from '../../lib/mediaFix';
import { listBins, assetsInBin, normalizeBinName, renameBinPatches, type BinFilter } from '../../lib/bins';
import { DEFAULT_NORMALIZE } from '../../lib/normalize';
import { LOG_FLAVOURS, type LogFlavour } from '../../lib/mediaInfo';
import { errorMessage } from '../../lib/utils';

export function MediaPanel() {
  const assets = useStore((s) => s.assets);
  const project = useStore((s) => s.project);
  const setSettings = useStore((s) => s.setSettings);
  const removeAsset = useStore((s) => s.removeAsset);
  const setUI = useStore((s) => s.setUI);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragover, setDragover] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [showRecord, setShowRecord] = useState(false);
  const updateAsset = useStore((s) => s.updateAsset);
  const toast = useStore((s) => s.toast);

  // Library bins: derived from asset labels, plus empty bins created this
  // session (a bin persists once any asset carries its label).
  const [activeBin, setActiveBin] = useState<BinFilter>('all');
  const [extraBins, setExtraBins] = useState<string[]>([]);
  const [newBinOpen, setNewBinOpen] = useState(false);
  const [newBinName, setNewBinName] = useState('');
  const [newBinFor, setNewBinFor] = useState<string | null>(null);
  const [renamingBin, setRenamingBin] = useState(false);
  const bins = [...new Set([...listBins(assets), ...extraBins])].sort((a, b) => a.localeCompare(b));

  const createBin = (raw: string, moveAssetId?: string | null) => {
    const name = normalizeBinName(raw);
    if (!name) { toast('Bin name cannot be empty', 'error'); return; }
    setExtraBins((b) => [...new Set([...b, name])]);
    if (moveAssetId) updateAsset(moveAssetId, { bin: name });
    setActiveBin(name);
    setNewBinOpen(false); setNewBinName(''); setNewBinFor(null);
  };
  const renameBin = (from: string, raw: string) => {
    const name = normalizeBinName(raw);
    if (!name) { toast('Bin name cannot be empty', 'error'); return; }
    for (const p of renameBinPatches(assets, from, name)) updateAsset(p.id, { bin: p.bin });
    setExtraBins((b) => [...new Set([...b.filter((x) => x !== from), name])]);
    setActiveBin(name); setRenamingBin(false); setNewBinName('');
  };
  const deleteBin = (name: string) => {
    for (const a of Object.values(assets)) if (a.bin === name) updateAsset(a.id, { bin: null });
    setExtraBins((b) => b.filter((x) => x !== name));
    setActiveBin('all');
    toast(`Bin "${name}" removed — its media stays in the library`, 'info');
  };

  const list = assetsInBin(assets, activeBin).sort((a, b) => b.createdAt - a.createdAt);

  const [fixFor, setFixFor] = useState<string | null>(null);
  const [fixLog, setFixLog] = useState<LogFlavour>('none');
  const [checking, setChecking] = useState<string | null>(null);

  /**
   * One picker for everything: media, subtitles, fonts and other editors'
   * timelines are routed by the shared format registry, so a .srt dropped here
   * becomes captions instead of an "unsupported file" error.
   */
  const onFiles = async (files: FileList | File[]) => {
    const media: File[] = [];
    const others: File[] = [];
    for (const f of Array.from(files)) {
      const spec = classifyFile(f.name, f.type);
      if (spec && ['subtitle', 'font', 'project'].includes(spec.group)) others.push(f);
      else media.push(f);
    }
    if (media.length) {
      const { added } = await importFiles(media);
      if (added.length) useStore.getState().toast(`Imported ${added.length} file${added.length > 1 ? 's' : ''}`, 'success');
    }
    for (const f of others) {
      const spec = classifyFile(f.name, f.type)!;
      try {
        if (spec.group === 'subtitle') await importSubtitleFile(f);
        else if (spec.group === 'font') {
          const entry = await importFont(f);
          useStore.getState().toast(`Font "${entry.family}" is ready in the Text tab`, 'success');
        } else await importTimelineFile(f);
      } catch (e) {
        useStore.getState().toast(`${f.name}: ${errorMessage(e)}`, 'error', 9000);
      }
    }
  };

  const runCheck = async (a: (typeof list)[number]) => {
    setChecking(a.id);
    try {
      const result = await checkAsset(a);
      useStore.getState().updateAsset(a.id, {
        probe: {
          vfr: result.info.video ? result.issues.some((i) => /Variable/.test(i)) : false,
          rotation: result.info.rotation,
          color: result.info.video?.colorTransfer ?? 'bt709',
          bitDepth: result.info.video?.bitDepth ?? 8,
          container: result.info.container,
          videoCodec: result.info.video?.codec ?? '',
          audioCodec: result.info.audio?.codec ?? '',
        },
      });
      useStore.getState().toast(
        result.issues.length ? `${a.name}: ${result.issues.join(' · ')}` : `${a.name} looks clean — no correction needed`,
        result.issues.length ? 'info' : 'success', 10000,
      );
      if (result.issues.length) setFixFor(a.id);
    } catch (e) {
      useStore.getState().toast(`Could not analyse ${a.name}: ${errorMessage(e)}`, 'error', 9000);
    } finally {
      setChecking(null);
    }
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
        <div className="small faint">MP4 · MOV · MKV · AVI · WebM · HEVC · ProRes · MP3 · WAV · FLAC · JPG · PNG · WebP · HEIC · RAW · PSD · SVG · GIF · Lottie · LUTs · SRT · fonts · XML/EDL</div>
        <input ref={fileRef} type="file" multiple hidden accept={`${IMPORT_ACCEPT},${SUBTITLE_ACCEPT},${FONT_ACCEPT},${PROJECT_ACCEPT}`} onChange={(e) => { if (e.target.files) void onFiles(e.target.files); e.target.value = ''; }} />
      </div>

      {canRecord() && (
        <button className="btn block record-open" onClick={() => setShowRecord(true)}>
          <IconVideo style={{ width: 15, height: 15 }} /> Record screen or camera
        </button>
      )}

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
        <div className="bin-bar" role="group" aria-label="Library bins">
          <button className={`chip${activeBin === 'all' ? ' active' : ''}`} aria-pressed={activeBin === 'all'} onClick={() => setActiveBin('all')}>All</button>
          <button className={`chip${activeBin === 'unsorted' ? ' active' : ''}`} aria-pressed={activeBin === 'unsorted'} onClick={() => setActiveBin('unsorted')}>Unsorted</button>
          {bins.map((b) => (
            <button key={b} className={`chip${activeBin === b ? ' active' : ''}`} aria-pressed={activeBin === b}
              onClick={() => setActiveBin(b)} title={`Bin: ${b}`}>
              <IconFolder style={{ width: 12, height: 12 }} /> {b}
            </button>
          ))}
          <button className="chip" onClick={() => { setNewBinOpen((v) => !v); setNewBinFor(null); setRenamingBin(false); }} aria-expanded={newBinOpen}>+ Bin</button>
        </div>
        {newBinOpen && (
          <div className="row gap" style={{ marginBottom: 8 }}>
            <input className="input" autoFocus value={newBinName} placeholder={newBinFor ? 'New bin for this clip…' : 'New bin name…'}
              aria-label="New bin name" maxLength={30}
              onChange={(e) => setNewBinName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') createBin(newBinName, newBinFor); if (e.key === 'Escape') { setNewBinOpen(false); setNewBinFor(null); } }} />
            <button className="btn sm primary" onClick={() => createBin(newBinName, newBinFor)}>Create</button>
          </div>
        )}
        {activeBin !== 'all' && activeBin !== 'unsorted' && (
          renamingBin ? (
            <div className="row gap" style={{ marginBottom: 8 }}>
              <input className="input" autoFocus defaultValue={activeBin} aria-label="Rename bin" maxLength={30}
                onChange={(e) => setNewBinName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') renameBin(activeBin, newBinName || activeBin); if (e.key === 'Escape') setRenamingBin(false); }} />
              <button className="btn sm" onClick={() => renameBin(activeBin, newBinName || activeBin)}>Rename</button>
            </div>
          ) : (
            <div className="row gap" style={{ marginBottom: 8 }}>
              <button className="btn sm ghost" onClick={() => { setRenamingBin(true); setNewBinName(activeBin); }}>Rename bin</button>
              <button className="btn sm ghost danger" onClick={() => deleteBin(activeBin)}>Delete bin</button>
            </div>
          )
        )}
        {list.length === 0 ? (
          <EmptyHint icon={<IconGrid />}>
            {activeBin === 'all' ? 'Your imported media appears here. Drag a card onto the timeline.'
              : activeBin === 'unsorted' ? 'Everything is sorted into bins.'
              : 'This bin is empty — use a card’s ⋯ menu → Move to bin.'}
          </EmptyHint>
        ) : (
          <div className="media-grid">
            {list.map((a) => (
              /* A media card holds a real options button, so it cannot claim
                 role="button" (axe: nested-interactive). It is a group that
                 stays clickable, focusable and keyboard-activatable. */
              <div
                key={a.id}
                className="media-card"
                draggable
                role="group"
                tabIndex={0}
                aria-label={`${a.name}. Press Enter to add it to the timeline, or use the options button.`}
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
                    {a.kind === 'video' && (
                      <button className="ctx-item" role="menuitem" disabled={checking === a.id}
                        onClick={() => { setMenuFor(null); void runCheck(a); }}>
                        <IconFilm /> {checking === a.id ? 'Checking…' : 'Check & fix footage'}
                      </button>
                    )}
                    <div className="ctx-sep" />
                    <div className="ctx-item faint small" style={{ cursor: 'default' }}>Move to bin</div>
                    {bins.map((b) => (
                      <button key={b} className="ctx-item" role="menuitem" onClick={() => { updateAsset(a.id, { bin: b }); setMenuFor(null); }}>
                        <IconFolder /> {b}{a.bin === b ? ' ✓' : ''}
                      </button>
                    ))}
                    <button className="ctx-item" role="menuitem" onClick={() => { updateAsset(a.id, { bin: null }); setMenuFor(null); }}>
                      <IconFolder /> Unsorted{!a.bin ? ' ✓' : ''}
                    </button>
                    <button className="ctx-item" role="menuitem" onClick={() => { setNewBinFor(a.id); setNewBinOpen(true); setMenuFor(null); }}>
                      <IconPlus /> New bin…
                    </button>
                    {a.origin?.note && (
                      <div className="ctx-item faint small" style={{ cursor: 'default', whiteSpace: 'normal' }}>{a.origin.note}</div>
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

      {fixFor && assets[fixFor] && (
        <div className="panel-section fix-box" role="group" aria-label="Auto-fix options">
          <div className="panel-label">Auto-fix {assets[fixFor].name}</div>
          <p className="small faint">
            A corrected copy is created and your clips are repointed at it. The original file is kept.
          </p>
          <label className="field">
            <span className="small">Camera log curve (only if the footage is log)</span>
            <select className="input" value={fixLog} onChange={(e) => setFixLog(e.target.value as LogFlavour)}>
              {LOG_FLAVOURS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}{f.camera ? ` · ${f.camera}` : ''}</option>
              ))}
            </select>
          </label>
          <div className="row gap">
            <button className="btn primary" onClick={() => {
              const a = assets[fixFor];
              setFixFor(null);
              void fixAsset(a, { ...DEFAULT_NORMALIZE, log: fixLog }).catch(() => undefined);
            }}>Fix it</button>
            <button className="btn ghost" onClick={() => setFixFor(null)}>Not now</button>
          </div>
        </div>
      )}

      <button className="btn block ghost" onClick={() => setUI({ showProjects: true })}><IconFolder style={{ width: 15, height: 15 }} /> Open / manage projects</button>

      {showRecord && <RecordPanel onClose={() => setShowRecord(false)} />}
    </div>
  );
}
