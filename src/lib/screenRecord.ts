/**
 * Screen / camera / microphone capture — the "Record" feature found in CapCut,
 * OBS-style editors and QuickTime. Everything runs locally in the browser via
 * getDisplayMedia / getUserMedia + MediaRecorder; nothing is uploaded. The
 * captured Blob is handed back so the caller can import it as a normal asset
 * (decode → timeline clip), keeping the local-first promise intact.
 *
 * Honest limits: recording is real-time (no offline render), and the muxed
 * container is whatever MediaRecorder supports in the running browser
 * (usually WebM/VP9 or MP4/H.264). We pick the best supported type and report
 * it, rather than claiming a fixed codec.
 */

export type RecordSource = 'screen' | 'camera';

export interface RecordOptions {
  source: RecordSource;
  /** Mix the microphone into the recording. */
  mic: boolean;
  /** For screen capture, also capture the tab/system audio if offered. */
  systemAudio: boolean;
  /** Target frame rate hint (browser may clamp). */
  fps: number;
  onTick?: (seconds: number) => void;
}

export interface Recorder {
  stop: () => void;
  /** Resolves with the finished recording when stop() is called. */
  done: Promise<{ blob: Blob; mime: string; seconds: number }>;
  /** Live preview stream (for a PiP monitor), or null. */
  preview: MediaStream | null;
}

/** Best supported MediaRecorder mime, preferring high-quality video. */
export function pickRecorderMime(): string {
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  for (const c of candidates) {
    try { if (MediaRecorder.isTypeSupported(c)) return c; } catch { /* ignore */ }
  }
  return '';
}

export function canRecord(): boolean {
  return typeof navigator !== 'undefined'
    && !!navigator.mediaDevices
    && typeof MediaRecorder !== 'undefined';
}

export function canRecordScreen(): boolean {
  return canRecord() && typeof navigator.mediaDevices.getDisplayMedia === 'function';
}

/**
 * Start a recording session. Throws if the user cancels the picker or the
 * browser denies permission; callers should surface the message as a toast.
 */
export async function startRecording(opts: RecordOptions): Promise<Recorder> {
  if (!canRecord()) throw new Error('Recording is not supported in this browser.');
  let stream: MediaStream;
  if (opts.source === 'screen') {
    if (!canRecordScreen()) throw new Error('Screen capture is not supported here.');
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: opts.fps },
      audio: opts.systemAudio,
    });
  } else {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { frameRate: opts.fps, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: opts.mic,
    });
  }

  // Optionally mix the microphone into a screen capture.
  if (opts.source === 'screen' && opts.mic) {
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      for (const s of [stream, micStream]) {
        if (s.getAudioTracks().length) ctx.createMediaStreamSource(s).connect(dest);
      }
      for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    } catch { /* mic denied — record video only */ }
  }

  const mime = pickRecorderMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
  const chunks: BlobPart[] = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };

  const started = performance.now();
  let tick: ReturnType<typeof setInterval> | null = null;
  if (opts.onTick) tick = setInterval(() => opts.onTick!((performance.now() - started) / 1000), 250);

  const done = new Promise<{ blob: Blob; mime: string; seconds: number }>((resolve, reject) => {
    rec.onstop = () => {
      if (tick) clearInterval(tick);
      const seconds = (performance.now() - started) / 1000;
      const type = rec.mimeType || mime || 'video/webm';
      // Stop every track so the camera light / capture indicator turns off.
      stream.getTracks().forEach((t) => t.stop());
      resolve({ blob: new Blob(chunks, { type }), mime: type, seconds });
    };
    rec.onerror = () => { if (tick) clearInterval(tick); reject(new Error('Recording failed.')); };
  });

  // If the user ends the share from the browser's own UI, stop cleanly.
  stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (rec.state !== 'inactive') rec.stop(); });

  rec.start(1000);
  return {
    preview: stream,
    stop: () => { if (rec.state !== 'inactive') rec.stop(); },
    done,
  };
}

/** Suggested file extension for a recorded mime type. */
export function recordExtension(mime: string): string {
  return mime.includes('mp4') ? 'mp4' : 'webm';
}
