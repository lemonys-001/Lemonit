/**
 * Record panel — capture the screen or camera (+ mic / system audio) straight
 * into the media library. Local-only: MediaRecorder produces a Blob that is
 * imported as a normal asset and can be dropped on the timeline. Mirrors the
 * "Record" workflow in CapCut / QuickTime / OBS-style editors.
 */
import { useEffect, useRef, useState } from 'react';
import { Modal, Toggle, Segmented, Field } from './ui';
import { IconVideo, IconPhoto, IconStop, IconMic } from './Icons';
import { useStore } from '../state/store';
import { importFiles } from '../engine/media';
import { addAssetToTimeline } from '../lib/actions';
import {
  startRecording, canRecord, canRecordScreen, recordExtension,
  type Recorder, type RecordSource,
} from '../lib/screenRecord';
import { errorMessage, formatDuration } from '../lib/utils';

export function RecordPanel({ onClose }: { onClose: () => void }) {
  const toast = useStore((s) => s.toast);
  const [source, setSource] = useState<RecordSource>('screen');
  const [mic, setMic] = useState(false);
  const [systemAudio, setSystemAudio] = useState(true);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const recRef = useRef<Recorder | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const supported = canRecord();
  const screenOk = canRecordScreen();

  useEffect(() => () => { recRef.current?.stop(); }, []);

  const begin = async () => {
    setBusy(true);
    try {
      const rec = await startRecording({
        source, mic, systemAudio, fps: 30,
        onTick: (s) => setSeconds(s),
      });
      recRef.current = rec;
      if (videoRef.current && rec.preview) {
        videoRef.current.srcObject = rec.preview;
        void videoRef.current.play().catch(() => { /* autoplay blocked */ });
      }
      setRecording(true);
      setSeconds(0);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    const rec = recRef.current;
    if (!rec) return;
    setBusy(true);
    rec.stop();
    try {
      const { blob, mime, seconds: dur } = await rec.done;
      const name = `${source === 'screen' ? 'Screen' : 'Camera'} recording ${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}.${recordExtension(mime)}`;
      const file = new File([blob], name, { type: mime });
      const { added, errors } = await importFiles([file]);
      if (added[0]) {
        addAssetToTimeline(added[0]);
        toast(`Recorded ${formatDuration(dur)} — added to the timeline`, 'success');
      } else {
        toast(errors[0] ?? 'Recording could not be imported', 'error');
      }
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      recRef.current = null;
      setRecording(false);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Record"
      onClose={() => { recRef.current?.stop(); onClose(); }}
      footer={
        recording ? (
          <button className="btn danger" onClick={() => void finish()} disabled={busy}>
            <IconStop style={{ width: 15, height: 15 }} /> Stop &amp; import ({formatDuration(seconds)})
          </button>
        ) : (
          <button className="btn primary" onClick={() => void begin()} disabled={!supported || busy || (source === 'screen' && !screenOk)}>
            <span className="rec-dot" /> Start recording
          </button>
        )
      }
    >
      {!supported && (
        <div className="warn-box">Recording needs a browser with MediaRecorder (Chrome, Edge, Firefox). It is not available here.</div>
      )}
      {supported && (
        <>
          <Field label="Source">
            <Segmented
              value={source}
              onChange={(v) => setSource(v)}
              options={[
                { value: 'screen', label: 'Screen' },
                { value: 'camera', label: 'Camera' },
              ]}
            />
          </Field>
          {source === 'screen' && !screenOk && (
            <div className="small faint" style={{ marginBottom: 'var(--sp-2)' }}>Screen capture is not supported in this browser — use Camera instead.</div>
          )}
          <div className="insp-row"><span>Microphone</span><Toggle on={mic} onChange={setMic} label="Record microphone" /></div>
          {source === 'screen' && (
            <div className="insp-row"><span>System / tab audio</span><Toggle on={systemAudio} onChange={setSystemAudio} label="Capture system audio" /></div>
          )}
          <div className="record-preview">
            <video ref={videoRef} muted playsInline autoPlay />
            {!recording && (
              <div className="record-placeholder">
                {source === 'screen' ? <IconVideo /> : <IconPhoto />}
                <span className="small faint">{source === 'screen' ? 'Pick a screen, window or tab to capture' : 'Your camera preview appears here'}</span>
              </div>
            )}
            {recording && <span className="record-live"><span className="rec-dot" /> REC {formatDuration(seconds)}</span>}
          </div>
          <p className="small faint" style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-1)' }}>
            <IconMic style={{ width: 13, height: 13 }} /> Captured locally — nothing is uploaded. The clip is added to your library and timeline when you stop.
          </p>
        </>
      )}
    </Modal>
  );
}
