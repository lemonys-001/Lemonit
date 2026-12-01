/** Audio tab: music/SFX import, voiceover recording, quick audio tools. */
import { useRef, useState } from 'react';
import { useStore, useSelectedClips } from '../../state/store';
import { importFiles } from '../../engine/media';
import { AUDIO_ACCEPT } from '../../lib/formats';
import { addAssetToTimeline } from '../../lib/actions';
import { putMedia } from '../../db';
import { uid, formatDuration, errorMessage } from '../../lib/utils';
import type { Asset } from '../../types';
import { IconMusic, IconMic, IconUpload, IconWave, IconStop } from '../Icons';
import { Slider, InspRow, Section, EmptyHint } from '../ui';
import { isAudible } from '../../lib/mix';
import { markBeats } from '../../lib/beatActions';
import { cutOnBeats, snapSelectionToBeats, spreadOnBeats, smartCut } from '../../lib/layoutActions';
import { SFX_LIBRARY, sfxDuration, type SfxCategory } from '../../lib/sfx';
import { addLibrarySound } from '../../lib/sfxActions';
import { highpassFor, lowpassFor } from '../../lib/audioEnhance';
import { Toggle } from '../ui';
import { IconTarget } from '../Icons';

export function AudioPanel() {
  const [scanning, setScanning] = useState(false);
  const [beatEvery, setBeatEvery] = useState(1);
  const [libBpm, setLibBpm] = useState(100);
  const [adding, setAdding] = useState('');
  const [beatJob, setBeatJob] = useState('');
  const assets = useStore((s) => s.assets);
  const selected = useSelectedClips();
  const fileRef = useRef<HTMLInputElement>(null);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<{ recorder: MediaRecorder; start: number; chunks: Blob[] } | null>(null);
  const audioAssets = Object.values(assets).filter((a) => a.kind === 'audio' || (a.kind === 'video' && a.hasAudio));

  const clip = selected.find((c) => c.assetId && assets[c.assetId]?.hasAudio);
  const updateClip = useStore((s) => s.updateClip);
  const tracks = useStore((s) => s.project.tracks);
  const toggleTrack = useStore((s) => s.toggleTrack);
  const duckDb = useStore((s) => s.project.settings.duckDb);
  const setSettings = useStore((s) => s.setSettings);
  const mixTracks = tracks.filter((t) => t.kind !== 'text');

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
        <input ref={fileRef} type="file" accept={AUDIO_ACCEPT} multiple hidden onChange={async (e) => {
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
          <Section title="Cleanup">
            <InspRow label="Noise reduction">
              <Slider value={clip.enhance.denoise} min={0} max={1}
                onChange={(v) => updateClip(clip.id, { enhance: { ...clip.enhance, denoise: v } }, false)}
                format={(v) => v < 0.001 ? 'Off' : `${Math.round(v * 100)}%`} />
            </InspRow>
            <InspRow label="Voice enhance">
              <Toggle on={clip.enhance.voice} label="Voice enhance"
                onChange={(v) => updateClip(clip.id, { enhance: { ...clip.enhance, voice: v } })} />
            </InspRow>
            <p className="small faint">
              {clip.enhance.denoise > 0.001
                ? `Cuts rumble below ${Math.round(highpassFor(clip.enhance.denoise, clip.enhance.voice))} Hz and hiss above ${(lowpassFor(clip.enhance.denoise) / 1000).toFixed(1)} kHz.`
                : 'Band-limiting cleanup, applied identically in preview and export.'}
              {clip.enhance.voice && ' Voice enhance lifts presence and evens the level.'}
            </p>
            <p className="small faint">
              This is filtering, not spectral denoising — a true FFT denoiser cannot run in
              the browser preview, so it is not offered export-only. For AI noise suppression
              open the AI tab.
            </p>
          </Section>
          <Section title="Beats">
            <button className="btn sm block" disabled={scanning} onClick={async () => {
              setScanning(true);
              try { await markBeats(clip.id, beatEvery); } finally { setScanning(false); }
            }}>
              <IconTarget /> {scanning ? 'Analysing…' : 'Detect beats → markers'}
            </button>
            <InspRow label="Every">
              <select className="input" value={beatEvery} onChange={(e) => setBeatEvery(Number(e.target.value))}>
                {[1, 2, 4, 8].map((n) => <option key={n} value={n}>{n} beat{n === 1 ? '' : 's'}</option>)}
              </select>
            </InspRow>
            <p className="small faint">
              Markers land on the music grid; snapping then pulls cuts onto them.
            </p>
            <div className="beat-actions">
              <button className="btn sm" disabled={!!beatJob} onClick={async () => {
                setBeatJob('cut');
                try { await cutOnBeats(clip.id, beatEvery); } finally { setBeatJob(''); }
              }}>{beatJob === 'cut' ? 'Cutting…' : 'Cut this clip on the beat'}</button>
              <button className="btn sm" disabled={!!beatJob} onClick={async () => {
                setBeatJob('snap');
                try { await snapSelectionToBeats(clip.id); } finally { setBeatJob(''); }
              }}>{beatJob === 'snap' ? 'Snapping…' : 'Snap selected clips to beats'}</button>
              <button className="btn sm" disabled={!!beatJob} onClick={async () => {
                setBeatJob('spread');
                try { await spreadOnBeats(clip.id, beatEvery); } finally { setBeatJob(''); }
              }}>{beatJob === 'spread' ? 'Spreading…' : 'Spread selected clips on beats'}</button>
            </div>
            <p className="small faint">
              Select the music clip for these. Snap and spread act on the OTHER selected
              clips and retime them to whole beats.
            </p>
          </Section>
          <Section title="Smart cut">
            <button className="btn sm block" disabled={!!beatJob} onClick={async () => {
              setBeatJob('smart');
              try { await smartCut(clip.id); } finally { setBeatJob(''); }
            }}>{beatJob === 'smart' ? 'Analysing…' : 'Remove quiet gaps and close up'}</button>
            <p className="small faint">
              Finds gaps below −38 dB longer than 0.28 s, keeps a 60 ms breath around
              speech, then ripple-deletes the rest. Works on forward clips.
            </p>
          </Section>
        </div>
      ) : (
        <EmptyHint icon={<IconWave />}>Select an audio or video clip to adjust its sound.</EmptyHint>
      )}

      <div className="panel-section">
        <div className="panel-label"><IconMusic style={{ width: 13, height: 13, verticalAlign: -2 }} /> Sound library</div>
        <p className="small faint">
          Synthesized in the app — no downloads, no licence. Loops are generated at the
          tempo below so they line up with beat markers.
        </p>
        <InspRow label="Tempo">
          <input className="input" type="number" min={40} max={220} step={1} value={libBpm}
            onChange={(e) => setLibBpm(Math.max(40, Math.min(220, Number(e.target.value) || 100)))} />
        </InspRow>
        {(['Transition', 'Impact', 'Interface', 'Loop'] as SfxCategory[]).map((cat) => (
          <Section key={cat} title={cat} defaultOpen={cat === 'Transition'}>
            <div className="sfx-grid">
              {SFX_LIBRARY.filter((x) => x.category === cat).map((x) => (
                <button key={x.id} className="btn sm sfx-item" disabled={adding === x.id}
                  title={x.hint}
                  onClick={async () => {
                    setAdding(x.id);
                    try { await addLibrarySound(x.id, libBpm); } finally { setAdding(''); }
                  }}>
                  <span className="sfx-name">{adding === x.id ? 'Generating…' : x.name}</span>
                  <span className="sfx-dur">{sfxDuration(x.id, libBpm).toFixed(1)}s</span>
                </button>
              ))}
            </div>
          </Section>
        ))}
      </div>

      {/* Track mix lives here rather than in the track head so the timeline
          keeps its one-row layout on phones. */}
      <div className="panel-section">
        <div className="panel-label">Track mix</div>
        <Section title="Solo &amp; ducking" defaultOpen>
          {mixTracks.map((t) => {
            const audible = isAudible(t, tracks);
            return (
              <div key={t.id} className="mix-row">
                <span className="mix-name" title={t.name}>{t.name}</span>
                <button
                  className={`chip ${t.solo ? 'active' : ''}`}
                  onClick={() => toggleTrack(t.id, 'solo')}
                  aria-pressed={t.solo}
                  title="Solo — hear only soloed tracks"
                >S</button>
                <button
                  className={`chip ${t.duck ? 'active' : ''}`}
                  onClick={() => toggleTrack(t.id, 'duck')}
                  aria-pressed={t.duck}
                  title="Duck — dip this track while other tracks have sound"
                >D</button>
                {!audible && <span className="small faint mix-off">silent</span>}
              </div>
            );
          })}
          <InspRow label="Duck by">
            <Slider value={duckDb} min={-24} max={0} step={1}
              onChange={(v) => setSettings({ duckDb: Math.round(v) })}
              format={(v) => `${v}dB`} />
          </InspRow>
          <p className="small faint">
            Mark a music bed <b>D</b> and it dips under your other tracks automatically —
            in the preview and in the export.
          </p>
        </Section>
      </div>
    </div>
  );
}
