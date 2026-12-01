/** AI tab: on-device features. Models download once, then work offline. */
import { useEffect, useRef, useState } from 'react';
import { useStore, useSelectedClips } from '../../state/store';
import { aiClient, extractAudio16k, floatToWav, SPEAKER_URL, type CaptionChunk } from '../../ai/aiClient';
import { getVariant, WHISPER_LANGUAGES } from '../../ai/models';
import { cleanClipAudio } from '../../ai/rnnoise';
import { detectScenes, detectSilence, autoReframe, trackObject } from '../../ai/vision';
import { trackToKeyframes } from '../../ai/tracking';
import { autoColorClip } from '../../ai/autoColor';
import { stabilizeClip, enhanceClip, removeBackground } from '../../ai/bake';
import { getMediaBlob } from '../../engine/media';
import { putMedia } from '../../db';
import { addAssetToTimeline } from '../../lib/actions';
import { downloadSRT } from '../../engine/projectIO';
import { defaultText } from '../../lib/defaults';
import { uid, errorMessage } from '../../lib/utils';
import type { Asset } from '../../types';
import {
  IconCaptions, IconPerson, IconWave, IconMusic, IconFilm, IconScissors,
  IconTarget, IconFrame, IconSparkles, IconChip, IconDownload, IconAutoFix,
} from '../Icons';
import { Field, EmptyHint } from '../ui';

export function AIPanel() {
  const selected = useSelectedClips();
  const assets = useStore((s) => s.assets);
  const setUI = useStore((s) => s.setUI);
  const [language, setLanguage] = useState('');
  const [ttsText, setTtsText] = useState('Welcome to my video!');
  const [captions, setCaptions] = useState<CaptionChunk[]>([]);
  const [device, setDevice] = useState<string>('');
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const clip = selected[0];
  const asset = clip?.assetId ? assets[clip.assetId] : null;
  const isVideo = asset?.kind === 'video';
  const hasAudio = !!asset?.hasAudio;

  useEffect(() => { void aiClient.device().then((d) => setDevice(d.webgpu ? 'WebGPU' : 'wasm CPU')).catch(() => setDevice('wasm CPU')); }, []);

  async function run(label: string, fn: (progress: (p: number, sub?: string) => void, signal: AbortSignal) => Promise<void>) {
    const s = useStore.getState();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    // Cancelling also kills any in-flight worker inference (it restarts lazily).
    const onAbort = () => aiClient.terminate();
    controller.signal.addEventListener('abort', onAbort);
    const toastId = s.toast(label, 'progress', 0);
    s.setBusy({ label, progress: 0 });
    const progress = (p: number, sub?: string) => {
      s.updateToast(toastId, { progress: p, text: sub ? `${label} — ${sub}` : label });
      s.setBusy({ label, progress: p });
    };
    try {
      await fn(progress, controller.signal);
      s.updateToast(toastId, { text: `${label} complete`, kind: 'success', progress: 1 });
      setTimeout(() => useStore.getState().dismissToast(toastId), 2500);
    } catch (e) {
      const msg = errorMessage(e);
      if ((e as Error).name === 'AbortError' || controller.signal.aborted) s.updateToast(toastId, { text: `${label} cancelled`, kind: 'info' });
      else s.updateToast(toastId, { text: `${label} failed: ${msg}`, kind: 'error' });
      setTimeout(() => useStore.getState().dismissToast(toastId), 5000);
    } finally {
      controller.signal.removeEventListener('abort', onAbort);
      s.setBusy(null);
      abortRef.current = null;
      setRunning(false);
    }
  }

  // ---- captions ----
  const runCaptions = () => run('Auto captions', async (progress, signal) => {
    const target = clip && hasAudio ? clip : useStore.getState().project.tracks.flatMap((t) => t.clips).find((c) => c.assetId && assets[c.assetId]?.hasAudio);
    if (!target || !target.assetId) throw new Error('Add a clip with audio first');
    const a = assets[target.assetId];
    progress(0.05, 'extracting audio');
    const blob = await getMediaBlob(a.id);
    const audio = await extractAudio16k(blob);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const model = getVariant('whisper');
    const result = await aiClient.transcribe(audio, model, language || undefined, (p) => progress(0.1 + p * 0.85));
    // map chunks (source seconds) to timeline, restricted to the clip range
    const speed = target.speed;
    const rangeStart = target.reversed ? target.in - target.duration * speed : target.in;
    const rangeEnd = target.reversed ? target.in : target.in + target.duration * speed;
    const mapped: CaptionChunk[] = [];
    for (const c of result.chunks) {
      const mid = (c.start + c.end) / 2;
      if (mid < Math.min(rangeStart, rangeEnd) || mid > Math.max(rangeStart, rangeEnd)) continue;
      const localStart = target.reversed ? (target.in - c.end) / speed : (c.start - target.in) / speed;
      const localEnd = target.reversed ? (target.in - c.start) / speed : (c.end - target.in) / speed;
      mapped.push({ start: target.start + Math.max(0, localStart), end: target.start + Math.min(target.duration, localEnd), text: c.text });
    }
    setCaptions(mapped);
    // create caption text clips
    const s = useStore.getState();
    let textTrack = s.project.tracks.find((t) => t.kind === 'text');
    if (!textTrack) { const id = s.addTrack('text'); textTrack = useStore.getState().project.tracks.find((t) => t.id === id)!; }
    s.beginHistory();
    for (const c of mapped) {
      const cid = s.addClip(textTrack.id, {
        name: c.text.slice(0, 24), start: c.start, duration: Math.max(0.4, c.end - c.start),
        text: defaultText({ content: c.text, size: 0.055, weight: 700, color: '#ffe23d', stroke: '#000000', strokeWidth: 0.08, animation: 'fade', animDur: 0.2 }),
        colorTag: '#ffb84d',
      });
      s.recordAiUsage({ clipId: cid }, 'captions', 'whisper');
    }
    s.recordAiUsage({ clipId: target.id, assetId: target.assetId }, 'captions', 'whisper');
    progress(1, `${mapped.length} captions`);
  });

  // ---- background removal ----
  const runBgRemove = () => run('Background removal', async (progress, signal) => {
    if (!clip || !isVideo) throw new Error('Select a video clip');
    await removeBackground(clip, asset!, (p, sub) => progress(p, sub), signal);
    useStore.getState().recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'matting', 'modnet');
  });

  // ---- noise suppression ----
  const runDenoise = () => run('Noise suppression', async (progress) => {
    if (!clip || !hasAudio) throw new Error('Select a clip with audio');
    await cleanClipAudio(clip, asset!, (p) => progress(p));
    useStore.getState().recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'denoise', 'rnnoise');
  });

  // ---- TTS ----
  const runTTS = () => run('Text-to-speech', async (progress) => {
    const model = getVariant('speecht5');
    const result = await aiClient.tts(ttsText, model, SPEAKER_URL, (p) => progress(p * 0.9));
    const wav = floatToWav(result.audio, result.sampling_rate);
    const id = uid('asset');
    await putMedia(id, wav);
    const a: Asset = {
      id, name: `TTS — ${ttsText.slice(0, 20)}`, kind: 'audio', mime: 'audio/wav', size: wav.size,
      duration: result.audio.length / result.sampling_rate, width: 0, height: 0, fps: 0,
      hasAudio: true, thumb: null, proxyOf: null, createdAt: Date.now(),
    };
    useStore.getState().addAsset(a);
    useStore.getState().recordAiUsage({ assetId: id }, 'tts', 'speecht5');
    addAssetToTimeline(a, useStore.getState().time);
    progress(1);
  });

  // ---- scene detection ----
  const runScenes = () => run('Scene detection', async (progress) => {
    if (!clip || !isVideo) throw new Error('Select a video clip');
    const cuts = await detectScenes(asset!, 0.32, (p) => progress(p * 0.9));
    const s = useStore.getState();
    const clipEnd = clip.start + clip.duration;
    // split at detected scene boundaries (timeline times). After each split the
    // right part gets a fresh id, so re-find the clip covering each cut.
    const times = cuts
      .map((cut) => clip.start + (clip.reversed ? (clip.in - cut) / clip.speed : (cut - clip.in) / clip.speed))
      .filter((t) => t > clip.start + 0.1 && t < clipEnd - 0.1)
      .sort((a, b) => a - b);
    for (const t of times) {
      const st = useStore.getState();
      const covering = st.project.tracks
        .find((tr) => tr.id === clip.trackId)?.clips
        .find((c) => c.start < t - 0.02 && c.start + c.duration > t + 0.02);
      if (covering) st.splitAt(t, [covering.id]);
    }
    useStore.getState().recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'scene-detect');
    progress(1, `${times.length} scenes`);
  });

  // ---- silence removal ----
  const runSilence = () => run('Silence removal', async (progress) => {
    if (!clip || !hasAudio) throw new Error('Select a clip with audio');
    const regions = await detectSilence(asset!, clip.in, clip.duration, clip.speed, {}, (p) => progress(p * 0.8));
    const s = useStore.getState();
    // ripple-delete silent regions (reverse order to keep times stable)
    for (const r of [...regions].reverse()) {
      s.rippleDeleteRange(clip.trackId, clip.start + r.start, clip.start + r.end);
    }
    progress(1, `${regions.length} gaps removed`);
  });

  // ---- auto reframe ----
  const runReframe = () => run('Auto reframe', async (progress) => {
    if (!clip || !isVideo) throw new Error('Select a video clip');
    const targetAR = 9 / 16;
    const result = await autoReframe(clip, asset!, targetAR, (p) => progress(p * 0.9));
    const s = useStore.getState();
    s.setSettings({ width: 1080, height: 1920 });
    s.updateClip(clip.id, { scale: result.scale, keyframes: { ...clip.keyframes, x: result.keyframes } });
    s.recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'auto-reframe');
    progress(1);
  });

  // ---- object tracking ----
  const runTracking = () => {
    if (!clip || !isVideo) { useStore.getState().toast('Select a video clip to track within', 'info'); return; }
    // Attach to a selected text/sticker or image overlay; otherwise create a pin.
    const targetClip = selected.find((c) => c.text || (c.assetId && assets[c.assetId]?.kind === 'image')) ?? null;
    useStore.getState().toast('Click the object to track in the preview', 'info');
    useStore.getState().setUI({ pickMode: { clipId: clip.id } });
    const handler = (e: Event) => {
      window.removeEventListener('lemonit-pick', handler);
      const { x, y } = (e as CustomEvent).detail;
      void run('Object tracking', async (progress) => {
        const points = await trackObject(asset!, clip.in, clip.duration, clip.speed, clip.reversed, x, y, (p) => progress(p * 0.9));
        const s = useStore.getState();
        // attach to a text/sticker clip if selected, else create a marker sticker
        let follower = targetClip;
        if (!follower) {
          const id = s.addTextClip({ content: '📍', size: 0.1, shadow: false, animation: 'none' }, clip.start);
          follower = useStore.getState().project.tracks.flatMap((t) => t.clips).find((c) => c.id === id) ?? null;
        }
        if (follower) {
          const { x: kx, y: ky } = trackToKeyframes(points, { smoothing: 2, maxKeys: 60 });
          s.updateClip(follower.id, { start: clip.start, duration: clip.duration, keyframes: { ...follower.keyframes, x: kx, y: ky } });
        }
        s.recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'tracking');
        progress(1, `${points.length} points tracked`);
      });
    };
    window.addEventListener('lemonit-pick', handler);
  };

  // ---- enhance / stabilize ----
  const runEnhance = () => run('Enhance & upscale', async (progress) => {
    if (!clip || !isVideo) throw new Error('Select a video clip');
    await enhanceClip(clip, asset!, (p, sub) => progress(p, sub));
    useStore.getState().recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'upscale');
  });
  const runStabilize = () => run('Stabilization', async (progress) => {
    if (!clip || !isVideo) throw new Error('Select a video clip');
    await stabilizeClip(clip, asset!, (p, sub) => progress(p, sub));
    useStore.getState().recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'stabilize');
  });
  const runAutoColor = () => run('Auto color', async (progress) => {
    if (!clip || !isVideo) throw new Error('Select a video clip');
    await autoColorClip(clip, asset!, (p, sub) => progress(p, sub));
    useStore.getState().recordAiUsage({ clipId: clip.id, assetId: asset!.id }, 'auto-color');
  });

  const tools = [
    { icon: <IconCaptions />, label: 'Auto Captions', desc: 'Whisper speech-to-text', fn: runCaptions, need: 'audio' },
    { icon: <IconPerson />, label: 'Remove Background', desc: 'MODNet person cutout', fn: runBgRemove, need: 'video' },
    { icon: <IconWave />, label: 'Noise Suppression', desc: 'RNNoise voice cleanup', fn: runDenoise, need: 'audio' },
    { icon: <IconScissors />, label: 'Silence Removal', desc: 'Cut quiet gaps', fn: runSilence, need: 'audio' },
    { icon: <IconFilm />, label: 'Scene Detection', desc: 'Split at shot changes', fn: runScenes, need: 'video' },
    { icon: <IconFrame />, label: 'Auto Reframe', desc: 'Keep subject centered (9:16)', fn: runReframe, need: 'video' },
    { icon: <IconTarget />, label: 'Object Tracking', desc: 'Follow a point with text', fn: runTracking, need: 'video' },
    { icon: <IconAutoFix />, label: 'Auto Color', desc: 'Balance exposure & color', fn: runAutoColor, need: 'video' },
    { icon: <IconSparkles />, label: 'Enhance & Upscale', desc: 'Lanczos 2× + sharpen', fn: runEnhance, need: 'video' },
    { icon: <IconFilm />, label: 'Stabilize', desc: 'Reduce camera shake', fn: runStabilize, need: 'video' },
  ];

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
        <span className={`badge-pill ${device === 'WebGPU' ? 'gpu' : 'cpu'}`}>{device || '…'}</span>
        <button className="btn sm ghost" onClick={() => setUI({ showModelManager: true })}><IconChip style={{ width: 14, height: 14 }} /> Models</button>
      </div>

      {running && (
        <button className="btn block danger" style={{ marginBottom: 10 }} onClick={() => abortRef.current?.abort()}>Cancel current task</button>
      )}
      {!clip && <EmptyHint icon={<IconSparkles />}>Select a clip, then run a feature. Everything stays on your device.</EmptyHint>}

      <div className="panel-section">
        <div className="panel-label">Captions</div>
        <Field label="Language">
          <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
            {WHISPER_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </Field>
        <button className="btn block" onClick={runCaptions} disabled={running}><IconCaptions style={{ width: 15, height: 15 }} /> Generate captions</button>
        {captions.length > 0 && (
          <button className="btn sm block ghost" style={{ marginTop: 6 }} onClick={() => downloadSRT(captions, `${useStore.getState().project.name}.srt`)}>
            <IconDownload style={{ width: 14, height: 14 }} /> Export {captions.length} captions as SRT
          </button>
        )}
      </div>

      <div className="panel-section">
        <div className="panel-label">Voiceover from text</div>
        <textarea className="input" value={ttsText} onChange={(e) => setTtsText(e.target.value)} rows={2} />
        <button className="btn block" style={{ marginTop: 6 }} onClick={runTTS}><IconMusic style={{ width: 15, height: 15 }} /> Generate speech</button>
      </div>

      <div className="panel-section">
        <div className="panel-label">Smart tools</div>
        <div className="tool-grid">
          {tools.slice(1).map((t) => {
            const disabled = (t.need === 'video' && !isVideo) || (t.need === 'audio' && !hasAudio);
            return (
              <button key={t.label} className={`tool-card ${disabled ? 'disabled' : ''}`} onClick={() => !disabled && !running && t.fn()} title={disabled ? `Select a ${t.need} clip` : t.desc}>
                {t.icon}
                <span className="tc-label">{t.label}</span>
                <span className="tc-desc">{t.desc}</span>
              </button>
            );
          })}
        </div>
      </div>
      <p className="small faint">Models are cached after the first download and run fully offline. Manage them via the Models button.</p>
    </div>
  );
}
