/** LUT storage kept separate from the main db module to avoid cycles. */
import { openDB } from 'idb';

export interface CubeLUT { size: number; data: Float32Array; title: string }

async function lutDB() {
  return openDB('lemonit', 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('media')) d.createObjectStore('media');
      if (!d.objectStoreNames.contains('peaks')) d.createObjectStore('peaks');
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    },
  });
}

export async function putLut(id: string, lut: CubeLUT): Promise<void> {
  const d = await lutDB();
  await d.put('kv', lut, `lut_${id}`);
}

export async function getLut(id: string): Promise<CubeLUT | null> {
  const d = await lutDB();
  return (await d.get('kv', `lut_${id}`)) ?? null;
}
