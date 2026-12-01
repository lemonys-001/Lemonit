/**
 * Drawing panel: brush settings plus the drawing-clip controls. The actual
 * sketching happens on the preview canvas (StageOverlay), so this panel is only
 * the tool options — the same split every drawing app uses.
 */
import { useStore } from '../../state/store';
import { BRUSH_COLORS, inkBounds } from '../../lib/drawing';
import { Slider, InspRow, Toggle, ColorField, EmptyHint } from '../ui';
import { IconBrush, IconEraser, IconTrash, IconUndo, IconPlay } from '../Icons';

export function DrawPanel() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const brush = useStore((s) => s.ui.brush);
  const tool = useStore((s) => s.ui.stageTool);
  const setUI = useStore((s) => s.setUI);
  const updateClip = useStore((s) => s.updateClip);
  const undoStroke = useStore((s) => s.undoStroke);
  const clearDraw = useStore((s) => s.clearDraw);
  const addDrawClip = useStore((s) => s.addDrawClip);
  const toast = useStore((s) => s.toast);

  const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === selection[0] && c.draw) ?? null;
  const strokes = clip?.draw?.strokes ?? [];
  const bounds = inkBounds(strokes);

  const setBrush = (patch: Partial<typeof brush>) => setUI({ brush: { ...brush, ...patch } });

  const startDrawing = () => {
    const id = clip?.id ?? addDrawClip();
    if (!id) { toast('Could not create a drawing layer', 'error'); return; }
    setUI({ stageTool: 'draw' });
  };

  return (
    <>
      <div className="panel-section">
        <button className={`btn primary block${tool === 'draw' ? ' active' : ''}`} onClick={startDrawing}>
          <IconBrush /> {tool === 'draw' ? 'Drawing — sketch on the preview' : 'Draw on the frame'}
        </button>
        {tool === 'draw' && (
          <button className="btn block sm draw-done" onClick={() => setUI({ stageTool: 'select' })}>
            Done drawing
          </button>
        )}
        <p className="small faint draw-note">
          Ink is stored as vector strokes, so it stays sharp at any export resolution.
        </p>
      </div>

      <div className="panel-section">
        <div className="panel-label">Brush</div>
        <div className="swatch-row">
          {BRUSH_COLORS.map((c) => (
            <button key={c} className={`brush-swatch${brush.color === c && !brush.erase ? ' active' : ''}`}
              style={{ background: c }} onClick={() => setBrush({ color: c, erase: false })}
              aria-label={`Brush colour ${c}`} aria-pressed={brush.color === c && !brush.erase} />
          ))}
        </div>
        <InspRow label="Custom"><ColorField value={brush.color} onChange={(v) => setBrush({ color: v, erase: false })} /></InspRow>
        <InspRow label="Size">
          <Slider value={brush.width} min={0.002} max={0.08} onChange={(v) => setBrush({ width: v })} />
        </InspRow>
        <InspRow label="Opacity">
          <Slider value={brush.opacity} min={0.05} max={1} onChange={(v) => setBrush({ opacity: v })} />
        </InspRow>
        <InspRow label="Eraser">
          <Toggle on={brush.erase} onChange={(v) => setBrush({ erase: v })} label="Eraser" />
        </InspRow>
        <div className="brush-preview" aria-hidden="true">
          <span style={{
            height: Math.max(2, brush.width * 120),
            background: brush.erase ? 'var(--surface-3)' : brush.color,
            opacity: brush.erase ? 1 : brush.opacity,
          }} />
          {brush.erase && <IconEraser />}
        </div>
      </div>

      <div className="panel-section">
        <div className="panel-label">Drawing layer</div>
        {!clip ? (
          <EmptyHint icon={<IconBrush />}>
            No drawing selected. Press “Draw on the frame” to start one at the playhead.
          </EmptyHint>
        ) : (
          <>
            <InspRow label="Strokes"><span className="small">{strokes.length}</span></InspRow>
            <InspRow label="Length">
              <Slider value={clip.duration} min={0.5} max={30} onChange={(v) => updateClip(clip.id, { duration: v })} />
            </InspRow>
            <InspRow label="Draw-on">
              <Slider value={clip.draw!.reveal} min={0} max={Math.max(1, clip.duration)}
                onChange={(v) => updateClip(clip.id, { draw: { ...clip.draw!, reveal: v } })} />
            </InspRow>
            <p className="small faint draw-note">
              {clip.draw!.reveal > 0
                ? `Ink animates on over ${clip.draw!.reveal.toFixed(1)}s.`
                : 'Set draw-on above 0 to animate the strokes appearing.'}
            </p>
            {bounds && (
              <p className="small faint draw-note">
                Ink covers {Math.round(bounds.w * 100)}% × {Math.round(bounds.h * 100)}% of the frame.
              </p>
            )}
            <div className="draw-actions">
              <button className="btn sm" disabled={!strokes.length} onClick={() => undoStroke(clip.id)}>
                <IconUndo /> Undo stroke
              </button>
              <button className="btn sm danger" disabled={!strokes.length} onClick={() => clearDraw(clip.id)}>
                <IconTrash /> Clear
              </button>
              <button className="btn sm" onClick={() => setUI({ stageTool: 'draw' })}>
                <IconPlay /> Add more
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
