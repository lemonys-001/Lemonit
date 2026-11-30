/**
 * Saving exports inside the Android app.
 *
 * Android's WebView has no download handler, so the web `<a download>` trick
 * silently does nothing there. In the native shell we write the file through
 * Capacitor's Filesystem plugin instead: into the public Documents folder
 * (visible in Files / the gallery, indexed by MediaStore), falling back to the
 * app's own external folder if public storage is unavailable.
 *
 * Data crosses the bridge as base64, so it is written in chunks to keep memory
 * bounded for large 4K exports.
 */
import { Filesystem, Directory } from '@capacitor/filesystem';

const CHUNK = 3 * 1024 * 1024; // raw bytes per bridge call (~4 MB base64)
const FOLDER = 'Lemonit';
// Path separators, Windows-reserved characters, angle brackets, control chars.
const UNSAFE = /[\\/:*?"\u003c\u003e|\u0000-\u001f]/g;

/** base64-encode a byte range without overflowing the call stack. */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) {
    binary += String.fromCharCode(...bytes.subarray(i, i + STEP));
  }
  return btoa(binary);
}

/** Strip characters Android file systems dislike. */
function safeName(name: string): string {
  return (name.replace(UNSAFE, '_').trim() || 'lemonit-export').slice(-120);
}

async function notify(text: string, kind: 'success' | 'error' | 'info') {
  // Lazy import avoids a static cycle (store -> utils -> nativeFile -> store).
  const { useStore } = await import('../state/store');
  useStore.getState().toast(text, kind);
}

/**
 * Write a blob to device storage. Resolves with a human-readable location.
 * Throws only when both the public and the app-private location fail.
 */
export async function saveBlobNative(blob: Blob, filename: string): Promise<string> {
  const path = `${FOLDER}/${safeName(filename)}`;
  const total = Math.max(1, Math.ceil(blob.size / CHUNK));

  const write = async (directory: Directory) => {
    for (let i = 0; i < total; i++) {
      const slice = blob.slice(i * CHUNK, Math.min(blob.size, (i + 1) * CHUNK));
      const data = toBase64(new Uint8Array(await slice.arrayBuffer()));
      if (i === 0) await Filesystem.writeFile({ path, data, directory, recursive: true });
      else await Filesystem.appendFile({ path, data, directory });
    }
  };

  try {
    await write(Directory.Documents);
    void notify(`Saved to Documents/${path}`, 'success');
    return `Documents/${path}`;
  } catch {
    // Public storage can be unavailable (older Android, denied permission).
    // The app's own external folder always works, and needs no permission.
    await write(Directory.External);
    void notify(`Saved to Android/data/com.lemonit.app/files/${path}`, 'info');
    return path;
  }
}
