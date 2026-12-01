/** Photo tools: Adjust, Local, Crop, Looks, AI and Export. */
import { useRef, useState } from 'react';
import type { ColorSettings } from '../../types';
import { usePhotoStore, useActiveEdit, useActivePhoto, type PhotoTool } from '../../state/photoStore';
import { useStore } from '../../state/store';
import { PHOTO_PRESETS, PHOTO_ASPECTS } from '../../photo/types';
import { defaultColor } from '../../lib/defaults';
import { photoOutputSize } from '../../photo/edit';
import { exportPhotoBlob, loadPhotoImage } from '../../engine/photoRender';
import { autoEnhanceColor, removePhotoBackground } from '../../ai/photoAI';
import { getMediaURL } from '../../engine/media';
import { downloadBlob, errorMessage } from '../../lib/utils';
import { Slider, InspRow, Segmented, ColorField, EmptyHint } from '../ui';
import { PhotoCurves } from './PhotoCurves';
import { PhotoLocal } from './PhotoLocal';
import {
  IconSliders, IconCrop, IconPalette, IconWand, IconExport, IconRotate, IconRotateLeft,
  IconFlipH, IconFlipV, IconAutoFix, IconEraser, IconPhoto, IconChip, IconDownload, IconTarget,
} from '../Icons';

const TOOLS: { id: PhotoTool; label: string; icon: React.ReactNode }[] = [
  { id: 'adjust', label: 'Adjust', icon: <IconSliders /> },
  { id: 'local', label: 'Local', icon: <IconTarget /> },
  { id: 'crop', label: 'Crop', icon: <IconCrop /> },
  { id: 'looks', label: 'Looks', icon: <IconPalette /> },
  { id: 'ai', label: 'AI', icon: <IconChip /> },
  { id: 'export', label: 'Export', icon: <IconExport /> },
];

type NumColorKey = 'exposure' | 'contrast' | 'saturation' | 'temperature' | 'tint' | 'gamma' | 'vignette' | 'blur' | 'sharpen';

function ColorSlider({ label, prop, min, max, step = 0.01, format }: {
  label: string; prop: NumColorKey; min: number; max: number; step?: number; format?: (v: number) => string;
}) {
  const edit = useActiveEdit();
  const patchColor = usePhotoStore((s) => s.patchColor);
  const beginHistory = usePhotoStore((s) => s.beginHistory);
  return (
    <InspRow label={label}>
      <Slider value={edit.color[prop]} min={min} max={max} step={step} history={false}
        onStart={beginHistory} onChange={(v) => patchColor({ [prop]: v } as Partial<ColorSettings>, false)} format={format} />
    </InspRow>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}`;
const deg = (v: number) => `${v.toFixed(0)}°`;

export function PhotoPanel({ showTabs = true }: { showTabs?: boolean }) {
  const tool = usePhotoStore((s) => s.tool);
  const setTool = usePhotoStore((s) => s.setTool);
  const meta = useActivePhoto();

  return (
    <div className="photo-panel">
      {showTabs && (
        <div className="photo-tools">
          {TOOLS.map((t) => (
            <button key={t.id} className={`photo-tool ${tool === t.id ? 'active' : ''}`} onClick={() => setTool(t.id)}>
              {t.icon}<span>{t.label}</span>
            </button>
          ))}
        </div>
      )}
      <div className="photo-tool-body">
        {!meta && tool !== 'export' && <EmptyHint icon={<IconPhoto />}>Import a photo from the Library to begin.</EmptyHint>}
        {meta && tool === 'adjust' && <AdjustTool />}
        {meta && tool === 'local' && <PhotoLocal />}
        {meta && tool === 'crop' && <CropTool />}
        {meta && tool === 'looks' && <LooksTool />}
        {meta && tool === 'ai' && <AITool />}
        {tool === 'export' && <ExportTool />}
      </div>
    </div>
  );
}

function AdjustTool() {
  const edit = useActiveEdit();
  const patchColor = usePhotoStore((s) => s.patchColor);
  const beginHistory = usePhotoStore((s) => s.beginHistory);
  return (
    <div>
      <div className="panel-label">Light</div>
      <ColorSlider label="Exposure" prop="exposure" min={-1} max={1} format={pct} />
      <ColorSlider label="Contrast" prop="contrast" min={-1} max={1} format={pct} />
      <ColorSlider label="Gamma" prop="gamma" min={0.2} max={3} format={(v) => v.toFixed(2)} />
      <div className="panel-label">Color</div>
      <ColorSlider label="Saturation" prop="saturation" min={-1} max={1} format={pct} />
      <ColorSlider label="Temperature" prop="temperature" min={-1} max={1} format={pct} />
      <ColorSlider label="Tint" prop="tint" min={-1} max={1} format={pct} />
      <div className="panel-label">Detail & effects</div>
      <ColorSlider label="Sharpen" prop="sharpen" min={0} max={1} format={pct} />
      <ColorSlider label="Blur" prop="blur" min={0} max={20} step={0.5} format={(v) => `${v.toFixed(1)}px`} />
      <ColorSlider label="Vignette" prop="vignette" min={0} max={1} format={pct} />
      <div className="panel-label">Curves</div>
      <PhotoCurves curves={edit.color.curves} onBegin={beginHistory} onChange={(c) => patchColor({ curves: c }, false)} />
      <button className="btn sm ghost block" style={{ marginTop: 12 }} onClick={() => patchColor(defaultColor())}>Reset color adjustments</button>
    </div>
  );
}

function CropTool() {
  const edit = useActiveEdit();
  const setAspect = usePhotoStore((s) => s.setAspect);
  const rotate = usePhotoStore((s) => s.rotate);
  const flip = usePhotoStore((s) => s.flip);
  const patchEdit = usePhotoStore((s) => s.patchEdit);
  const setCrop = usePhotoStore((s) => s.setCrop);
  const beginHistory = usePhotoStore((s) => s.beginHistory);
  const meta = useActivePhoto()!;
  const ratio = (() => {
    const o = edit.rotation === 90 || edit.rotation === 270 ? { w: meta.height, h: meta.width } : { w: meta.width, h: meta.height };
    const cw = o.w * (1 - edit.crop.l - edit.crop.r), ch = o.h * (1 - edit.crop.t - edit.crop.b);
    return cw / ch;
  })();
  return (
    <div>
      <div className="panel-label">Aspect ratio</div>
      <div className="photo-aspect-grid">
        {PHOTO_ASPECTS.map((a) => (
          <button key={a.id} className={`photo-aspect ${a.ratio && Math.abs(ratio - a.ratio) < 0.02 ? 'active' : ''}`} onClick={() => setAspect(a.ratio)}>
            {a.label}
          </button>
        ))}
      </div>
      <div className="panel-label">Rotate & flip</div>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm" style={{ flex: 1 }} onClick={() => rotate(-1)}><IconRotateLeft style={{ width: 15, height: 15 }} /> Left</button>
        <button className="btn sm" style={{ flex: 1 }} onClick={() => rotate(1)}><IconRotate style={{ width: 15, height: 15 }} /> Right</button>
      </div>
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <button className={`btn sm ${edit.flipH ? 'primary' : ''}`} style={{ flex: 1 }} onClick={() => flip('h')}><IconFlipH style={{ width: 15, height: 15 }} /> Flip H</button>
        <button className={`btn sm ${edit.flipV ? 'primary' : ''}`} style={{ flex: 1 }} onClick={() => flip('v')}><IconFlipV style={{ width: 15, height: 15 }} /> Flip V</button>
      </div>
      <div className="panel-label">Straighten</div>
      <InspRow label="Angle">
        <Slider value={edit.straighten} min={-45} max={45} step={0.5} history={false} onStart={beginHistory}
          onChange={(v) => patchEdit({ straighten: v }, false)} format={deg} />
      </InspRow>
      <div className="panel-label">Trim edges</div>
      {(['l', 'r', 't', 'b'] as const).map((side) => (
        <InspRow key={side} label={{ l: 'Left', r: 'Right', t: 'Top', b: 'Bottom' }[side]}>
          <Slider value={edit.crop[side]} min={0} max={0.45} history={false} onStart={beginHistory}
            onChange={(v) => setCrop({ ...edit.crop, [side]: v }, false)} format={pct} />
        </InspRow>
      ))}
      <button className="btn sm ghost block" style={{ marginTop: 10 }} onClick={() => { patchEdit({ crop: { l: 0, t: 0, r: 0, b: 0 }, straighten: 0, rotation: 0, flipH: false, flipV: false }); }}>
        Reset framing
      </button>
    </div>
  );
}

function LooksTool() {
  const edit = useActiveEdit();
  const applyLook = usePhotoStore((s) => s.applyLook);
  const runAuto = useAutoEnhance();
  return (
    <div>
      <div className="panel-label">One-tap looks</div>
      <div className="filter-grid">
        {PHOTO_PRESETS.map((f) => (
          <div key={f.id} className={`filter-swatch ${edit.preset === f.id ? 'active' : ''}`}
            onClick={() => (f.id === 'auto' ? runAuto() : applyLook(f.id))}>
            <div className="fs-img" style={{ background: swatchGradient(f.id) }} />
            <div className="fs-name">{f.label}</div>
          </div>
        ))}
      </div>
      <p className="small faint" style={{ marginTop: 10 }}>Looks replace the grading. Fine-tune afterwards in Adjust. “Auto” analyzes the photo’s histogram.</p>
    </div>
  );
}

/** Shared auto-enhance action (used by Looks + AI). */
function useAutoEnhance() {
  const meta = useActivePhoto();
  const edit = useActiveEdit();
  const patchColor = usePhotoStore((s) => s.patchColor);
  return async () => {
    if (!meta) return;
    const toast = useStore.getState().toast('Auto enhance…', 'progress', 0.3);
    try {
      const img = await loadPhotoImage(await getMediaURL(meta.id));
      const color = autoEnhanceColor(img, edit);
      patchColor(color);
      useStore.getState().updateToast(toast, { text: 'Auto enhance applied', kind: 'success', progress: 1 });
    } catch (e) {
      useStore.getState().updateToast(toast, { text: `Auto enhance failed: ${errorMessage(e)}`, kind: 'error' });
    }
    setTimeout(() => useStore.getState().dismissToast(toast), 2500);
  };
}

function AITool() {
  const meta = useActivePhoto();
  const setUI = useStore((s) => s.setUI);
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const runAuto = useAutoEnhance();
  const addPhotoBlob = usePhotoStore((s) => s.addPhotoBlob);
  const setBusy = usePhotoStore((s) => s.setBusy);

  async function runBgRemove() {
    if (!meta) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    const { aiClient } = await import('../../ai/aiClient');
    const onAbort = () => aiClient.terminate();
    controller.signal.addEventListener('abort', onAbort);
    const toast = useStore.getState().toast('Removing background…', 'progress', 0);
    setBusy({ label: 'Removing background', progress: 0 });
    const progress = (p: number, sub?: string) => {
      useStore.getState().updateToast(toast, { progress: p, text: sub ? `Removing background — ${sub}` : 'Removing background…' });
      setBusy({ label: 'Removing background', progress: p });
    };
    try {
      const img = await loadPhotoImage(await getMediaURL(meta.id));
      const blob = await removePhotoBackground(img, progress, controller.signal);
      const name = meta.name.replace(/\.[^.]+$/, '') + ' (cutout).png';
      await addPhotoBlob(blob, name, true);
      useStore.getState().updateToast(toast, { text: 'Background removed — new cutout added', kind: 'success', progress: 1 });
    } catch (e) {
      const aborted = (e as Error).name === 'AbortError' || controller.signal.aborted;
      useStore.getState().updateToast(toast, { text: aborted ? 'Background removal cancelled' : `Failed: ${errorMessage(e)}`, kind: aborted ? 'info' : 'error' });
    } finally {
      controller.signal.removeEventListener('abort', onAbort);
      setBusy(null);
      abortRef.current = null;
      setRunning(false);
      setTimeout(() => useStore.getState().dismissToast(toast), 3000);
    }
  }

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
        <span className="badge-pill cpu">On-device</span>
        <button className="btn sm ghost" onClick={() => setUI({ showModelManager: true })}><IconChip style={{ width: 14, height: 14 }} /> Models</button>
      </div>
      {running && <button className="btn block danger" style={{ marginBottom: 10 }} onClick={() => abortRef.current?.abort()}>Cancel</button>}
      <div className="panel-section">
        <div className="panel-label">Smart tools</div>
        <div className="tool-grid">
          <button className="tool-card" onClick={() => !running && runAuto()} disabled={running}>
            <IconAutoFix /><span className="tc-label">Auto Enhance</span><span className="tc-desc">Balance exposure, color & contrast</span>
          </button>
          <button className="tool-card" onClick={() => !running && runBgRemove()} disabled={running}>
            <IconEraser /><span className="tc-label">Remove Background</span><span className="tc-desc">AI cutout → transparent PNG</span>
          </button>
        </div>
      </div>
      <p className="small faint">Background removal uses the MODNet model (downloaded once, then offline). For upscaling, use Export → Scale 2× with a little Sharpen.</p>
    </div>
  );
}

function ExportTool() {
  const meta = useActivePhoto();
  const edit = useActiveEdit();
  const settings = usePhotoStore((s) => s.exportSettings);
  const setExport = usePhotoStore((s) => s.setExport);
  const [exporting, setExporting] = useState(false);
  const out = meta ? photoOutputSize(meta, edit, settings.scale) : { w: 0, h: 0 };

  async function doExport() {
    if (!meta) { useStore.getState().toast('Import a photo first', 'info'); return; }
    setExporting(true);
    const toast = useStore.getState().toast('Exporting photo…', 'progress', 0.4);
    try {
      const img = await loadPhotoImage(await getMediaURL(meta.id));
      const blob = await exportPhotoBlob(img, meta, edit, settings);
      const ext = settings.format === 'jpeg' ? 'jpg' : settings.format;
      downloadBlob(blob, `${meta.name.replace(/\.[^.]+$/, '')}-lemonit.${ext}`);
      useStore.getState().updateToast(toast, { text: 'Photo exported', kind: 'success', progress: 1 });
    } catch (e) {
      useStore.getState().updateToast(toast, { text: `Export failed: ${errorMessage(e)}`, kind: 'error' });
    } finally {
      setExporting(false);
      setTimeout(() => useStore.getState().dismissToast(toast), 2500);
    }
  }

  return (
    <div>
      <div className="panel-label">Format</div>
      <Segmented value={settings.format} onChange={(v) => setExport({ format: v })}
        options={[{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }, { value: 'webp', label: 'WebP' }]} />
      {settings.format !== 'png' && (
        <InspRow label="Quality">
          <Slider value={settings.quality} min={0.5} max={1} history={false} onChange={(v) => setExport({ quality: v })} format={pct} />
        </InspRow>
      )}
      {settings.format === 'jpeg' && (
        <InspRow label="Background"><ColorField value={settings.background} onChange={(v) => setExport({ background: v })} /></InspRow>
      )}
      <div className="panel-label">Scale</div>
      <InspRow label="Size">
        <Slider value={settings.scale} min={0.25} max={4} step={0.25} history={false} onChange={(v) => setExport({ scale: v })} format={(v) => `${v}×`} />
      </InspRow>
      <div className="row" style={{ gap: 6, marginTop: 4 }}>
        {[0.5, 1, 2].map((s) => (
          <button key={s} className={`btn sm ${settings.scale === s ? 'primary' : ''}`} style={{ flex: 1 }} onClick={() => setExport({ scale: s })}>{s}×</button>
        ))}
      </div>
      {meta && <p className="small faint" style={{ marginTop: 10 }}>Output: <b>{out.w}×{out.h}px</b>{settings.scale > 1 ? ' · upscaled' : ''}</p>}
      <button className="btn primary block" style={{ marginTop: 12 }} onClick={doExport} disabled={exporting || !meta}>
        <IconDownload style={{ width: 15, height: 15 }} /> {exporting ? 'Exporting…' : 'Export photo'}
      </button>
      {!meta && <p className="small faint" style={{ marginTop: 8 }}>Import a photo from the Library first.</p>}
    </div>
  );
}

function swatchGradient(id: string): string {
  const map: Record<string, string> = {
    none: 'linear-gradient(135deg,#8899aa,#556677)',
    auto: 'linear-gradient(135deg,#f5d90a,#b8f135)',
    vivid: 'linear-gradient(135deg,#ff6b6b,#4ecdc4)',
    warm: 'linear-gradient(135deg,#ff9a56,#ff6b9d)',
    cool: 'linear-gradient(135deg,#56ccf2,#2f80ed)',
    mono: 'linear-gradient(135deg,#ddd,#555)',
    noir: 'linear-gradient(135deg,#232526,#414345)',
    cinematic: 'linear-gradient(135deg,#2c3e50,#fd746c)',
    vintage: 'linear-gradient(135deg,#d4a574,#8b7355)',
    dreamy: 'linear-gradient(135deg,#ffecd2,#fcb69f)',
    sunset: 'linear-gradient(135deg,#ff512f,#f09819)',
    portrait: 'linear-gradient(135deg,#f6d365,#fda085)',
    landscape: 'linear-gradient(135deg,#43cea2,#185a9d)',
    food: 'linear-gradient(135deg,#f7971e,#ffd200)',
  };
  return map[id] ?? map.none;
}
