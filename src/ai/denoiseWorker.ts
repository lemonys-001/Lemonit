/**
 * RNNoise noise suppression worker. Processes 48 kHz mono audio in 480-sample
 * frames through the bundled RNNoise wasm (no model download required).
 */
import { createRNNWasmModule } from '@jitsi/rnnoise-wasm';
import rnnoiseWasmUrl from '@jitsi/rnnoise-wasm/dist/rnnoise.wasm?url';

const post = (m: Record<string, unknown>, transfer?: Transferable[]) =>
  (self as unknown as Worker).postMessage(m, transfer ?? []);

let modulePromise: Promise<Record<string, unknown>> | null = null;
function getModule() {
  if (!modulePromise) {
    modulePromise = createRNNWasmModule({ locateFile: () => rnnoiseWasmUrl }) as Promise<Record<string, unknown>>;
  }
  return modulePromise;
}

const FRAME = 480;

self.onmessage = async (e: MessageEvent) => {
  const { id, samples, sampleRate } = e.data as { id: number; samples: Float32Array; sampleRate: number };
  try {
    const mod = await getModule();
    post({ id, type: 'progress', progress: 0.1 });
    const create = mod._rnnoise_create as () => number;
    const destroy = mod._rnnoise_destroy as (s: number) => void;
    const process = mod._rnnoise_process_frame as (s: number, inp: number, out: number) => number;
    const malloc = mod._malloc as (n: number) => number;
    const free = mod._free as (p: number) => void;
    const heap = mod.HEAPF32 as Float32Array;

    // Resample to 48 kHz if needed (linear interpolation; RNNoise requires 48k).
    let input = samples;
    if (sampleRate !== 48000) {
      const ratio = 48000 / sampleRate;
      const outLen = Math.floor(samples.length * ratio);
      const resampled = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const pos = i / ratio;
        const i0 = Math.floor(pos);
        const frac = pos - i0;
        const a = samples[i0] ?? 0;
        const b = samples[i0 + 1] ?? a;
        resampled[i] = a + (b - a) * frac;
      }
      input = resampled;
    }

    const state = create();
    const inPtr = malloc(FRAME * 4);
    const outPtr = malloc(FRAME * 4);
    const output = new Float32Array(input.length);
    const total = Math.ceil(input.length / FRAME);
    for (let f = 0; f < total; f++) {
      const off = f * FRAME;
      const count = Math.min(FRAME, input.length - off);
      // RNNoise expects int16-scaled floats
      for (let i = 0; i < FRAME; i++) {
        heap[inPtr / 4 + i] = i < count ? input[off + i] * 32767 : 0;
      }
      process(state, inPtr, outPtr);
      for (let i = 0; i < count; i++) {
        output[off + i] = heap[outPtr / 4 + i] / 32767;
      }
      if (f % 50 === 0) post({ id, type: 'progress', progress: 0.1 + (f / total) * 0.85 });
    }
    free(inPtr); free(outPtr); destroy(state);
    post({ id, type: 'result', result: { samples: output, sampleRate: 48000 } }, [output.buffer]);
  } catch (err) {
    post({ id, type: 'error', error: (err as Error).message || String(err) });
  }
};
