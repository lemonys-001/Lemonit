/**
 * Local adjustments panel: add radial / graduated masks and grade inside them.
 * Each local is a masked second pass over the same photo, so it is fully
 * non-destructive and exports through the identical render path.
 */
import { useState } from 'react';
import { usePhotoStore, useActiveEdit } from '../../state/photoStore';
import {
  makeLocal, clampLocal, activeLocals, LOCAL_SLIDERS, LOCAL_PRESETS,
  type LocalAdjust, type LocalKind,
} from '../../photo/locals';
import { Slider, InspRow, Section, Toggle, EmptyHint } from '../ui';
import { IconTarget, IconTrash, IconPalette } from '../Icons';

export function PhotoLocal() {
  const edit = useActiveEdit();
  const patchEdit = usePhotoStore((s) => s.patchEdit);
  const activeId = usePhotoStore((s) => s.activeId);
  const [openId, setOpenId] = useState<string | null>(null);
  const locals = edit.locals ?? [];

  const write = (next: LocalAdjust[], history = true) => patchEdit({ locals: next }, history);
  const update = (id: string, patch: Partial<LocalAdjust>, history = true) =>
    write(locals.map((l) => (l.id === id ? clampLocal({ ...l, ...patch }) : l)), history);

  const add = (kind: LocalKind, preset?: LocalAdjust) => {
    const l = preset ?? makeLocal(kind, locals.length);
    write([...locals, l]);
    setOpenId(l.id);
  };

  if (!activeId) {
    return <EmptyHint icon={<IconTarget />}>Open a photo to add local adjustments.</EmptyHint>;
  }

  return (
    <div className="panel-section">
      <div className="panel-label"><IconTarget style={{ width: 13, height: 13, verticalAlign: -2 }} /> Local adjustments</div>
      <p className="small faint">
        A local re-grades the photo inside a mask. Nothing is baked in — remove it and
        the original is untouched.
      </p>
      <div className="local-add">
        <button className="btn sm" onClick={() => add('radial')}>+ Radial</button>
        <button className="btn sm" onClick={() => add('linear')}>+ Graduated</button>
      </div>
      <div className="local-presets">
        {LOCAL_PRESETS.map((p) => (
          <button key={p.id} className="btn sm ghost" onClick={() => add('radial', p.make())}>{p.label}</button>
        ))}
      </div>

      {locals.length === 0 ? (
        <p className="small faint" style={{ marginTop: 10 }}>
          No locals yet. “Darken sky” and “Lift subject” are the usual starting points.
        </p>
      ) : (
        <>
          <p className="small faint" style={{ marginTop: 10 }}>
            {activeLocals(locals).length} of {locals.length} active
          </p>
          {locals.map((l) => (
            <Section
              key={l.id}
              title={l.name}
              defaultOpen={openId === l.id}
              extra={
                <span className="local-head">
                  <Toggle on={l.enabled} label={`Enable ${l.name}`} onChange={(v) => update(l.id, { enabled: v })} />
                  <button className="icon-btn" aria-label={`Delete ${l.name}`}
                    onClick={() => write(locals.filter((x) => x.id !== l.id))}>
                    <IconTrash />
                  </button>
                </span>
              }
            >
              <InspRow label="Name">
                <input className="input" value={l.name} onChange={(e) => update(l.id, { name: e.target.value }, false)} />
              </InspRow>
              <InspRow label="Strength">
                <Slider value={l.amount} min={0} max={1} onChange={(v) => update(l.id, { amount: v }, false)}
                  format={(v) => `${Math.round(v * 100)}%`} />
              </InspRow>
              <InspRow label="Feather">
                <Slider value={l.feather} min={0} max={0.5} onChange={(v) => update(l.id, { feather: v }, false)}
                  format={(v) => `${Math.round(v * 200)}%`} />
              </InspRow>
              <InspRow label="Invert">
                <Toggle on={l.invert} label={`Invert ${l.name}`} onChange={(v) => update(l.id, { invert: v })} />
              </InspRow>
              {l.kind === 'linear' && (
                <InspRow label="Angle">
                  <Slider value={l.rotation} min={-180} max={180} step={1} onChange={(v) => update(l.id, { rotation: v }, false)}
                    format={(v) => `${Math.round(v)}°`} />
                </InspRow>
              )}
              <Section title="Position" defaultOpen={false}>
                <InspRow label="Left">
                  <Slider value={l.x} min={0} max={1} onChange={(v) => update(l.id, { x: v }, false)} format={(v) => `${Math.round(v * 100)}%`} />
                </InspRow>
                <InspRow label="Top">
                  <Slider value={l.y} min={0} max={1} onChange={(v) => update(l.id, { y: v }, false)} format={(v) => `${Math.round(v * 100)}%`} />
                </InspRow>
                <InspRow label="Width">
                  <Slider value={l.w} min={0.02} max={1} onChange={(v) => update(l.id, { w: v }, false)} format={(v) => `${Math.round(v * 100)}%`} />
                </InspRow>
                <InspRow label="Height">
                  <Slider value={l.h} min={0.02} max={1} onChange={(v) => update(l.id, { h: v }, false)} format={(v) => `${Math.round(v * 100)}%`} />
                </InspRow>
              </Section>
              <Section title="Adjustment" defaultOpen extra={<IconPalette style={{ width: 13, height: 13 }} />}>
                {LOCAL_SLIDERS.map((s) => (
                  <InspRow key={s.key} label={s.label}>
                    <Slider
                      value={typeof l.color[s.key] === 'number' ? (l.color[s.key] as number) : (s.key === 'gamma' ? 1 : 0)}
                      min={s.min} max={s.max} step={s.step}
                      onChange={(v) => update(l.id, { color: { ...l.color, [s.key]: v } }, false)}
                      format={(v) => (s.key === 'gamma' ? v.toFixed(2) : v.toFixed(2))}
                    />
                  </InspRow>
                ))}
                <button className="btn sm ghost block"
                  onClick={() => update(l.id, { color: {} })}>Reset adjustment</button>
              </Section>
            </Section>
          ))}
          <button className="btn sm ghost block" style={{ marginTop: 8 }} onClick={() => write([])}>
            Remove all locals
          </button>
        </>
      )}
    </div>
  );
}
