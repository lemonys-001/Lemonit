/**
 * Layers panel: every clip in paint order, frontmost first, so the thing drawn
 * on top is the thing at the top of the list. Selecting here selects on the
 * timeline and on the canvas — one selection, three views.
 */
import { LAYOUTS } from '../../lib/layouts';
import { applyLayout, clearLayout } from '../../lib/layoutActions';
import { useStore } from '../../state/store';
import { allLayerRows, layerLabel, layerKind } from '../../lib/layers';
import { formatTime } from '../../lib/utils';
import { MARKER_COLORS } from '../../lib/markers';
import { addMarkerAtPlayhead } from '../../lib/actions';
import { EmptyHint } from '../ui';
import {
  IconLayers, IconEye, IconEyeOff, IconLock, IconUnlock, IconArrowUp, IconArrowDown,
  IconTrash, IconText, IconBrush, IconFilm, IconMusic,
} from '../Icons';

export function LayersPanel() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const time = useStore((s) => s.time);
  const select = useStore((s) => s.select);
  const setTime = useStore((s) => s.setTime);
  const setUI = useStore((s) => s.setUI);
  const moveLayer = useStore((s) => s.moveLayer);
  const removeClips = useStore((s) => s.removeClips);
  const commit = useStore((s) => s.commit);
  const toast = useStore((s) => s.toast);

  const rows = allLayerRows(project);

  const reorder = (clipId: string, dir: 1 | -1) => {
    if (!moveLayer(clipId, dir)) {
      toast(dir === 1 ? 'Already the frontmost layer of its kind' : 'Already the backmost layer of its kind', 'info');
    }
  };

  const toggleTrack = (trackId: string, key: 'hidden' | 'locked') => {
    commit((p) => {
      const t = p.tracks.find((x) => x.id === trackId);
      if (t) t[key] = !t[key];
    });
  };

  if (!rows.length) {
    return (
      <div className="panel-section">
        <EmptyHint icon={<IconLayers />}>
          No layers yet. Import media, add text, or draw on the frame and each one
          appears here in stacking order.
        </EmptyHint>
      </div>
    );
  }

  return (
    <>
      <div className="panel-section">
        <div className="panel-label">Layers · front to back</div>
        <div className="layer-list" role="list">
          {rows.map(({ clip, track }) => {
            const selected = selection.includes(clip.id);
            const active = time >= clip.start && time < clip.start + clip.duration;
            const kind = layerKind(clip, track);
            const KindIcon = clip.draw ? IconBrush : clip.text ? IconText : track.kind === 'audio' ? IconMusic : IconFilm;
            return (
              <div key={clip.id} role="listitem"
                className={`layer-row${selected ? ' selected' : ''}${active ? ' active' : ''}${track.hidden ? ' hidden' : ''}`}>
                <button className="layer-pick"
                  onClick={(e) => { select([clip.id], e.shiftKey); setTime(clip.start + Math.min(0.05, clip.duration / 2)); }}
                  aria-pressed={selected}
                  aria-label={`${layerLabel(clip)}, ${kind}, starts ${formatTime(clip.start)}`}>
                  <span className="layer-icon" style={{ color: clip.colorTag }}><KindIcon /></span>
                  <span className="layer-text">
                    <span className="layer-name">{layerLabel(clip)}</span>
                    <span className="layer-sub small faint">
                      {kind} · {track.name} · {formatTime(clip.start)}
                      {active && <span className="layer-live"> · on screen</span>}
                    </span>
                  </span>
                </button>
                <div className="layer-tools">
                  {track.kind !== 'audio' && (
                    <>
                      <button className="icon-btn sm" onClick={() => reorder(clip.id, 1)}
                        title="Bring forward" aria-label={`Bring ${layerLabel(clip)} forward`}><IconArrowUp /></button>
                      <button className="icon-btn sm" onClick={() => reorder(clip.id, -1)}
                        title="Send back" aria-label={`Send ${layerLabel(clip)} back`}><IconArrowDown /></button>
                    </>
                  )}
                  <button className="icon-btn sm" onClick={() => toggleTrack(track.id, 'hidden')}
                    title={track.hidden ? 'Show track' : 'Hide track'}
                    aria-label={`${track.hidden ? 'Show' : 'Hide'} ${track.name}`} aria-pressed={track.hidden}>
                    {track.hidden ? <IconEyeOff /> : <IconEye />}
                  </button>
                  <button className="icon-btn sm" onClick={() => toggleTrack(track.id, 'locked')}
                    title={track.locked ? 'Unlock track' : 'Lock track'}
                    aria-label={`${track.locked ? 'Unlock' : 'Lock'} ${track.name}`} aria-pressed={track.locked}>
                    {track.locked ? <IconLock /> : <IconUnlock />}
                  </button>
                  <button className="icon-btn sm danger" onClick={() => removeClips([clip.id])}
                    title="Delete layer" aria-label={`Delete ${layerLabel(clip)}`}><IconTrash /></button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel-section">
        <div className="panel-label">Add a layer</div>
        <div className="layer-add">
          <button className="btn sm" onClick={() => { setUI({ tab: 'text' }); }}>
            <IconText /> Text
          </button>
          <button className="btn sm" onClick={() => { setUI({ tab: 'draw', stageTool: 'draw' }); }}>
            <IconBrush /> Drawing
          </button>
        </div>
        <p className="small faint layer-note">
          Tip: click a layer on the preview to select it. Hold Shift to add to the selection.
        </p>
      </div>

      {/* Markers: named, coloured cues with a real list. Before this they were
          anonymous ticks you could only add and jump between. */}
      <div className="panel-section">
        <div className="panel-head-row">
          <div className="panel-label">Markers</div>
          <button className="btn sm ghost" onClick={addMarkerAtPlayhead} title="Add or remove a marker at the playhead (Shift+M)">
            + At playhead
          </button>
        </div>
        {project.markers.length === 0 ? (
          <p className="small faint">No markers yet. Press Shift+M or “+ At playhead” to drop one, then name it here.</p>
        ) : (
          <div className="marker-list">
            {project.markers.map((m) => (
              <div key={m.t} className="marker-row">
                <button className="marker-time mono small" onClick={() => setTime(m.t)}
                  title={`Jump to ${formatTime(m.t)}`} aria-label={`Jump to marker ${formatTime(m.t)}`}>
                  {formatTime(m.t)}
                </button>
                <input className="input marker-name" value={m.name ?? ''} placeholder="Name (optional)"
                  aria-label={`Marker name at ${formatTime(m.t)}`}
                  onChange={(e) => useStore.getState().updateMarker(m.t, { name: e.target.value })} />
                <div className="marker-colors" role="group" aria-label="Marker colour">
                  {MARKER_COLORS.map((c) => (
                    <button key={c} className={`marker-dot${(m.color ?? MARKER_COLORS[0]) === c ? ' active' : ''}`}
                      style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={(m.color ?? MARKER_COLORS[0]) === c}
                      onClick={() => useStore.getState().updateMarker(m.t, { color: c })} />
                  ))}
                </div>
                <button className="icon-btn" onClick={() => useStore.getState().removeMarker(m.t)}
                  title="Remove marker" aria-label={`Remove marker at ${formatTime(m.t)}`}>
                  <IconTrash />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel-section">
        <div className="panel-label">Split screen &amp; PiP</div>
        <p className="small faint">
          Select the clips in order, then pick a layout. Each clip is cropped and placed
          to fill its cell — still fully editable afterwards.
        </p>
        <div className="layout-grid">
          {LAYOUTS.map((l) => (
            <button key={l.id} className="btn sm layout-item" title={l.hint}
              onClick={() => applyLayout(l.id)}>
              <span className="layout-thumb" aria-hidden="true">
                {l.cells.map((c, i) => (
                  <span key={i} style={{
                    left: `${c.x * 100}%`, top: `${c.y * 100}%`,
                    width: `${c.w * 100}%`, height: `${c.h * 100}%`,
                  }} />
                ))}
              </span>
              <span className="layout-name">{l.name}</span>
            </button>
          ))}
        </div>
        <button className="btn sm ghost block" style={{ marginTop: 8 }} onClick={clearLayout}>
          Reset position &amp; crop
        </button>
      </div>
    </>
  );
}
