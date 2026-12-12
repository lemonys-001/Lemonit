/**
 * Pick the one line out of FFmpeg's log tail that actually explains a failure.
 *
 * FFmpeg prints the whole filtergraph before the error, so the useful line is
 * always one of a small set of phrasings. Falls back to the last non-empty
 * line so nothing is ever silently dropped.
 */
export function exportFailureDetail(full: string): string {
  const lines = full.split('\n').map((l) => l.trim()).filter(Boolean);
  const patterns = [
    /matches no streams/i,
    /Stream specifier/i,
    /No such file or directory/i,
    /Invalid argument/i,
    /Conversion failed/i,
    /Error while opening encoder/i,
    /Unknown encoder/i,
    /Cannot allocate memory/i,
    /out of memory/i,
    /av_interleaved_write_frame/i,
  ];
  for (const rx of patterns) {
    const hit = lines.find((l) => rx.test(l));
    if (hit) return hit.length > 240 ? hit.slice(0, 240) + '…' : hit;
  }
  return lines.length > 1 ? lines[lines.length - 1].slice(0, 240) : '';
}

/** Export tab: format / resolution / fps / bitrate / presets / engine. */
import { exportAdvisories } from '../../lib/advisories';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { exportProject, computeExportDims, webCodecsCaps, APP_VERSION, type WebCodecsCaps } from '../../engine/exporter';
import { RESOLUTIONS, ASPECT_PRESETS } from '../../lib/defaults';
import { downloadBlob, projectDuration, formatBytes, errorMessage } from '../../lib/utils';
import { EXPORT_FORMATS, exportFormat, exportKind, FFMPEG_BUILD } from '../../lib/formats';
import { buildProvenance } from '../../lib/aiLabel';
import { exportInterchange, INTERCHANGE_EXPORTS } from '../../lib/interchangeActions';
import { exportSubtitleFile } from '../../lib/subtitleActions';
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
  const [wcCaps, setWcCaps] = useState<WebCodecsCaps | null>(null);
  const [lastResult, setLastResult] = useState<{ blob: Blob; filename: string; engine: string; warning?: string } | null>(null);
  const [failure, setFailure] = useState<{ summary: string; detail: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const dims = computeExportDims(project, settings);
  const duration = projectDuration(project.tracks);

  useEffect(() => {
    if (['mp4', 'webm', 'webm-vp9', 'mp4-av1'].includes(settings.format)) {
      void webCodecsCaps(settings.format, dims.width, dims.height, settings.bitrateMbps * 1e6, settings.fps).then(setWcCaps);
    } else setWcCaps(null);
  }, [settings.format, settings.fps, settings.bitrateMbps, dims.width, dims.height]);

  // Does the timeline actually carry sound? A silent project needs no audio
  // encoder, and a browser without one must not be called "unavailable".
  const hasAudio = useMemo(() => project.tracks.some((t) => !t.muted && t.kind !== 'text'
    && t.clips.some((c) => c.assetId && assets[c.assetId]?.hasAudio)), [project.tracks, assets]);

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
    setFailure(null);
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
        // The first line is the summary; the FFmpeg log tail that follows is
        // the only part that explains *why*. Keep the summary readable in the
        // panel and show the most useful log line beside it, both on screen —
        // the user should never have to open DevTools to learn that a filter
        // could not find a stream.
        const full = errorMessage(e);
        console.error('[lemonit] export failed', full);
        setFailure({ summary: full.split('\n')[0], detail: exportFailureDetail(full) });
        useStore.getState().toast(`Export failed: ${full.split('\n')[0]}`, 'error');
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const kind = exportKind(settings.format);
  const spec = exportFormat(settings.format);
  const isVideo = kind === 'video';
  const isAudio = kind === 'audio';
  const frames = Math.max(1, Math.round(range.duration * (settings.format === 'pdf' ? Math.min(2, settings.fps) : settings.fps)));
  const estBytes = isAudio
    ? (settings.format === 'wav' ? 48000 * 4 : (settings.quality === 'high' ? 320 : settings.quality === 'medium' ? 192 : 128) * 1000 / 8) * range.duration
    : kind === 'image' || kind === 'document'
      ? frames * (settings.format === 'png-sequence' ? dims.width * dims.height * 0.9 : dims.width * dims.height * 0.12)
      : settings.bitrateMbps * 1e6 / 8 * range.duration;
  const provenance = buildProvenance(project, assets, APP_VERSION);

  return (
    <div>
      <div className="panel-section">
        <div className="panel-label">Format</div>
        <label className="field">
          <span className="small">Container / target</span>
          <select className="input" value={settings.format} aria-label="Export format"
            onChange={(e) => setSettings({ format: e.target.value as ExportSettings['format'] })}>
            <optgroup label="Video">
              {EXPORT_FORMATS.filter((f) => f.kind === 'video').map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </optgroup>
            <optgroup label="Audio only">
              {EXPORT_FORMATS.filter((f) => f.kind === 'audio').map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </optgroup>
            <optgroup label="Images & documents">
              {EXPORT_FORMATS.filter((f) => f.kind === 'image' || f.kind === 'document').map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </optgroup>
          </select>
        </label>
        {spec && (
          <p className="small faint" style={{ marginTop: 6 }}>
            <b>{spec.codec}</b>{spec.lossless ? ' · lossless' : ''} · {spec.engines.join(' / ')}
            <br />{spec.patent}
          </p>
        )}
        {(settings.format === 'png-sequence' || settings.format === 'jpeg-sequence' || settings.format === 'pdf') && (
          <p className="small faint" style={{ marginTop: 4 }}>
            {frames} frame{frames === 1 ? '' : 's'} will be written{settings.format === 'pdf' ? ' (max 60 pages, 2 per second)' : ' (max 1800 frames)'}.
          </p>
        )}
      </div>

      {!isAudio && (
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

      {isVideo && settings.format !== 'gif' && (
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

      {isVideo && settings.format !== 'gif' && (
        <div className="panel-section">
          <div className="panel-label">Engine</div>
          <Segmented<ExportSettings['engine']>
            value={settings.engine}
            onChange={(v) => setSettings({ engine: v })}
            options={[{ value: 'auto', label: 'Auto' }, { value: 'webcodecs', label: 'WebCodecs' }, { value: 'ffmpeg', label: 'FFmpeg' }]}
          />
          <div className="small faint" style={{ marginTop: 6 }}>
            <IconChip style={{ width: 12, height: 12, verticalAlign: -2 }} />{' '}
            {wcCaps === null ? 'Checking WebCodecs…'
              : !wcCaps.video ? 'WebCodecs unavailable — using FFmpeg.wasm'
              : !wcCaps.audio
                ? (hasAudio
                  ? 'WebCodecs can encode video only here — Auto uses FFmpeg so your sound is kept.'
                  : 'WebCodecs GPU acceleration available (this project has no audio to encode).')
                : 'WebCodecs GPU acceleration available'}
          </div>
        </div>
      )}

      {/* Pre-flight notes: black gaps and an audio tail are legitimate edits,
          but you want to know before a two-minute encode, not after. */}
      {!exporting && advisories.length > 0 && isVideo && (
        <div className="panel-section export-notes" role="status">
          <div className="panel-label">Before you export</div>
          {advisories.map((a, i) => (
            <p key={i} className="small export-note">{a.text}</p>
          ))}
        </div>
      )}

      {/* Pinned, not last-in-flow: the primary action sat below the fold at
          1440x900 (measured y=925 in a 900px viewport). */}
      <div className="export-actions">
      {exporting ? (
        <div className="panel-section" style={{ marginBottom: 0 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="small">{progress.phase}</span>
            <span className="small mono faint">{Math.round(progress.p * 100)}%</span>
          </div>
          <div className="storage-bar"><div style={{ width: `${progress.p * 100}%` }} /></div>
          <button className="btn block danger" onClick={() => abortRef.current?.abort()}>Cancel</button>
        </div>
      ) : (
        <button className="btn primary block" onClick={doExport} disabled={duration <= 0}>
          <IconExport style={{ width: 16, height: 16 }} /> Export {spec?.label ?? settings.format.toUpperCase()}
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
      </div>

      {failure && !exporting && (
        <div className="warn-box small" role="alert" style={{ marginTop: 8 }}>
          <b>{failure.summary}</b>
          {failure.detail && (
            <div className="mono small" style={{ marginTop: 4, opacity: 0.85 }}>{failure.detail}</div>
          )}
          {settings.engine !== 'ffmpeg' && (
            <button className="btn sm ghost" style={{ marginTop: 6 }} onClick={() => setSettings({ engine: 'ffmpeg' })}>
              Try the FFmpeg engine
            </button>
          )}
        </div>
      )}
      {lastResult && !exporting && (
        <>
          {lastResult.warning && (
            <div className="warn-box small" role="status" style={{ marginTop: 8 }}>
              {lastResult.warning}
              {settings.engine !== 'ffmpeg' && (
                <button className="btn sm ghost" style={{ marginTop: 6 }} onClick={() => setSettings({ engine: 'ffmpeg' })}>
                  Switch to FFmpeg and re-export
                </button>
              )}
            </div>
          )}
          <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => downloadBlob(lastResult.blob, lastResult.filename)}>
            <IconDownload style={{ width: 15, height: 15 }} /> Download again · {formatBytes(lastResult.blob.size)}
          </button>
        </>
      )}
      <details className="panel-section">
        <summary className="panel-label">Hand off to another editor</summary>
        <p className="small faint">Cuts, timing, speed and audio levels travel; effects and grades do not.</p>
        {INTERCHANGE_EXPORTS.map((x) => (
          <button key={x.id} className="btn sm block ghost" style={{ marginTop: 6 }} title={x.note}
            onClick={() => { try { exportInterchange(x.id); } catch (e) { useStore.getState().toast(errorMessage(e), 'error'); } }}>
            {x.label}
          </button>
        ))}
      </details>

      <details className="panel-section">
        <summary className="panel-label">Subtitles</summary>
        <p className="small faint">Exports every text clip as timed cues.</p>
        <div className="seg" style={{ marginTop: 6 }}>
          {(['srt', 'vtt', 'ass'] as const).map((f) => (
            <button key={f} onClick={() => {
              try {
                const n = exportSubtitleFile(f);
                useStore.getState().toast(`Exported ${n} cue${n === 1 ? '' : 's'} as ${f.toUpperCase()}`, 'success');
              } catch (e) { useStore.getState().toast(errorMessage(e), 'error'); }
            }}>{f.toUpperCase()}</button>
          ))}
        </div>
      </details>

      <details className="panel-section">
        <summary className="panel-label">AI disclosure & codecs</summary>
        <p className="small">
          {provenance.aiGenerated
            ? `This export contains AI-assisted material: ${provenance.features.map((f) => `${f.label} (${f.count})`).join(', ')}.`
            : 'No AI features were used on this timeline.'}
        </p>
        <p className="small faint">
          {provenance.aiGenerated
            ? 'The disclosure is written into PNG/JPEG metadata and into a provenance.json inside image-sequence archives. Video containers get a separate .provenance.json download below, because rewriting MP4 boxes risks an unplayable file.'
            : 'If you use AI captions, background removal, upscaling or TTS, the export is labelled automatically.'}
        </p>
        {provenance.aiGenerated && (
          <button className="btn sm block ghost" onClick={() => {
            downloadBlob(new Blob([JSON.stringify(provenance, null, 2)], { type: 'application/json' }), `${project.name.replace(/[^\w\- ]+/g, '') || 'lemonit'}.provenance.json`);
          }}>Download AI provenance manifest</button>
        )}
        <p className="small faint" style={{ marginTop: 8 }}>
          Encoder: {FFMPEG_BUILD.package} {FFMPEG_BUILD.version} (FFmpeg {FFMPEG_BUILD.ffmpegVersion}, {FFMPEG_BUILD.threads}).
          {' '}{FFMPEG_BUILD.license}. Not in this build: {FFMPEG_BUILD.absent.join(', ')}.
        </p>
      </details>

      <p className="small faint" style={{ marginTop: 10 }}>No watermark. No upload. Everything is rendered on this device.</p>
      <RenderQueuePanel />
    </div>
  );
}
