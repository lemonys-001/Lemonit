/** Photo-project persistence in the existing IndexedDB 'kv' store (no version bump). */
import { openDB } from 'idb';
import type { PhotoEdit, PhotoExportSettings, PhotoMeta } from './types';

async function db() {
  return openDB('lemonit', 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('media')) d.createObjectStore('media');
      if (!d.objectStoreNames.contains('peaks')) d.createObjectStore('peaks');
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    },
  });
}

export interface PhotoProject {
  photos: PhotoMeta[];
  edits: Record<string, PhotoEdit>;
  activeId: string | null;
  exportSettings: PhotoExportSettings;
  savedAt: number;
}

export async function savePhotoProject(p: PhotoProject): Promise<void> {
  await (await db()).put('kv', p, 'photoProject');
}

export async function loadPhotoProject(): Promise<PhotoProject | null> {
  return (await (await db()).get('kv', 'photoProject')) ?? null;
}
