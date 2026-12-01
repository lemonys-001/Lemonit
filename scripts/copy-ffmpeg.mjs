/**
 * Copies the FFmpeg.wasm runtime (class worker + single-thread core) from
 * node_modules into public/ffmpeg so the app is fully self-hosted:
 *  - no CDN dependency, works offline after first load
 *  - no Cross-Origin-Isolation headers required (single-thread core)
 */
import { cpSync, mkdirSync, readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const pub = join(root, 'public', 'ffmpeg');
mkdirSync(pub, { recursive: true });

// 1. The @ffmpeg/ffmpeg ESM class-worker (worker.js imports ./const.js etc.)
const esmSrc = join(root, 'node_modules', '@ffmpeg', 'ffmpeg', 'dist', 'esm');
const esmDst = join(pub, 'esm');
mkdirSync(esmDst, { recursive: true });
for (const f of readdirSync(esmSrc)) {
  if (f.endsWith('.js')) cpSync(join(esmSrc, f), join(esmDst, f));
}

// 2. The single-thread core (ffmpeg-core.js + ffmpeg-core.wasm ~31 MB).
//
// MUST be the ESM build. @ffmpeg/ffmpeg creates its class worker with
// { type: 'module' }, where importScripts() does not exist, so worker.js falls
// back to `(await import(coreURL)).default`. The UMD build has no default
// export, so self.createFFmpegCore stayed undefined and every FFmpeg export
// died with ERROR_IMPORT_FAILURE ("failed to import ffmpeg-core.js").
const coreSrc = join(root, 'node_modules', '@ffmpeg', 'core', 'dist', 'esm');
const coreDst = join(pub, 'core');
mkdirSync(coreDst, { recursive: true });
for (const f of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
  const src = join(coreSrc, f);
  if (existsSync(src)) cpSync(src, join(coreDst, f));
}

// Guard the invariant: a UMD core here silently breaks every FFmpeg export.
const coreJs = readFileSync(join(coreDst, 'ffmpeg-core.js'), 'utf8');
if (!/export default createFFmpegCore/.test(coreJs) || !coreJs.includes('import.meta.url')) {
  console.error('[copy-ffmpeg] ERROR: ffmpeg-core.js is not the ESM build.');
  console.error('[copy-ffmpeg] The module worker needs `export default createFFmpegCore`.');
  process.exit(1);
}

let total = 0;
for (const d of [esmDst, coreDst])
  for (const f of readdirSync(d)) total += statSync(join(d, f)).size;
console.log(`[copy-ffmpeg] self-hosted runtime ready (${(total / 1e6).toFixed(1)} MB)`);
