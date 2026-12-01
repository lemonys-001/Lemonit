/**
 * AI provenance labelling.
 *
 * Lemonit runs every model on-device. When a clip or asset was produced or
 * altered by a model, that fact is recorded in the project and written into the
 * exported file's own metadata, so the disclosure travels with the media rather
 * than living only in our UI.
 *
 * This is a plain, readable manifest — not a C2PA signature. It is honest about
 * what it is: a claim by the editing software, not cryptographic proof.
 */
import type { Asset, Clip, Project } from '../types';
import { jpegWithComment, pngInfo, pngWithText } from './imageBytes';

export interface AiUsage {
  /** What the model did. */
  feature: 'captions' | 'matting' | 'tts' | 'denoise' | 'upscale' | 'auto-color' | 'auto-reframe' | 'stabilize' | 'tracking' | 'scene-detect' | 'sfx' | 'auto-enhance';
  model?: string;
  license?: string;
  at: number;
}

export const MODEL_LICENSES: Record<string, { name: string; license: string; source: string }> = {
  whisper: { name: 'Whisper (openai/whisper via ONNX Community)', license: 'MIT', source: 'https://huggingface.co/onnx-community' },
  modnet: { name: 'MODNet', license: 'Apache-2.0', source: 'https://huggingface.co/Xenova/modnet' },
  speecht5: { name: 'SpeechT5', license: 'MIT', source: 'https://huggingface.co/Xenova/speecht5_tts' },
  rnnoise: { name: 'RNNoise', license: 'BSD-3-Clause', source: 'https://github.com/xiph/rnnoise' },
};

export const FEATURE_LABELS: Record<AiUsage['feature'], string> = {
  captions: 'Speech-to-text captions',
  matting: 'AI background removal',
  tts: 'AI text-to-speech voiceover',
  denoise: 'AI noise suppression',
  upscale: 'AI upscale / enhancement',
  'auto-color': 'AI auto colour',
  'auto-reframe': 'AI auto reframe',
  stabilize: 'AI stabilisation',
  tracking: 'AI object tracking',
  'scene-detect': 'AI scene detection',
  sfx: 'Synthesised sound effect',
  'auto-enhance': 'AI photo auto-enhance',
};

export interface Provenance {
  generator: string;
  generatorVersion: string;
  createdAt: string;
  /** True when any AI feature touched this export. */
  aiGenerated: boolean;
  /** True when a human also edited the timeline (always true in Lemonit). */
  humanEdited: true;
  features: { feature: string; label: string; model?: string; license?: string; count: number }[];
  note: string;
}

export const PROVENANCE_NOTE =
  'Contains material produced or modified by on-device AI models. ' +
  'This is a software declaration, not a cryptographic signature.';

/** Every AI usage recorded on clips and assets in this project. */
export function collectUsage(project: Project, assets: Record<string, Asset>): AiUsage[] {
  const out: AiUsage[] = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.ai?.length) out.push(...clip.ai);
      const asset = clip.assetId ? assets[clip.assetId] : null;
      if (asset?.ai?.length) out.push(...asset.ai);
    }
  }
  for (const asset of Object.values(assets)) {
    if (asset.ai?.length && !project.tracks.some((t) => t.clips.some((c) => c.assetId === asset.id))) continue;
  }
  return out;
}

export function buildProvenance(project: Project, assets: Record<string, Asset>, version: string): Provenance {
  const usage = collectUsage(project, assets);
  const byFeature = new Map<string, { model?: string; license?: string; count: number }>();
  for (const u of usage) {
    const entry = byFeature.get(u.feature) ?? { model: u.model, license: u.license, count: 0 };
    entry.count++;
    if (u.model && !entry.model) { entry.model = u.model; entry.license = u.license ?? MODEL_LICENSES[u.model]?.license; }
    byFeature.set(u.feature, entry);
  }
  return {
    generator: 'Lemonit',
    generatorVersion: version,
    createdAt: new Date().toISOString(),
    aiGenerated: usage.length > 0,
    humanEdited: true,
    features: [...byFeature.entries()].map(([feature, v]) => ({
      feature, label: FEATURE_LABELS[feature as AiUsage['feature']] ?? feature,
      model: v.model, license: v.license, count: v.count,
    })),
    note: PROVENANCE_NOTE,
  };
}

/** Compact single-line form for metadata fields with size limits. */
export function provenanceLine(p: Provenance): string {
  const parts = [
    `generator=Lemonit/${p.generatorVersion}`,
    `ai-generated=${p.aiGenerated}`,
    `human-edited=true`,
    `created=${p.createdAt}`,
  ];
  if (p.features.length) {
    parts.push(`features=${p.features.map((f) => `${f.feature}x${f.count}${f.model ? `(${f.model})` : ''}`).join(',')}`);
  }
  return parts.join('; ');
}

/**
 * Write the manifest into a PNG or JPEG. Other containers get a sidecar entry
 * in the export (see exportExtras) because MP4 box surgery is not worth the
 * risk of producing an unplayable file.
 */
export async function labelImageBlob(blob: Blob, p: Provenance): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const line = provenanceLine(p);
  if (pngInfo(bytes)) {
    const out = pngWithText(bytes, 'Lemonit-AI-Provenance', JSON.stringify(p));
    return new Blob([out.slice().buffer as ArrayBuffer], { type: 'image/png' });
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const out = jpegWithComment(bytes, `Lemonit-AI-Provenance: ${line}`);
    return new Blob([out.slice().buffer as ArrayBuffer], { type: 'image/jpeg' });
  }
  return blob;
}

/** A sidecar JSON file for containers we do not rewrite. */
export function provenanceSidecar(p: Provenance, baseName: string): { name: string; data: Uint8Array } {
  return {
    name: `${baseName}.provenance.json`,
    data: new TextEncoder().encode(JSON.stringify(p, null, 2)),
  };
}

/** Mark a clip as AI-touched. Returns the array to assign to `clip.ai`. */
export function withUsage(existing: AiUsage[] | undefined, feature: AiUsage['feature'], model?: string): AiUsage[] {
  const license = model ? MODEL_LICENSES[model]?.license : undefined;
  return [...(existing ?? []), { feature, model, license, at: Date.now() }];
}

export function clipHasAI(clip: Clip): boolean {
  return !!clip.ai?.length;
}
