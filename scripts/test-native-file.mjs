/**
 * Tests for saving exports inside the Android shell (src/lib/nativeFile.ts).
 * The Capacitor Filesystem plugin and the store are stubbed, so this runs in
 * Node and checks chunking, base64 integrity, name sanitising and the
 * public-storage -> app-storage fallback.
 * Run: npm run test:native
 */
import { build } from 'esbuild';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, a, b) => ok(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const dir = await mkdtemp(path.join(tmpdir(), 'lemonit-native-'));

// --- stubs ---------------------------------------------------------------
const calls = [];
const toasts = [];
const state = { failDocuments: false, failExternal: false };
await writeFile(path.join(dir, 'fs-stub.mjs'), `
export const Directory = { Documents: 'DOCUMENTS', External: 'EXTERNAL', Cache: 'CACHE' };
export const Filesystem = {
  async writeFile(o) { globalThis.__calls.push({ op: 'write', ...o }); if (o.directory === 'DOCUMENTS' && globalThis.__state.failDocuments) throw new Error('EACCES'); if (o.directory === 'EXTERNAL' && globalThis.__state.failExternal) throw new Error('ENOSPC'); return { uri: 'file:///stub' }; },
  async appendFile(o) { globalThis.__calls.push({ op: 'append', ...o }); if (o.directory === 'DOCUMENTS' && globalThis.__state.failDocuments) throw new Error('EACCES'); if (o.directory === 'EXTERNAL' && globalThis.__state.failExternal) throw new Error('ENOSPC'); },
};
`);
await writeFile(path.join(dir, 'store-stub.mjs'), `
export const useStore = { getState: () => ({ toast: (text, kind) => globalThis.__toasts.push({ text, kind }) }) };
`);

globalThis.__calls = calls;
globalThis.__toasts = toasts;
globalThis.__state = state;

const outfile = path.join(dir, 'nativeFile.mjs');
await build({
  entryPoints: ['src/lib/nativeFile.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile,
  logLevel: 'error',
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /^@capacitor\/filesystem$/ }, () => ({ path: path.join(dir, 'fs-stub.mjs') }));
      b.onResolve({ filter: /state\/store$/ }, () => ({ path: path.join(dir, 'store-stub.mjs') }));
    },
  }],
});

const { saveBlobNative } = await import(`file://${outfile}`);
const reset = () => { calls.length = 0; toasts.length = 0; state.failDocuments = false; state.failExternal = false; };
const bytesOf = (c) => Buffer.from(c.data, 'base64');
const payloadOf = (list) => Buffer.concat(list.map(bytesOf));

console.log('\n— small file —');
reset();
const small = new Blob([Buffer.from('hello lemonit')], { type: 'text/plain' });
const loc = await saveBlobNative(small, 'note.txt');
eq('one bridge call', calls.length, 1);
eq('uses writeFile', calls[0].op, 'write');
eq('public Documents first', calls[0].directory, 'DOCUMENTS');
eq('folder + name', calls[0].path, 'Lemonit/note.txt');
eq('creates parent folder', calls[0].recursive, true);
eq('bytes round-trip', payloadOf(calls).toString(), 'hello lemonit');
eq('returns public location', loc, 'Documents/Lemonit/note.txt');
await new Promise((r) => setTimeout(r, 10));
eq('success toast', toasts.at(-1)?.kind, 'success');

console.log('\n— chunked large file —');
reset();
const big = Buffer.alloc(7 * 1024 * 1024);
for (let i = 0; i < big.length; i++) big[i] = i % 251;
const bigLoc = await saveBlobNative(new Blob([big]), 'clip.mp4');
eq('3 chunks for 7 MB', calls.length, 3);
eq('first is write', calls[0].op, 'write');
eq('second is append', calls[1].op, 'append');
eq('third is append', calls[2].op, 'append');
ok('all to same path', calls.every((c) => c.path === 'Lemonit/clip.mp4'));
ok('all to Documents', calls.every((c) => c.directory === 'DOCUMENTS'));
ok('no chunk exceeds ~4 MB base64', calls.every((c) => c.data.length <= 4 * 1024 * 1024 + 4));
ok('reassembled bytes identical', payloadOf(calls).equals(big));
eq('returns location', bigLoc, 'Documents/Lemonit/clip.mp4');

console.log('\n— empty blob —');
reset();
await saveBlobNative(new Blob([]), 'empty.bin');
eq('still writes once', calls.length, 1);
eq('empty payload', payloadOf(calls).length, 0);

console.log('\n— filename sanitising —');
reset();
await saveBlobNative(small, 'my/../../weird:name*?"<>|.mp4');
ok('no separators left', !calls[0].path.slice('Lemonit/'.length).includes('/'), calls[0].path);
ok('no reserved chars', !/[:*?"<>|\\]/.test(calls[0].path), calls[0].path);
ok('keeps extension', calls[0].path.endsWith('.mp4'), calls[0].path);
reset();
await saveBlobNative(small, '   ');
eq('blank name gets a default', calls[0].path, 'Lemonit/lemonit-export');
reset();
await saveBlobNative(small, `${'x'.repeat(300)}.png`);
ok('long name capped', calls[0].path.length <= 'Lemonit/'.length + 120, String(calls[0].path.length));

console.log('\n— storage fallback —');
reset();
state.failDocuments = true;
const fb = await saveBlobNative(small, 'fallback.mp4');
ok('retried in app storage', calls.some((c) => c.directory === 'EXTERNAL'));
eq('write restarted from chunk 0', calls.filter((c) => c.directory === 'EXTERNAL')[0].op, 'write');
eq('returns relative path', fb, 'Lemonit/fallback.mp4');
await new Promise((r) => setTimeout(r, 10));
eq('info toast for fallback', toasts.at(-1)?.kind, 'info');

reset();
state.failDocuments = true;
state.failExternal = true;
let threw = false;
try { await saveBlobNative(small, 'x.mp4'); } catch { threw = true; }
ok('throws when both locations fail', threw);

reset();
state.failDocuments = true;
const bigFb = Buffer.alloc(4 * 1024 * 1024, 7);
await saveBlobNative(new Blob([bigFb]), 'big.mp4');
const ext = calls.filter((c) => c.directory === 'EXTERNAL');
eq('fallback also chunks', ext.length, 2);
ok('fallback bytes identical', payloadOf(ext).equals(bigFb));

await rm(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
