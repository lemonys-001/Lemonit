/** Catalog of on-device AI models. Weights download once and are cached by
 *  the browser (Cache API + service worker) so they work fully offline. */
import type { AIModelInfo } from '../types';

export const AI_MODELS: AIModelInfo[] = [
  {
    id: 'whisper',
    label: 'Auto Captions (Whisper)',
    description: 'Speech-to-text with timestamps. Multilingual, runs entirely on-device.',
    sizeMB: 42,
    kind: 'captions',
    variants: [
      { id: 'onnx-community/whisper-tiny', label: 'Tiny · fast (~42 MB)', sizeMB: 42 },
      { id: 'onnx-community/whisper-base', label: 'Base · better (~75 MB)', sizeMB: 75 },
    ],
  },
  {
    id: 'modnet',
    label: 'Background Removal (MODNet)',
    description: 'Portrait / person matting without a green screen.',
    sizeMB: 25,
    kind: 'matting',
    variants: [
      { id: 'Xenova/modnet', label: 'MODNet · balanced (~25 MB)', sizeMB: 25 },
    ],
  },
  {
    id: 'speecht5',
    label: 'Text-to-Speech (SpeechT5)',
    description: 'Generate natural voiceovers locally from text.',
    sizeMB: 45,
    kind: 'tts',
    variants: [
      { id: 'Xenova/speecht5_tts', label: 'SpeechT5 · quantized (~45 MB)', sizeMB: 45 },
    ],
  },
  {
    id: 'rnnoise',
    label: 'Noise Suppression (RNNoise)',
    description: 'Recurrent neural network denoiser. Bundled with the app — no download.',
    sizeMB: 0.3,
    kind: 'denoise',
    variants: [{ id: 'rnnoise', label: 'RNNoise · bundled', sizeMB: 0.3 }],
  },
];

const VARIANT_KEY = 'lemonit-model-variants';

export function getVariant(modelId: string): string {
  try {
    const map = JSON.parse(localStorage.getItem(VARIANT_KEY) || '{}');
    const model = AI_MODELS.find((m) => m.id === modelId);
    return map[modelId] || model?.variants[0].id || '';
  } catch {
    return AI_MODELS.find((m) => m.id === modelId)?.variants[0].id ?? '';
  }
}

export function setVariant(modelId: string, variantId: string) {
  let map: Record<string, string> = {};
  try { map = JSON.parse(localStorage.getItem(VARIANT_KEY) || '{}'); } catch { /* noop */ }
  map[modelId] = variantId;
  localStorage.setItem(VARIANT_KEY, JSON.stringify(map));
}

/** Cache API helpers for the model manager. */
export async function modelCacheUsage(): Promise<{ entries: number; bytes: number }> {
  if (!('caches' in window)) return { entries: 0, bytes: 0 };
  const names = await caches.keys();
  let entries = 0, bytes = 0;
  for (const name of names) {
    if (!/transformers|ai-models|onnx|huggingface/i.test(name)) continue;
    const cache = await caches.open(name);
    const keys = await cache.keys();
    entries += keys.length;
    for (const req of keys) {
      const res = await cache.match(req);
      if (res) {
        const len = res.headers.get('content-length');
        bytes += len ? parseInt(len, 10) : (await res.clone().blob()).size;
      }
    }
  }
  return { entries, bytes };
}

export async function deleteModelCache(modelId: string): Promise<void> {
  if (!('caches' in window)) return;
  const model = AI_MODELS.find((m) => m.id === modelId);
  const needles = (model?.variants ?? []).map((v) => v.id.split('/')[1]?.toLowerCase() ?? '').filter(Boolean);
  const names = await caches.keys();
  for (const name of names) {
    if (!/transformers|ai-models|onnx|huggingface/i.test(name)) continue;
    const cache = await caches.open(name);
    const keys = await cache.keys();
    for (const req of keys) {
      const url = req.url.toLowerCase();
      if (needles.some((nd) => url.includes(nd)) || url.includes(modelId)) {
        await cache.delete(req);
      }
    }
  }
}

export const WHISPER_LANGUAGES = [
  { code: '', label: 'Auto-detect' },
  { code: 'english', label: 'English' },
  { code: 'spanish', label: 'Spanish' },
  { code: 'french', label: 'French' },
  { code: 'german', label: 'German' },
  { code: 'italian', label: 'Italian' },
  { code: 'portuguese', label: 'Portuguese' },
  { code: 'dutch', label: 'Dutch' },
  { code: 'russian', label: 'Russian' },
  { code: 'chinese', label: 'Chinese' },
  { code: 'japanese', label: 'Japanese' },
  { code: 'korean', label: 'Korean' },
  { code: 'arabic', label: 'Arabic' },
  { code: 'hindi', label: 'Hindi' },
  { code: 'turkish', label: 'Turkish' },
  { code: 'polish', label: 'Polish' },
  { code: 'ukrainian', label: 'Ukrainian' },
  { code: 'vietnamese', label: 'Vietnamese' },
  { code: 'indonesian', label: 'Indonesian' },
  { code: 'thai', label: 'Thai' },
];
