/**
 * Main-thread RPC client for the AI worker. One shared worker; requests are
 * matched by id and progress is routed to the caller's callback.
 */
export interface CaptionChunk { start: number; end: number; text: string }

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (p: number) => void;
};

class AIClient {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;

  private ensure(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent) => {
        const { id, type, result, error, progress, message } = e.data;
        if (type === 'log') { console.info('[ai]', message); return; }
        const p = this.pending.get(id);
        if (!p) return;
        if (type === 'progress') { p.onProgress?.(progress); return; }
        this.pending.delete(id);
        if (type === 'error') p.reject(new Error(error));
        else p.resolve(result);
      };
      this.worker.onerror = (e) => {
        for (const p of this.pending.values()) p.reject(new Error(e.message || 'AI worker crashed'));
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  private call<T>(type: string, payload: Record<string, unknown>, onProgress?: (p: number) => void, transfer?: Transferable[]): Promise<T> {
    const worker = this.ensure();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      worker.postMessage({ id, type, ...payload }, transfer ?? []);
    });
  }

  transcribe(audio: Float32Array, model: string, language: string | undefined, onProgress?: (p: number) => void): Promise<{ text: string; chunks: CaptionChunk[] }> {
    const copy = audio.slice();
    return this.call('transcribe', { audio: copy, model, language }, onProgress, [copy.buffer]);
  }

  matte(rgba: Uint8Array, width: number, height: number, model: string, onProgress?: (p: number) => void): Promise<{ alpha: Uint8Array; width: number; height: number }> {
    const copy = rgba.slice();
    return this.call('matte', { rgba: copy, width, height, model }, onProgress, [copy.buffer]);
  }

  tts(text: string, model: string, speakerUrl: string, onProgress?: (p: number) => void): Promise<{ audio: Float32Array; sampling_rate: number }> {
    return this.call('tts', { text, model, speakerUrl }, onProgress);
  }

  load(kind: string, model: string, onProgress?: (p: number) => void): Promise<{ ready: boolean; device: string }> {
    return this.call('load', { kind, model }, onProgress);
  }

  device(): Promise<{ webgpu: boolean }> {
    return this.call('device', {});
  }

  unload(): Promise<{ ok: boolean }> {
    return this.call('unload', {});
  }

  terminate() {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error('AI worker terminated'));
    this.pending.clear();
  }
}

export const aiClient = new AIClient();

export const SPEAKER_URL =
  'https://huggingface.co/datasets/Xenova/cmu-arctic-xvectors-extracted/resolve/main/cmu_us_slt_arctic-wav-arctic_a0001.bin';

/** Decode + resample any media's audio to 16 kHz mono for Whisper. */
export async function extractAudio16k(blob: Blob): Promise<Float32Array> {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const buf = await blob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(buf.slice(0));
  await ctx.close();
  const targetRate = 16000;
  const ratio = targetRate / decoded.sampleRate;
  const outLen = Math.ceil(decoded.length * ratio);
  const offline = new OfflineAudioContext(1, outLen, targetRate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
}

/** Encode a mono Float32Array as a 16-bit WAV blob. */
export function floatToWav(samples: Float32Array, sampleRate: number): Blob {
  const bytes = 44 + samples.length * 2;
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  const ws = (off: number, s: string) => { for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i); };
  ws(0, 'RIFF'); view.setUint32(4, bytes - 8, true); ws(8, 'WAVE'); ws(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); ws(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    off += 2;
  }
  return new Blob([out], { type: 'audio/wav' });
}
