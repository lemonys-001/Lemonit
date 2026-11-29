/**
 * Copies the FFmpeg.wasm runtime (class worker + single-thread core) from
 * node_modules into public/ffmpeg so the app is fully self-hosted:
 *  - no CDN dependency, works offline after first load
 *  - no Cross-Origin-Isolation headers required (single-thread core)
 */
import { cpSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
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

// 2. The single-thread core (ffmpeg-core.js + ffmpeg-core.wasm ~31 MB)
const coreSrc = join(root, 'node_modules', '@ffmpeg', 'core', 'dist', 'umd');
const coreDst = join(pub, 'core');
mkdirSync(coreDst, { recursive: true });
for (const f of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
  const src = join(coreSrc, f);
  if (existsSync(src)) cpSync(src, join(coreDst, f));
}

let total = 0;
for (const d of [esmDst, coreDst])
  for (const f of readdirSync(d)) total += statSync(join(d, f)).size;
console.log(`[copy-ffmpeg] self-hosted runtime ready (${(total / 1e6).toFixed(1)} MB)`);
