/**
 * Node tests for the v1.5 feature batch (pure logic):
 *   - Fit / Fill framing math
 *   - Repeat (loop) clips with ripple
 *   - Shareable style presets (sanitize / validate / roundtrip / import)
 *   - Media bins (naming, listing, filtering, rename)
 *   - What's New gating
 * The UI is exercised by tmp-test/features-ui.mjs.
 */
import { mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = globalThis;

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/frameFit.ts', out: 'frameFit' },
    { in: 'src/lib/repeat.ts', out: 'repeat' },
    { in: 'src/lib/presets.ts', out: 'presets' },
    { in: 'src/lib/bins.ts', out: 'bins' },
    { in: 'src/lib/whatsNew.ts', out: 'whatsNew' },
  ],
  bundle: true, splitting: true, format: 'esm', platform: 'node', outdir: 'tmp-test/features',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const F = await import('../tmp-test/features/frameFit.mjs');
const R = await import('../tmp-test/features/repeat.mjs');
const P = await import('../tmp-test/features/presets.mjs');
const B = await import('../tmp-test/features/bins.mjs');
const W = await import('../tmp-test/features/whatsNew.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error(`  ✗ ${n} ${x}`); } };
const near = (a, b) => Math.abs(a - b) < 1e-6;

console.log('[frameFit] fit / fill');
ok('matching aspect needs no scale', near(F.fillScale(1920, 1080, 1920, 1080), 1));
ok('wide source in square frame scales by AR', near(F.fillScale(1920, 1080, 1080, 1080), 1920 / 1080));
ok('tall source in wide frame scales by projAR/srcAR', near(F.fillScale(1080, 1920, 1920, 1080), (1920 / 1080) / (1080 / 1920)));
ok('fill scale is always >= 1', F.fillScale(100, 100, 1920, 1080) >= 1);
ok('crop changes the effective aspect', F.fillScale(1920, 1080, 1080, 1080, { l: 0.25, r: 0.25, t: 0, b: 0 }) < 1920 / 1080);
ok('non-finite sizes fall back to 1', F.fillScale(NaN, NaN, 1920, 1080) === 1);
ok('zero sizes clamp to a finite scale >= 1', isFinite(F.fillScale(0, 0, 1920, 1080)) && F.fillScale(0, 0, 1920, 1080) >= 1);
ok('fitPatch centres at scale 1', F.fitPatch().scale === 1 && F.fitPatch().x === 0);
ok('fillPatch centres', F.fillPatch(1920, 1080, 1080, 1080).x === 0);

console.log('[repeat] loop with ripple');
const clip = (id, start, duration) => ({ id, start, duration, in: 0, speed: 1, name: id });
{
  const track = { clips: [clip('a', 0, 2), clip('b', 2, 2)] };
  const { clips, newIds } = R.repeatClipsInTrack(track, ['a'], 2);
  ok('repeat adds N copies', newIds.length === 2);
  ok('repeat keeps original + copies + neighbour', clips.length === 4);
  const byStart = [...clips].sort((x, y) => x.start - y.start);
  ok('copies are back-to-back after the original', byStart[0].id === 'a' && near(byStart[1].start, 2) && near(byStart[2].start, 4));
  ok('neighbour rippled to the end', near(byStart[3].start, 6) && byStart[3].id === 'b');
  ok('no overlaps after repeat', byStart.every((c, i) => i === 0 || c.start >= byStart[i - 1].start + byStart[i - 1].duration - 1e-6));
  ok('input track not mutated', track.clips[1].start === 2);
  ok('copies have fresh ids', newIds.every((id) => id !== 'a' && id !== 'b'));
}
{
  const track = { clips: [clip('a', 0, 2), clip('c', 4, 2)] };
  const { clips } = R.repeatClipsInTrack(track, ['a', 'c'], 1);
  ok('repeating two clips adds two copies', clips.length === 4);
  const sorted = [...clips].sort((x, y) => x.start - y.start);
  ok('multi-target repeat stays overlap-free', sorted.every((c, i) => i === 0 || c.start >= sorted[i - 1].start + sorted[i - 1].duration - 1e-6));
}
ok('repeat count clamps to max', R.repeatClipsInTrack({ clips: [clip('a', 0, 1)] }, ['a'], 999).newIds.length === R.REPEAT_MAX);
ok('repeat count floors at 1', R.repeatClipsInTrack({ clips: [clip('a', 0, 1)] }, ['a'], 0).newIds.length === 1);
ok('repeat with no matching ids is a no-op', R.repeatClipsInTrack({ clips: [clip('a', 0, 1)] }, ['zzz'], 2).newIds.length === 0);

console.log('[presets] sanitize / validate');
const textStyle = { content: 'secret words', font: 'Inter', size: 0.1, color: '#fff', weight: 700, gradient: null, rtl: false };
const clean = P.sanitizeStyle('text', textStyle);
ok('text preset drops content', clean.content === undefined);
ok('text preset keeps style keys', clean.font === 'Inter' && clean.size === 0.1);
const look = P.sanitizeStyle('color', { exposure: 0.2, lutId: 'local-lut', curves: null, bogus: 1 });
ok('look preset drops lutId', look.lutId === undefined);
ok('look preset drops unknown keys', look.bogus === undefined);
ok('look preset keeps exposure', look.exposure === 0.2);
ok('valid preset passes', P.validatePreset({ kind: 'text', name: 'Mine', style: { size: 0.1 } }).ok);
ok('bad kind rejected', !P.validatePreset({ kind: 'audio', name: 'x', style: {} }).ok);
ok('empty name rejected', !P.validatePreset({ kind: 'text', name: '  ', style: {} }).ok);
ok('long name rejected', !P.validatePreset({ kind: 'text', name: 'x'.repeat(41), style: {} }).ok);
ok('non-object style rejected', !P.validatePreset({ kind: 'text', name: 'x', style: [] }).ok);

console.log('[presets] storage roundtrip');
P.savePreset('text', 'Title look', { size: 0.12, color: '#ffe23d' });
P.savePreset('color', 'Teal & orange', { exposure: 0.1, temperature: 0.2 });
ok('two presets saved', P.loadPresets().length === 2);
P.savePreset('text', 'Title look', { size: 0.2 });
ok('same kind+name replaces (no dup)', P.loadPresets().filter((p) => p.name === 'Title look').length === 1);
ok('replacement keeps newest style', P.loadPresets().find((p) => p.name === 'Title look').style.size === 0.2);
const file = P.exportPresetFile(P.loadPresets());
const parsed = P.parsePresetFile(JSON.stringify(file));
ok('export → parse roundtrips', parsed.ok && parsed.presets.length === 2);
ok('parse rejects non-lemonit file', !P.parsePresetFile(JSON.stringify({ hello: 1 })).ok);
ok('parse rejects bad JSON', !P.parsePresetFile('{oops').ok);
ok('parse rejects oversize file', !P.parsePresetFile('x'.repeat(P.PRESET_FILE_MAX + 1)).ok);
const rid = P.loadPresets()[0].id;
P.removePreset(rid);
ok('removePreset deletes', P.loadPresets().length === 1);
P.importPresets([{ id: 'imp1', kind: 'color', name: 'Imported', style: { contrast: 0.3 }, createdAt: 1 }]);
ok('import adds a preset', P.loadPresets().some((p) => p.name === 'Imported'));

console.log('[bins] naming / listing / filtering');
ok('bin name trims + collapses whitespace', B.normalizeBinName('  B-roll   clips ') === 'B-roll clips');
ok('empty bin name rejected', B.normalizeBinName('   ') === null);
ok('bin name capped at 30', B.normalizeBinName('x'.repeat(50)).length === 30);
const assets = {
  a: { id: 'a', name: 'a', bin: 'B-roll', proxyOf: null },
  b: { id: 'b', name: 'b', bin: 'Interviews', proxyOf: null },
  c: { id: 'c', name: 'c', proxyOf: null },
  d: { id: 'd', name: 'd', bin: 'B-roll', proxyOf: 'a' },
};
ok('listBins is unique + sorted', JSON.stringify(B.listBins(assets)) === JSON.stringify(['B-roll', 'Interviews']));
ok('proxies excluded from bins', B.listBins(assets).length === 2);
ok('all filter returns non-proxy assets', B.assetsInBin(assets, 'all').length === 3);
ok('unsorted filter', B.assetsInBin(assets, 'unsorted').length === 1);
ok('named filter', B.assetsInBin(assets, 'B-roll').length === 1);
const patches = B.renameBinPatches(assets, 'B-roll', 'Cutaways');
ok('rename patches target the right assets', patches.length === 2 && patches.every((p) => p.bin === 'Cutaways'));

console.log('[whatsNew] gating');
ok('shows when version has notes and unseen', W.shouldShowWhatsNew(null, '1.5.0'));
ok('hidden once seen', !W.shouldShowWhatsNew('1.5.0', '1.5.0'));
ok('hidden for versions without notes', !W.shouldShowWhatsNew(null, '9.9.9'));
W.markVersionSeen('1.5.0');
ok('markVersionSeen persists', W.lastSeenVersion() === '1.5.0');
ok('notes exist for 1.5.0', W.WHATS_NEW['1.5.0'].items.length >= 4);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
