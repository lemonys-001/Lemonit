/** Export tab: format / resolution / fps / bitrate / presets / engine. */
import { exportAdvisories } from '../../lib/advisories';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { exportProject, computeExportDims, webCodecsSupport } from '../../engine/exporter';
import { RESOLUTIONS, ASPECT_PRESETS } from '../../lib/defaults';
import { downloadBlob, projectDuration, formatBytes, errorMessage } from '../../lib/utils';
import type { ExportSettings } from '../../types';
import { IconExport, IconDownload, IconChip } from '../Icons';
import { Field, Segmented, Slider } from '../ui';
import { renderQueue } from '../../lib/renderQueue';
import { RenderQueuePanel } from '../RenderQueuePanel';

export function ExportPanel() {
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const settings = useStore((s) => s.exportSettings);
  const setSettings = useStore((s) => s.setExportSettings);
  const selection = useStore((s) => s.selection);
  const advisories = exportAdvisories(project);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState({ phase: '', p: 0 });
  const [wcSupport, setWcSupport] = useState<boolean | null>(null);
  const [lastResult, setLastResult] = useState<{ blob: Blob; filename: string; engine: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const dims = computeExportDims(project, settings);
  const duration = projectDuration(project.tracks);

  useEffect(() => {
    if (settings.format === 'mp4' || settings.format === 'webm') {
      void webCodecsSupport(settings.format, dims.width, dims.height, settings.bitrateMbps * 1e6, settings.fps).then(setWcSupport);
    } else setWcSupport(null);
  }, [settings.format, settings.fps, settings.bitrateMbps, dims.width, dims.height]);

  const range = (() => {
    if (settings.range === 'selection' && selection.length) {
      const clips = project.tracks.flatMap((t) => t.clips).filter((c) => selection.includes(c.id));
      if (clips.length) {
        const start = Math.min(...clips.map((c) => c.start));
        const end = Math.max(...clips.map((c) => c.start + c.duration));
        return { start, duration: end - start };
      }
    }
    return { start: 0, duration };
  })();

  const doExport = async () => {
    if (duration <= 0) { useStore.getState().toast('Timeline is empty', 'info'); return; }
    setExporting(true);
    setLastResult(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await exportProject({
        project, assets, settings, rangeStart: range.start, duration: range.duration,
        onProgress: (phase, p) => setProgress({ phase, p }),
        signal: controller.signal,
      });
      setLastResult(result);
      downloadBlob(result.blob, result.filename);
      useStore.getState().toast(`Exported ${result.filename} (${formatBytes(result.blob.size)}) via ${result.engine}`, 'success');
    } catch (e) {
      if ((e as Error).name === 'AbortError') useStore.getState().toast('Export cancelled', 'info');
      else {
        // Keep the first line readable in the toast; the full detail (including
        // the FFmpeg log tail) goes to the console for diagnosis.
        const full = errorMessage(e);
        console.error('[lemonit] export failed', full);
        useStore.getState().toast(`Export failed: ${full.split('\n')[0]}`, 'error');
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const estBytes = settings.format === 'mp3'
    ? (settings.quality === 'high' ? 320 : settings.quality === 'medium' ? 192 : 128) * 1000 / 8 * range.duration
    : settings.bitrateMbps * 1e6 / 8 * range.duration;

  return (
    <div>
      <div className="panel-section">
        <div className="panel-label">Format</div>
        <Segmented<ExportSettings['format']>
          value={settings.format}
          onChange={(v) => setSettings({ format: v })}
          options={[{ value: 'mp4', label: 'MP4' }, { value: 'webm', label: 'WebM' }, { value: 'gif', label: 'GIF' }, { value: 'mp3', label: 'MP3' }]}
        />
      </div>

      {settings.format !== 'mp3' && (
        <>
          <div className="panel-section">
            <div className="panel-label">Aspect preset</div>
            <div className="seg" style={{ flexWrap: 'wrap' }}>
              {(['source', '16:9', '9:16', '1:1', '4:5'] as const).map((p) => (
                <button key={p} className={settings.preset === p ? 'active' : ''} onClick={() => setSettings({ preset: p })}>
                  {p === 'source' ? 'Source' : p}
                </button>
              ))}
            </div>
          </div>
          <div className="panel-section">
            <Field label={`Resolution — ${dims.width}×${dims.height}`}>
              <select className="input" value={settings.resolution} onChange={(e) => setSettings({ resolution: e.target.value as ExportSettings['resolution'] })}>
                {Object.keys(RESOLUTIONS).map((r) => <option key={r} value={r}>{r}</option>)}
                <option value="source">Source ({project.settings.width}×{project.settings.height})</option>
              </select>
            </Field>
            <Field label={`Frame rate — ${settings.fps} fps`}>
              <Slider value={settings.fps} min={12} max={60} step={1} onChange={(v) => setSettings({ fps: Math.round(v) })} history={false} format={(v) => `${v}`} />
            </Field>
          </div>
        </>
      )}

      {settings.format !== 'gif' && settings.format !== 'mp3' && (
        <div className="panel-section">
          <Field label={`Bitrate — ${settings.bitrateMbps.toFixed(1)} Mbps`}>
            <Slider value={settings.bitrateMbps} min={1} max={40} step={0.5} onChange={(v) => setSettings({ bitrateMbps: v })} history={false} format={(v) => `${v.toFixed(1)}`} />
          </Field>
        </div>
      )}

      <div className="panel-section">
        <div className="panel-label">Quality</div>
        <Segmented<ExportSettings['quality']>
          value={settings.quality}
          onChange={(v) => setSettings({ quality: v })}
          options={[{ value: 'low', label: 'Small' }, { value: 'medium', label: 'Balanced' }, { value: 'high', label: 'Best' }]}
        />
      </div>

      <div className="panel-section">
        <div className="panel-label">Range</div>
        <Segmented<ExportSettings['range']>
          value={settings.range}
          onChange={(v) => setSettings({ range: v })}
          options={[{ value: 'all', label: 'Whole timeline' }, { value: 'selection', label: 'Selection' }]}
        />
        <div className="small faint" style={{ marginTop: 4 }}>{range.duration.toFixed(1)}s · est. {formatBytes(estBytes)}</div>
      </div>

      {(settings.format === 'mp4' || settings.format === 'webm') && (
        <div className="panel-section">
          <div className="panel-label">Engine</div>
          <Segmented<ExportSettings['engine']>
            value={settings.engine}
            onChange={(v) => setSettings({ engine: v })}
            options={[{ value: 'auto', label: 'Auto' }, { value: 'webcodecs', label: 'WebCodecs' }, { value: 'ffmpeg', label: 'FFmpeg' }]}
          />
          <div className="small faint" style={{ marginTop: 6 }}>
            <IconChip style={{ width: 12, height: 12, verticalAlign: -2 }} />{' '}
            {wcSupport === null ? 'Checking WebCodecs…' : wcSupport ? 'WebCodecs GPU acceleration available' : 'WebCodecs unavailable — using FFmpeg.wasm'}
          </div>
        </div>
      )}

      {/* Pre-flight notes: black gaps and an audio tail are legitimate edits,
          but you want to know before a two-minute encode, not after. */}
      {!exporting && advisories.length > 0 && settings.format !== 'mp3' && (
        <div className="panel-section export-notes" role="status">
          <div className="panel-label">Before you export</div>
          {advisories.map((a, i) => (
            <p key={i} className="small export-note">{a.text}</p>
          ))}
        </div>
      )}

      {exporting ? (
        <div className="panel-section">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="small">{progress.phase}</span>
            <span className="small mono faint">{Math.round(progress.p * 100)}%</span>
          </div>
          <div className="storage-bar"><div style={{ width: `${progress.p * 100}%` }} /></div>
          <button className="btn block danger" onClick={() => abortRef.current?.abort()}>Cancel</button>
        </div>
      ) : (
        <button className="btn primary block" onClick={doExport} disabled={duration <= 0}>
          <IconExport style={{ width: 16, height: 16 }} /> Export {settings.format.toUpperCase()}
        </button>
      )}

      {!exporting && duration > 0 && (
        <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => {
          renderQueue.enqueue({
            name: `${project.name} · ${settings.format.toUpperCase()}`,
            project, assets, settings, rangeStart: range.start, duration: range.duration,
          });
          useStore.getState().toast('Added to the render queue', 'success');
        }}>
          Add to render queue
        </button>
      )}

      {lastResult && !exporting && (
        <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => downloadBlob(lastResult.blob, lastResult.filename)}>
          <IconDownload style={{ width: 15, height: 15 }} /> Download again · {formatBytes(lastResult.blob.size)}
        </button>
      )}
      <p className="small faint" style={{ marginTop: 10 }}>No watermark. No upload. Everything is rendered on this device.</p>
      <RenderQueuePanel />
    </div>
  );
}
