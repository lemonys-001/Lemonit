/**
 * Collects release assets into release-assets/:
 *   - one .zip per desktop package (symlink-preserving for macOS .app)
 *   - the raw .wasm modules (FFmpeg core, ONNX Runtime Web, RNNoise)
 *   - the self-hostable web build zip
 *   - SHA256SUMS.txt
 * Run after scripts/package-desktop.mjs. Uses the system `zip` (present on CI).
 */
import { mkdir, readdir, copyFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { TARGETS } from './package-desktop.mjs';

const require = createRequire(import.meta.url);
const VERSION = require('../package.json').version;
const ROOT = path.resolve('.');
const OUT = path.join(ROOT, 'desktop-out');
const REL = path.join(ROOT, 'release-assets');

const labelFor = (platform, arch) => TARGETS.find((t) => t.platform === platform && t.arch === arch)?.label;

async function zipDir(srcDir, destZip, { preserveSymlinks = false, contents = false } = {}) {
  const flags = ['-r', '-q', '-9'];
  if (preserveSymlinks) flags.push('-y');
  if (contents) {
    // Archive the directory's contents at the zip root (index.html at top).
    flags.push(path.resolve(destZip), '.');
    execFileSync('zip', flags, { cwd: srcDir, stdio: 'inherit' });
  } else {
    // Archive the directory itself as a single top-level folder.
    const parent = path.dirname(srcDir);
    const base = path.basename(srcDir);
    flags.push(path.resolve(destZip), base);
    execFileSync('zip', flags, { cwd: parent, stdio: 'inherit' });
  }
}

async function main() {
  await mkdir(REL, { recursive: true });
  const assets = [];

  // 1. Desktop packages
  if (existsSync(OUT)) {
    for (const dir of await readdir(OUT)) {
      const full = path.join(OUT, dir);
      if (!(await stat(full)).isDirectory()) continue;
      // dir name: Lemonit-<platform>-<arch>
      const m = dir.match(/^Lemonit-(win32|linux|darwin)-(.+)$/);
      if (!m) continue;
      const label = labelFor(m[1], m[2]) || `${m[1]}-${m[2]}`;
      const isMac = m[1] === 'darwin';
      const zipName = `Lemonit-${VERSION}-${label}.zip`;
      console.log('zipping', dir, '->', zipName);
      await zipDir(full, path.join(REL, zipName), { preserveSymlinks: isMac });
      assets.push(zipName);
    }
  }

  // 2. Raw .wasm modules (+ the FFmpeg JS glue needed to load the core wasm)
  const wasmMap = [
    { src: 'public/ffmpeg/core/ffmpeg-core.wasm', name: 'ffmpeg-core.wasm' },
    { src: 'public/ffmpeg/core/ffmpeg-core.js', name: 'ffmpeg-core.js' },
  ];
  // hashed assets in dist
  const distAssets = path.join(ROOT, 'dist', 'assets');
  if (existsSync(distAssets)) {
    for (const f of await readdir(distAssets)) {
      if (/^ort-wasm.*\.wasm$/.test(f)) wasmMap.push({ src: `dist/assets/${f}`, name: 'ort-wasm-simd-threaded.jsep.wasm' });
      if (/^rnnoise.*\.wasm$/.test(f)) wasmMap.push({ src: `dist/assets/${f}`, name: 'rnnoise.wasm' });
    }
  }
  for (const { src, name } of wasmMap) {
    const full = path.join(ROOT, src);
    if (existsSync(full)) {
      await copyFile(full, path.join(REL, name));
      assets.push(name);
      console.log('wasm asset:', name);
    }
  }

  // 3. Self-hostable web build
  if (existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    const webZip = `Lemonit-${VERSION}-web.zip`;
    await zipDir(path.join(ROOT, 'dist'), path.join(REL, webZip), { contents: true });
    assets.push(webZip);
    console.log('web build:', webZip);
  }

  // 4. Checksums
  const lines = [];
  for (const a of assets.sort()) {
    const buf = await readFile(path.join(REL, a));
    lines.push(`${createHash('sha256').update(buf).digest('hex')}  ${a}`);
  }
  await writeFile(path.join(REL, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
  console.log('\nRelease assets:\n' + lines.join('\n'));
}

main().catch((e) => { console.error(e); process.exit(1); });
