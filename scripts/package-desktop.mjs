/**
 * Packages the built web app (dist/) into native Electron desktop apps for
 * every supported OS/arch target, using @electron/packager. No native modules
 * are compiled — Electron ships prebuilt Chromium+Node binaries per target,
 * so all targets can be produced from a single Linux runner.
 *
 * Usage: node scripts/package-desktop.mjs [target ...]
 *   targets are "platform-arch" (e.g. win32-x64). Omit to build all.
 *
 * Requires: `npm run build` (dist/) and `node scripts/make-desktop-icons.mjs`
 * to have run first. Output: desktop-out/<name>-<platform>-<arch>/
 */
import { mkdir, cp, writeFile, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { packager } from '@electron/packager';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve('.');
const pkg = require('../package.json');
const VERSION = pkg.version;
const ELECTRON_VERSION = '43.8.13'; // last line with win32-ia32 + linux-armv7l

// platform-arch -> friendly label
export const TARGETS = [
  { platform: 'win32', arch: 'x64', label: 'windows-x64' },
  { platform: 'win32', arch: 'ia32', label: 'windows-x86' },
  { platform: 'win32', arch: 'arm64', label: 'windows-arm64' },
  { platform: 'linux', arch: 'x64', label: 'linux-x64' },
  { platform: 'linux', arch: 'arm64', label: 'linux-arm64' },
  { platform: 'linux', arch: 'armv7l', label: 'linux-arm32' },
  { platform: 'darwin', arch: 'x64', label: 'macos-x64' },
  { platform: 'darwin', arch: 'arm64', label: 'macos-arm64' },
];

const STAGING = path.join(ROOT, 'desktop-staging');
const OUT = path.join(ROOT, 'desktop-out');

async function stage() {
  if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/ missing — run `npm run build` first');
  }
  if (!existsSync(path.join(ROOT, 'electron', 'build', 'icon.ico'))) {
    throw new Error('desktop icons missing — run `node scripts/make-desktop-icons.mjs` first');
  }
  await rm(STAGING, { recursive: true, force: true });
  await mkdir(STAGING, { recursive: true });

  // Minimal app manifest Electron loads.
  await writeFile(path.join(STAGING, 'package.json'), JSON.stringify({
    name: 'lemonit',
    productName: 'Lemonit',
    version: VERSION,
    description: 'Free local-first video editor — no backend, no accounts, no watermark.',
    main: 'electron/main.cjs',
    author: 'Lemonit',
    license: 'MIT',
    homepage: 'https://github.com/lemonys-001/Lemonit',
  }, null, 2));

  await cp(path.join(ROOT, 'electron'), path.join(STAGING, 'electron'), { recursive: true });
  await cp(path.join(ROOT, 'dist'), path.join(STAGING, 'dist'), { recursive: true });
}

async function buildTarget(t) {
  console.log(`\n=== packaging ${t.platform}-${t.arch} (${t.label}) ===`);
  const opts = {
    dir: STAGING,
    name: 'Lemonit',
    platform: t.platform,
    arch: t.arch,
    out: OUT,
    electronVersion: ELECTRON_VERSION,
    appVersion: VERSION,
    appBundleId: 'com.lemonit.app',
    appCategoryType: 'public.app-category.video',
    icon: path.join(STAGING, 'electron', 'build', 'icon'),
    asar: false, // keep dist/ as plain files for the custom protocol handler
    overwrite: true,
    prune: true,
    ignore: [/^\/electron\/build\/icon\.(ico|icns)$/],
    win32metadata: {
      CompanyName: 'Lemonit',
      FileDescription: 'Lemonit Video Editor',
      ProductName: 'Lemonit',
      InternalName: 'Lemonit',
      OriginalFilename: 'Lemonit.exe',
    },
    darwinDarkModeSupport: true,
    usageDescription: {
      Microphone: 'Lemonit records voiceovers locally. Audio never leaves your device.',
      Camera: 'Lemonit does not use the camera.',
    },
    download: { cacheRoot: path.join(ROOT, '.electron-cache') },
  };
  const paths = await packager(opts);
  console.log('packaged ->', paths);
  return paths;
}

async function main() {
  const args = process.argv.slice(2);
  const selected = args.length
    ? TARGETS.filter((t) => args.includes(`${t.platform}-${t.arch}`) || args.includes(t.label))
    : TARGETS;
  if (!selected.length) throw new Error('no matching targets: ' + args.join(', '));

  await mkdir(OUT, { recursive: true });
  await stage();
  for (const t of selected) {
    await buildTarget(t);
  }
  const dirs = await readdir(OUT);
  console.log('\nAll packages:\n' + dirs.map((d) => '  ' + d).join('\n'));
}

// Only run when executed directly (not when imported for TARGETS).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
