/**
 * Project import/export. A `.lemonit` file is a ZIP containing project.json
 * (timeline + asset metadata) and the original media files. Projects also
 * autosave to IndexedDB; this format is for backup / moving between devices.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { Asset, Project } from '../types';
import { getMediaBlob, getMediaURL } from './media';
import { putMedia } from '../db';
import { putLut, getLut } from '../db-lut';
import { useStore } from '../state/store';
import { uid, downloadBlob } from '../lib/utils';
import { srtTime } from '../lib/defaults';
import { migrateMarkers } from '../lib/markers';
import { extForAsset } from './exportGraph';

export async function exportProjectFile(withMedia: boolean): Promise<Blob> {
  const { project, assets } = useStore.getState();
  const files: Record<string, Uint8Array> = {};
  const manifest = {
    format: 'lemonit',
    version: 1,
    project,
    assets: Object.values(assets).map((a) => ({ ...a, file: withMedia ? `media/${a.id}.${extForAsset(a)}` : null })),
  };
  files['project.json'] = strToU8(JSON.stringify(manifest, null, 2));
  if (withMedia) {
    for (const a of Object.values(assets)) {
      if (a.kind === 'lut') {
        const lut = await getLut(a.id);
        if (lut) {
          const lines = [`LUT_3D_SIZE ${lut.size}`];
          for (let i = 0; i < lut.data.length; i += 3) {
            lines.push(`${lut.data[i]} ${lut.data[i + 1]} ${lut.data[i + 2]}`);
          }
          files[`media/${a.id}.cube`] = strToU8(lines.join('\n'));
        }
        continue;
      }
      try {
        const blob = await getMediaBlob(a.id);
        files[`media/${a.id}.${extForAsset(a)}`] = new Uint8Array(await blob.arrayBuffer());
      } catch { /* missing media is skipped */ }
    }
  }
  const zipped = zipSync(files, { level: 0 }); // media is already compressed
  return new Blob([zipped], { type: 'application/zip' });
}

export async function importProjectFile(file: File): Promise<void> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(buf);
  } catch {
    throw new Error('Not a valid .lemonit project file');
  }
  const jsonEntry = entries['project.json'];
  if (!jsonEntry) throw new Error('Project file is missing project.json');
  const manifest = JSON.parse(strFromU8(jsonEntry)) as {
    project: Project;
    assets: (Asset & { file: string | null })[];
  };
  if (!manifest.project?.tracks) throw new Error('Invalid project data');
  // Older .lemonit files stored markers as bare numbers; lift them now so the
  // in-memory model only ever sees the current shape.
  manifest.project.markers = migrateMarkers(manifest.project.markers);

  const { loadProjectData, toast } = useStore.getState();
  // Remap ids to avoid collisions with existing library assets.
  const idMap = new Map<string, string>();
  const newAssets: Asset[] = [];
  for (const a of manifest.assets) {
    const newId = uid('asset');
    idMap.set(a.id, newId);
    const { file: filePath, ...rest } = a;
    const asset: Asset = { ...rest, id: newId };
    if (filePath && entries[filePath]) {
      const mime = a.mime || 'application/octet-stream';
      await putMedia(newId, new Blob([entries[filePath] as unknown as BlobPart], { type: mime }));
      if (a.kind === 'lut') {
        const { parseCube } = await import('./media');
        const cube = parseCube(strFromU8(entries[filePath]));
        if (cube) await putLut(newId, cube);
      }
    }
    newAssets.push(asset);
  }
  const project = manifest.project;
  project.id = uid('proj');
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.assetId && idMap.has(clip.assetId)) clip.assetId = idMap.get(clip.assetId)!;
      if (clip.color.lutId && idMap.has(clip.color.lutId)) clip.color.lutId = idMap.get(clip.color.lutId)!;
    }
  }
  loadProjectData(project, newAssets);
  // warm object URLs
  for (const a of newAssets) { if (a.kind !== 'lut') void getMediaURL(a.id); }
  toast(`Opened "${project.name}"`, 'success');
}

/** Export captions as an SRT file. */
export function downloadSRT(captions: { start: number; end: number; text: string }[], filename: string) {
  const body = captions.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
  const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
  downloadBlob(blob, filename);
}
