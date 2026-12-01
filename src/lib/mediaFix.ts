/**
 * "Check & fix" for imported footage: variable frame rate, rotation metadata,
 * HDR/wide-gamut colour, camera log curves and non-square pixels.
 *
 * The original asset is never overwritten. A corrected copy is stored as a new
 * asset and every clip that used the original is repointed at it, so the edit is
 * preserved and the user can still go back.
 */
import type { Asset } from '../types';
import { useStore } from '../state/store';
import { getMediaBlob, getMediaURL, revokeAsset } from '../engine/media';
import { normalizeVideoBlob, probeWithFFmpeg } from '../engine/mediaDecode';
import { DEFAULT_NORMALIZE, logLut, planNormalization, type NormalizeOptions } from './normalize';
import { colorKindOf, isVariableFrameRate, summarize, type LogFlavour, type MediaInfo } from './mediaInfo';
import { putMedia } from '../db';
import { putLut } from '../db-lut';
import { uid, errorMessage } from './utils';

export interface CheckResult {
  info: MediaInfo;
  issues: string[];
  summary: string;
}

export async function checkAsset(asset: Asset): Promise<CheckResult> {
  const blob = await getMediaBlob(asset.id);
  const info = await probeWithFFmpeg(blob, asset.name);
  const plan = planNormalization(info);
  const s = summarize(info);
  const issues: string[] = [];
  if (s.vfr) issues.push(`Variable frame rate (average ${info.video?.fps} vs base ${info.video?.tbr})`);
  if (s.rotation) issues.push(`Rotation metadata: ${s.rotation}°`);
  if (s.color === 'hdr10') issues.push('HDR10 (PQ) colour — will look washed out on a Rec.709 timeline');
  if (s.color === 'hlg') issues.push('HLG colour — will look flat on a Rec.709 timeline');
  if (s.color === 'bt2020') issues.push('Rec.2020 primaries');
  if (info.video?.sar && info.video.sar !== '1:1') issues.push(`Non-square pixels (${info.video.sar})`);
  if (s.bitDepth > 8) issues.push(`${s.bitDepth}-bit source`);
  return { info, issues, summary: plan.summary };
}

export interface FixResult { asset: Asset; reasons: string[] }

/**
 * Produce a corrected copy and repoint the timeline at it.
 * `log` additionally generates a CC0 .cube LUT locally and attaches it.
 */
export async function fixAsset(asset: Asset, opts: NormalizeOptions = DEFAULT_NORMALIZE): Promise<FixResult> {
  const store = useStore.getState();
  const toastId = store.toast(`Checking ${asset.name}…`, 'progress', 0);
  try {
    const blob = await getMediaBlob(asset.id);
    store.setBusy({ label: `Analysing ${asset.name}`, progress: 0.1 });
    const result = await normalizeVideoBlob(blob, asset.name, opts, (p) => {
      store.setBusy({ label: `Fixing ${asset.name}`, progress: 0.2 + p * 0.75 });
    });
    if (!result.plan.needed) {
      store.dismissToast(toastId);
      store.setBusy(null);
      store.toast(`${asset.name} needs no correction`, 'info');
      // Still record what we learned so the media card can show it.
      store.updateAsset(asset.id, { probe: {
        vfr: isVariableFrameRate(result.info), rotation: result.info.rotation,
        color: colorKindOf(result.info), bitDepth: result.info.video?.bitDepth ?? 8,
        container: result.info.container, videoCodec: result.info.video?.codec ?? '',
        audioCodec: result.info.audio?.codec ?? '',
      } });
      return { asset, reasons: [] };
    }

    const id = uid('asset');
    await putMedia(id, result.blob);
    let lutId: string | null = null;
    if (opts.log !== 'none') {
      lutId = uid('lut');
      const cube = logLut(opts.log as Exclude<LogFlavour, 'none'>);
      const size = 33;
      const data = new Float32Array(size * size * size * 3);
      const rows = cube.split('\n').filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l));
      rows.forEach((row, i) => {
        const [r, g, b] = row.split(' ').map(Number);
        data[i * 3] = r; data[i * 3 + 1] = g; data[i * 3 + 2] = b;
      });
      await putLut(lutId, { size, data, title: `Log expansion: ${opts.log}` });
      store.addAsset({
        id: lutId, name: `Log expansion (${opts.log})`, kind: 'lut', mime: 'text/plain',
        size: cube.length, duration: 0, width: size, height: size, fps: 0, hasAudio: false,
        thumb: null, proxyOf: null, createdAt: Date.now(),
        origin: { format: 'cube', label: 'Generated LUT', note: 'Generated on-device from published log curves. CC0.' },
      });
    }

    const fixed: Asset = {
      ...asset,
      id,
      name: asset.name.replace(/\.[^.]+$/, '') + ' (fixed).mp4',
      mime: 'video/mp4',
      size: result.blob.size,
      duration: result.duration || asset.duration,
      width: result.width || asset.width,
      height: result.height || asset.height,
      fps: result.fps || asset.fps,
      thumb: null,
      proxyOf: null,
      createdAt: Date.now(),
      fixedFrom: asset.id,
      probe: {
        vfr: false, rotation: 0, color: 'sdr709', bitDepth: 8,
        container: 'mov,mp4,m4a,3gp,3g2,mj2', videoCodec: 'h264', audioCodec: result.info.audio?.codec ?? '',
      },
      origin: { format: 'mp4', label: 'Auto-fixed copy', note: result.plan.reasons.join(' · ') },
    };
    store.addAsset(fixed);
    void getMediaURL(id);

    // Repoint every clip, preserving trims and effects.
    store.beginHistory();
    let touched = 0;
    for (const track of useStore.getState().project.tracks) {
      for (const clip of track.clips) {
        if (clip.assetId !== asset.id) continue;
        const patch: Record<string, unknown> = { assetId: id };
        if (lutId) patch.color = { ...clip.color, lutId };
        store.updateClip(clip.id, patch, false);
        touched++;
      }
    }
    store.setBusy(null);
    store.dismissToast(toastId);
    store.toast(
      `${asset.name}: ${result.plan.reasons.join(' · ')}${touched ? ` · ${touched} clip${touched === 1 ? '' : 's'} updated` : ''}`,
      'success', 10000,
    );
    return { asset: fixed, reasons: result.plan.reasons };
  } catch (e) {
    store.setBusy(null);
    store.dismissToast(toastId);
    store.toast(`Could not fix ${asset.name}: ${errorMessage(e)}`, 'error', 10000);
    throw e;
  }
}

/** Generate a log-expansion LUT as a standalone .cube asset, without touching video. */
export async function generateLogLut(flavour: Exclude<LogFlavour, 'none'>): Promise<string> {
  const store = useStore.getState();
  const cube = logLut(flavour);
  const id = uid('lut');
  const size = 33;
  const data = new Float32Array(size * size * size * 3);
  cube.split('\n').filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l)).forEach((row, i) => {
    const [r, g, b] = row.split(' ').map(Number);
    data[i * 3] = r; data[i * 3 + 1] = g; data[i * 3 + 2] = b;
  });
  await putLut(id, { size, data, title: `Log expansion: ${flavour}` });
  store.addAsset({
    id, name: `Log expansion (${flavour})`, kind: 'lut', mime: 'text/plain', size: cube.length,
    duration: 0, width: size, height: size, fps: 0, hasAudio: false, thumb: null, proxyOf: null,
    createdAt: Date.now(),
    origin: { format: 'cube', label: 'Generated LUT', note: 'Generated on-device from published log curves. CC0.' },
  });
  store.toast(`Added a ${flavour} expansion LUT to the library`, 'success');
  return id;
}

/** Drop the stored blob for an asset we no longer need (used by the cleaner). */
export function forgetAssetURL(id: string) {
  revokeAsset(id);
}
