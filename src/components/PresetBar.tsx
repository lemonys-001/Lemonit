/**
 * Shareable style presets — save the selected clip's text style or colour
 * grade, apply saved presets, and export/import the whole library as JSON.
 * Used by the Text tab (text styles) and the Effects tab (looks).
 */
import { useRef, useState } from 'react';
import { useStore, useSelectedClips } from '../state/store';
import {
  loadPresets, savePreset, removePreset, exportPresetFile, parsePresetFile,
  importPresets, type PresetKind, type StylePreset,
} from '../lib/presets';
import { downloadBlob, errorMessage } from '../lib/utils';
import { IconDownload, IconUpload, IconClose } from './Icons';
import type { ColorSettings, TextStyle } from '../types';

export function PresetBar({ kind }: { kind: PresetKind }) {
  const selected = useSelectedClips();
  const clip = selected[0];
  const toast = useStore((s) => s.toast);
  const [, setVersion] = useState(0);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const presets = loadPresets().filter((p) => p.kind === kind);

  const canSave = kind === 'text' ? !!clip?.text : !!clip && !clip.text;

  const save = () => {
    if (!clip) return;
    const style = kind === 'text' ? { ...clip.text! } : { ...clip.color };
    try {
      savePreset(kind, name || (kind === 'text' ? 'My text style' : 'My look'), style as unknown as Record<string, unknown>);
      setNaming(false); setName(''); setVersion((v) => v + 1);
      toast('Preset saved on this device', 'success');
    } catch (e) { toast(errorMessage(e), 'error'); }
  };

  const apply = (p: StylePreset) => {
    if (!clip) { toast('Select a clip first', 'info'); return; }
    if (kind === 'text') {
      if (!clip.text) { toast('Select a text clip to apply a text preset', 'info'); return; }
      useStore.getState().updateClip(clip.id, { text: { ...clip.text, ...(p.style as Partial<TextStyle>), content: clip.text.content } });
    } else {
      useStore.getState().updateClipColor(clip.id, p.style as Partial<ColorSettings>);
    }
  };

  const exportAll = () => {
    const all = loadPresets();
    if (!all.length) { toast('No presets to export yet — save one first', 'info'); return; }
    downloadBlob(new Blob([JSON.stringify(exportPresetFile(all), null, 2)], { type: 'application/json' }), 'lemonit-presets.json');
  };

  const onImport = async (f: File) => {
    try {
      const parsed = parsePresetFile(await f.text());
      if (!parsed.ok) { toast(parsed.error ?? 'Import failed', 'error'); return; }
      importPresets(parsed.presets!);
      setVersion((v) => v + 1);
      toast(`Imported ${parsed.presets!.length} preset${parsed.presets!.length === 1 ? '' : 's'}`, 'success');
    } catch (e) { toast(errorMessage(e), 'error'); }
  };

  return (
    <div className="preset-bar">
      <div className="row gap" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <button className="btn sm" disabled={!canSave} onClick={() => { setNaming((v) => !v); setName(''); }}
          title={canSave ? 'Save the selected clip’s style as a preset' : 'Select a clip first'}>
          Save current
        </button>
        <button className="btn sm ghost" onClick={exportAll} title="Export all presets as a shareable JSON file"><IconDownload style={{ width: 14, height: 14 }} /> Export</button>
        <button className="btn sm ghost" onClick={() => fileRef.current?.click()} title="Import presets from a JSON file"><IconUpload style={{ width: 14, height: 14 }} /> Import</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ''; }} />
      </div>
      {naming && (
        <div className="row gap" style={{ marginBottom: 8 }}>
          <input className="input" autoFocus value={name} maxLength={40} placeholder={kind === 'text' ? 'Preset name…' : 'Look name…'}
            aria-label="Preset name" onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setNaming(false); }} />
          <button className="btn sm primary" onClick={save}>Save</button>
        </div>
      )}
      {presets.length === 0 ? (
        <p className="small faint" style={{ margin: 0 }}>
          No saved {kind === 'text' ? 'text styles' : 'looks'} yet. Style a clip, then press <b>Save current</b>. Presets export as JSON you can share.
        </p>
      ) : (
        <div className="row gap" style={{ flexWrap: 'wrap' }}>
          {presets.map((p) => (
            <span key={p.id} className="preset-chip">
              <button className="chip" onClick={() => apply(p)} title={`Apply "${p.name}"`}>{p.name}</button>
              <button className="preset-x" aria-label={`Delete preset ${p.name}`}
                onClick={() => { removePreset(p.id); setVersion((v) => v + 1); }}><IconClose style={{ width: 11, height: 11 }} /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
