/**
 * On-device AI worker. Runs Whisper (captions), MODNet (matting) and
 * SpeechT5 (TTS) via transformers.js / ONNX Runtime Web. Prefers WebGPU,
 * falls back to wasm. Model weights are cached by the browser after the
 * first download, so every feature works offline afterwards.
 */
import { pipeline, env, AutoModel, AutoProcessor, RawImage, Tensor } from '@huggingface/transformers';

env.allowLocalModels = false;
env.useBrowserCache = true;
// We are already inside a dedicated worker; don't spawn another proxy worker.
if (env.backends.onnx.wasm) env.backends.onnx.wasm.proxy = false;

/**
 * Cache-first fetch for small auxiliary assets (e.g. TTS speaker embeddings).
 * Model weights are handled by transformers' own browser cache; this covers the
 * plain fetches so they also work offline in the native APK, where there is no
 * service worker to intercept them.
 */
async function cachedFetch(url: string): Promise<Response> {
  const canCache = typeof caches !== 'undefined';
  if (canCache) {
    try {
      const cache = await caches.open('lemonit-ai-assets');
      const hit = await cache.match(url);
      if (hit) return hit;
      const res = await fetch(url);
      if (res.ok) await cache.put(url, res.clone());
      return res;
    } catch { /* fall through to network */ }
  }
  return fetch(url);
}

type Msg = { id: number; type: string; [key: string]: any };
const post = (m: Record<string, unknown>, transfer?: Transferable[]) =>
  (self as unknown as Worker).postMessage(m, transfer ?? []);

let webgpuAvailable: boolean | null = null;
async function hasWebGPU(): Promise<boolean> {
  if (webgpuAvailable !== null) return webgpuAvailable;
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) { webgpuAvailable = false; return false; }
    const adapter = await gpu.requestAdapter();
    webgpuAvailable = !!adapter;
  } catch {
    webgpuAvailable = false;
  }
  return webgpuAvailable;
}

const pipelines = new Map<string, unknown>();
const mattingModels = new Map<string, { model: unknown; processor: unknown }>();

async function getPipeline(task: string, model: string, dtype: string, onProgress?: (p: number) => void): Promise<unknown> {
  const key = `${task}:${model}:${dtype}`;
  if (pipelines.has(key)) return pipelines.get(key);
  const device = (await hasWebGPU()) ? 'webgpu' : 'wasm';
  const make = (dev: string, dt: string) =>
    pipeline(task as never, model, {
      device: dev as never,
      dtype: dt as never,
      progress_callback: (p: { status: string; progress?: number; file?: string }) => {
        if (p.status === 'progress' && typeof p.progress === 'number') onProgress?.(p.progress / 100);
      },
    });
  let pipe: unknown;
  try {
    pipe = await make(device, device === 'webgpu' ? 'fp16' : dtype);
  } catch (e) {
    if (device === 'webgpu') {
      post({ id: -1, type: 'log', message: `WebGPU init failed (${(e as Error).message}); using wasm CPU.` });
      pipe = await make('wasm', dtype);
    } else throw e;
  }
  pipelines.set(key, pipe);
  return pipe;
}

async function transcribe(msg: Msg) {
  const { id, audio, model, language } = msg;
  const pipe = (await getPipeline('automatic-speech-recognition', model, 'q8', (p) => post({ id, type: 'progress', progress: p * 0.5 }))) as
    (a: Float32Array, o: Record<string, unknown>) => Promise<{ text: string; chunks?: { timestamp: [number, number]; text: string }[] }>;
  post({ id, type: 'progress', progress: 0.5 });
  const opts: Record<string, unknown> = {
    return_timestamps: true,
    chunk_length_s: 30,
    stride_length_s: 5,
    task: 'transcribe',
  };
  if (language) opts.language = language;
  const out = await pipe(audio, opts);
  const chunks = (out.chunks ?? []).map((c) => ({
    start: c.timestamp[0] ?? 0,
    end: c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 2,
    text: c.text.trim(),
  })).filter((c) => c.text);
  post({ id, type: 'result', result: { text: out.text, chunks } });
}

async function matte(msg: Msg) {
  const { id, rgba, width, height, model } = msg;
  let entry = mattingModels.get(model);
  if (!entry) {
    const device = (await hasWebGPU()) ? 'webgpu' : 'wasm';
    const dtype = device === 'webgpu' ? 'fp32' : 'q8';
    post({ id, type: 'progress', progress: 0.1 });
    const m = await AutoModel.from_pretrained(model, {
      device: device as never, dtype: dtype as never,
      progress_callback: (p: { status: string; progress?: number }) => {
        if (p.status === 'progress' && typeof p.progress === 'number') post({ id, type: 'progress', progress: 0.1 + (p.progress / 100) * 0.6 });
      },
    });
    const proc = await AutoProcessor.from_pretrained(model);
    entry = { model: m, processor: proc };
    mattingModels.set(model, entry);
  }
  post({ id, type: 'progress', progress: 0.75 });
  const image = new RawImage(rgba, width, height, 4);
  const { pixel_values } = await (entry.processor as (i: RawImage) => Promise<{ pixel_values: Tensor }>)(image);
  const { output } = await (entry.model as (i: { input: Tensor }) => Promise<{ output: Tensor }> )({ input: pixel_values });
  // output: [1,1,H,W] matte in 0..1
  const maskTensor = (output as any)[0].mul(255).to('uint8');
  const mask = await RawImage.fromTensor(maskTensor).resize(width, height);
  const alpha = new Uint8Array(mask.data.buffer.slice(0));
  post({ id, type: 'result', result: { alpha, width, height } }, [alpha.buffer]);
}

async function tts(msg: Msg) {
  const { id, text, model, speakerUrl } = msg;
  const pipe = (await getPipeline('text-to-speech', model, 'q8', (p) => post({ id, type: 'progress', progress: p * 0.6 }))) as
    (t: string, o: Record<string, unknown>) => Promise<{ audio: Float32Array; sampling_rate: number }>;
  post({ id, type: 'progress', progress: 0.6 });
  let speaker_embeddings: Tensor | undefined;
  if (speakerUrl) {
    try {
      const res = await cachedFetch(speakerUrl);
      const buf = await res.arrayBuffer();
      speaker_embeddings = new Tensor('float32', new Float32Array(buf), [1, 512]);
    } catch { /* use default voice */ }
  }
  const out = await pipe(text, speaker_embeddings ? { speaker_embeddings } : {});
  post({ id, type: 'result', result: { audio: out.audio, sampling_rate: out.sampling_rate } });
}

async function loadModel(msg: Msg) {
  const { id, kind, model } = msg;
  if (kind === 'captions') await getPipeline('automatic-speech-recognition', model, 'q8', (p) => post({ id, type: 'progress', progress: p }));
  else if (kind === 'tts') await getPipeline('text-to-speech', model, 'q8', (p) => post({ id, type: 'progress', progress: p }));
  else if (kind === 'matting') {
    const device = (await hasWebGPU()) ? 'webgpu' : 'wasm';
    const m = await AutoModel.from_pretrained(model, {
      device: device as never, dtype: (device === 'webgpu' ? 'fp32' : 'q8') as never,
      progress_callback: (p: { status: string; progress?: number }) => {
        if (p.status === 'progress' && typeof p.progress === 'number') post({ id, type: 'progress', progress: p.progress / 100 });
      },
    });
    const proc = await AutoProcessor.from_pretrained(model);
    mattingModels.set(model, { model: m, processor: proc });
  }
  post({ id, type: 'result', result: { ready: true, device: (await hasWebGPU()) ? 'webgpu' : 'wasm' } });
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const msg = e.data;
  try {
    switch (msg.type) {
      case 'transcribe': await transcribe(msg); break;
      case 'matte': await matte(msg); break;
      case 'tts': await tts(msg); break;
      case 'load': await loadModel(msg); break;
      case 'device': post({ id: msg.id, type: 'result', result: { webgpu: await hasWebGPU() } }); break;
      case 'unload': {
        pipelines.clear();
        mattingModels.clear();
        post({ id: msg.id, type: 'result', result: { ok: true } });
        break;
      }
      default: post({ id: msg.id, type: 'error', error: `Unknown message ${msg.type}` });
    }
  } catch (err) {
    post({ id: msg.id, type: 'error', error: (err as Error).message || String(err) });
  }
};
