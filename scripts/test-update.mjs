/**
 * Tests for the native update checker (src/lib/appUpdate.ts): version
 * comparison, native detection, and the GitHub release check (mocked fetch).
 * Run: npm run test:update
 */
import { build } from 'esbuild';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, a, b) => ok(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const dir = await mkdtemp(path.join(tmpdir(), 'lemonit-update-'));
const outfile = path.join(dir, 'appUpdate.mjs');

await build({
  entryPoints: ['src/lib/appUpdate.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile,
  define: { __APP_VERSION__: JSON.stringify('1.1.0') },
  logLevel: 'error',
});

// Minimal window shim; the module reads window.Capacitor lazily.
globalThis.window = {};
const mod = await import(`file://${outfile}`);
const { compareVersions, isNativeApp, checkForUpdate, APP_VERSION } = mod;

console.log('\n— version —');
eq('bundled version injected', APP_VERSION, '1.1.0');

console.log('\n— compareVersions —');
eq('equal', compareVersions('1.1.0', '1.1.0'), 0);
ok('newer patch', compareVersions('1.1.1', '1.1.0') > 0);
ok('older patch', compareVersions('1.1.0', '1.1.1') < 0);
ok('newer minor', compareVersions('1.2.0', '1.1.9') > 0);
ok('newer major', compareVersions('2.0.0', '1.9.9') > 0);
ok('numeric not lexical (1.10 > 1.9)', compareVersions('1.10.0', '1.9.0') > 0);
ok('strips leading v', compareVersions('v1.2.0', '1.1.0') > 0);
ok('missing segment treated as 0', compareVersions('1.1', '1.1.0') === 0);
ok('extra segment newer', compareVersions('1.1.0.1', '1.1.0') > 0);
ok('garbage tolerated', compareVersions('abc', '1.0.0') < 0);

console.log('\n— isNativeApp —');
eq('no Capacitor → web', isNativeApp(), false);
globalThis.window.Capacitor = { isNativePlatform: () => false };
eq('Capacitor web platform', isNativeApp(), false);
globalThis.window.Capacitor = { isNativePlatform: () => true };
eq('Capacitor native platform', isNativeApp(), true);
globalThis.window.Capacitor = {};
eq('Capacitor without helper → web', isNativeApp(), false);
delete globalThis.window.Capacitor;

console.log('\n— checkForUpdate —');
const realFetch = globalThis.fetch;
const mock = (payload, status = 200) => {
  globalThis.fetch = async () => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
};
const release = (tag, assets = []) => ({
  tag_name: tag,
  html_url: `https://github.com/lemonys-001/Lemonit/releases/tag/${tag}`,
  body: 'notes',
  assets,
});
const apkAsset = { name: 'Lemonit-1.2.0.apk', browser_download_url: 'https://example.com/Lemonit-1.2.0.apk' };

mock(release('v1.1.0'));
eq('same version → no update', await checkForUpdate(), null);

mock(release('v1.0.0'));
eq('older release → no update', await checkForUpdate(), null);

mock(release('v1.2.0', [apkAsset]));
const u = await checkForUpdate();
ok('newer release → update', !!u);
eq('update version', u?.version, '1.2.0');
eq('prefers APK asset', u?.url, apkAsset.browser_download_url);
eq('keeps release page', u?.pageUrl, 'https://github.com/lemonys-001/Lemonit/releases/tag/v1.2.0');
eq('carries notes', u?.notes, 'notes');

mock(release('v2.0.0', [{ name: 'Lemonit-2.0.0-web.zip', browser_download_url: 'https://example.com/web.zip' }]));
const u2 = await checkForUpdate();
eq('no APK → falls back to release page', u2?.url, u2?.pageUrl);

mock(release(''));
eq('empty tag → no update', await checkForUpdate(), null);

mock({}, 404);
let threw = false;
try { await checkForUpdate(); } catch { threw = true; }
ok('HTTP error throws', threw);

globalThis.fetch = async () => { throw new Error('offline'); };
threw = false;
try { await checkForUpdate(); } catch { threw = true; }
ok('offline throws (caller shows message)', threw);

globalThis.fetch = realFetch;
await rm(dir, { recursive: true, force: true });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
