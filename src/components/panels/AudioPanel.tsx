/** Audio tab: music/SFX import, voiceover recording, quick audio tools. */
import { useRef, useState } from 'react';
import { useStore, useSelectedClips } from '../../state/store';
import { importFiles } from '../../engine/media';
import { addAssetToTimeline } from '../../lib/actions';
import { putMedia } from '../../db';
import { uid, formatDuration, errorMessage } from '../../lib/utils';
import type { Asset } from '../../types';
import { IconMusic, IconMic, IconUpload, IconWave, IconStop } from '../Icons';
import { Slider, InspRow, Section, EmptyHint } from '../ui';

export function AudioPanel() {
  const assets = useStore((s) => s.assets);
  const selected = useSelectedClips();
  const fileRef = useRef<HTMLInputElement>(null);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<{ recorder: MediaRecorder; start: number; chunks: Blob[] } | null>(null);
  const audioAssets = Object.values(assets).filter((a) => a.kind === 'audio' || (a.kind === 'video' && a.hasAudio));

  const clip = selected.find((c) => c.assetId && assets[c.assetId]?.hasAudio);
  const updateClip = useStore((s) => s.updateClip);

  const startVoiceover = async () => {
    const s = useStore.getState();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      const chunks: Blob[] = [];
      const start = s.time;
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: mime });
        const id = uid('asset');
        await putMedia(id, blob);
        // probe duration
        const dur = await new Promise<number>((res) => {
          const el = document.createElement('audio');
          el.preload = 'metadata';
          el.onloadedmetadata = () => res(isFinite(el.duration) ? el.duration : chunks.length * 0.2);
          el.onerror = () => res(5);
          el.src = URL.createObjectURL(blob);
        });
        const asset: Asset = {
          id, name: `Voiceover ${new Date().toLocaleTimeString()}`, kind: 'audio', mime, size: blob.size,
          duration: dur, width: 0, height: 0, fps: 0, hasAudio: true, thumb: null, proxyOf: null, createdAt: Date.now(),
        };
        useStore.getState().addAsset(asset);
        addAssetToTimeline(asset, start);
        useStore.getState().toast('Voiceover added to the timeline', 'success');
      };
      recorder.start();
      recRef.current = { recorder, start, chunks };
      setRecording(true);
      s.setPlaying(true);
    } catch (e) {
      s.toast(`Microphone unavailable: ${errorMessage(e)}`, 'error');
    }
  };

  const stopVoiceover = () => {
    recRef.current?.recorder.stop();
    useStore.getState().setPlaying(false);
    setRecording(false);
  };

  return (
    <div>
      <div className="panel-section">
        <div className="panel-label">Voiceover</div>
        <button className={`btn block ${recording ? 'danger' : ''}`} onClick={recording ? stopVoiceover : startVoiceover}>
          {recording ? <><IconStop style={{ width: 15, height: 15 }} /> Stop recording</> : <><IconMic style={{ width: 15, height: 15 }} /> Record voiceover</>}
        </button>
        <p className="small faint" style={{ margin: '6px 2px' }}>Plays the timeline while you speak; the take lands at the playhead.</p>
      </div>

      <div className="panel-section">
        <div className="panel-label">Music & SFX</div>
        <button className="btn block" onClick={() => fileRef.current?.click()}><IconUpload style={{ width: 15, height: 15 }} /> Import audio</button>
        <input ref={fileRef} type="file" accept="audio/*" multiple hidden onChange={async (e) => {
          if (e.target.files) { const { added } = await importFiles(e.target.files); added.forEach((a) => addAssetToTimeline(a)); }
          e.target.value = '';
        }} />
        {audioAssets.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {audioAssets.slice(0, 12).map((a) => (
              <button key={a.id} className="ctx-item" style={{ width: '100%' }} onClick={() => addAssetToTimeline(a)}>
                <IconMusic /> <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                <span className="faint small mono">{formatDuration(a.duration)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {clip ? (
        <div className="panel-section">
          <div className="panel-label">Selected clip audio</div>
          <Section title="Levels" defaultOpen>
            <InspRow label="Volume"><Slider value={clip.volume} min={0} max={2} onChange={(v) => updateClip(clip.id, { volume: v }, false)} format={(v) => `${Math.round(v * 100)}%`} /></InspRow>
            <InspRow label="Fade in"><Slider value={clip.fadeIn} min={0} max={5} onChange={(v) => updateClip(clip.id, { fadeIn: v }, false)} format={(v) => `${v.toFixed(1)}s`} /></InspRow>
            <InspRow label="Fade out"><Slider value={clip.fadeOut} min={0} max={5} onChange={(v) => updateClip(clip.id, { fadeOut: v }, false)} format={(v) => `${v.toFixed(1)}s`} /></InspRow>
          </Section>
          <Section title="Equalizer">
            <InspRow label="Bass"><Slider value={clip.eq.low} min={-12} max={12} step={0.5} onChange={(v) => updateClip(clip.id, { eq: { ...clip.eq, low: v } }, false)} format={(v) => `${v}dB`} /></InspRow>
            <InspRow label="Mid"><Slider value={clip.eq.mid} min={-12} max={12} step={0.5} onChange={(v) => updateClip(clip.id, { eq: { ...clip.eq, mid: v } }, false)} format={(v) => `${v}dB`} /></InspRow>
            <InspRow label="Treble"><Slider value={clip.eq.high} min={-12} max={12} step={0.5} onChange={(v) => updateClip(clip.id, { eq: { ...clip.eq, high: v } }, false)} format={(v) => `${v}dB`} /></InspRow>
          </Section>
          <p className="small faint">For AI noise suppression, open the AI tab with this clip selected.</p>
        </div>
      ) : (
        <EmptyHint icon={<IconWave />}>Select an audio or video clip to adjust its sound.</EmptyHint>
      )}
    </div>
  );
}
