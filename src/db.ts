/**
 * IndexedDB persistence (via idb).
 *  - 'projects': project JSON + asset metadata (autosaved)
 *  - 'media':    raw media Blobs keyed by asset id (survive reloads, offline)
 *  - 'peaks':    waveform peak arrays keyed by asset id
 *  - 'kv':       misc (last project id, onboarding flags are in localStorage)
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { Asset, Project } from './types';

const DB_NAME = 'lemonit';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('media')) d.createObjectStore('media');
        if (!d.objectStoreNames.contains('peaks')) d.createObjectStore('peaks');
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      },
    });
  }
  return dbPromise;
}

export interface SavedProject {
  id: string;
  project: Project;
  assets: Asset[];
  savedAt: number;
}

export async function saveProject(project: Project, assets: Record<string, Asset>): Promise<void> {
  const d = await db();
  const rec: SavedProject = {
    id: project.id,
    project,
    assets: Object.values(assets),
    savedAt: Date.now(),
  };
  await d.put('projects', rec);
  await d.put('kv', project.id, 'lastProject');
}

export async function loadProject(id: string): Promise<SavedProject | null> {
  const d = await db();
  return (await d.get('projects', id)) ?? null;
}

export async function loadLastProject(): Promise<SavedProject | null> {
  const d = await db();
  const id = await d.get('kv', 'lastProject');
  if (!id) return null;
  return loadProject(id as string);
}

export async function listProjects(): Promise<SavedProject[]> {
  const d = await db();
  const all = (await d.getAll('projects')) as SavedProject[];
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function deleteProject(id: string): Promise<void> {
  const d = await db();
  const rec = await loadProject(id);
  await d.delete('projects', id);
  if (rec) {
    // Remove media that no other project references.
    const others = await listProjects();
    const used = new Set(others.flatMap((p) => p.assets.map((a) => a.id)));
    for (const a of rec.assets) {
      if (!used.has(a.id)) {
        await d.delete('media', a.id);
        await d.delete('peaks', a.id);
      }
    }
  }
}

export async function putMedia(id: string, blob: Blob): Promise<void> {
  const d = await db();
  await d.put('media', blob, id);
}

export async function getMedia(id: string): Promise<Blob | null> {
  const d = await db();
  return (await d.get('media', id)) ?? null;
}

export async function deleteMedia(id: string): Promise<void> {
  const d = await db();
  await d.delete('media', id);
  await d.delete('peaks', id);
}

export async function putPeaks(id: string, peaks: Float32Array): Promise<void> {
  const d = await db();
  await d.put('peaks', peaks, id);
}

export async function getPeaks(id: string): Promise<Float32Array | null> {
  const d = await db();
  return (await d.get('peaks', id)) ?? null;
}

export async function storageEstimate(): Promise<{ usage: number; quota: number }> {
  if (navigator.storage?.estimate) {
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  }
  return { usage: 0, quota: 0 };
}

/** Ask the browser to keep our data (best effort). */
export async function requestPersistence(): Promise<boolean> {
  if (navigator.storage?.persist) return navigator.storage.persist();
  return false;
}
