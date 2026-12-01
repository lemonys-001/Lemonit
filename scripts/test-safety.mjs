/**
 * Node tests for the data-safety layer, device profile, keymap, preferences and
 * i18n. IndexedDB is emulated by a small event-based shim that satisfies the
 * `idb` wrapper (instanceof checks + addEventListener), so the same code paths
 * the browser runs are exercised here.
 */
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; } catch (e) { fail++; console.error(`  ✗ ${name}\n      ${e.message}`); }
}
async function atest(name, fn) {
  try { await fn(); pass++; } catch (e) { fail++; console.error(`  ✗ ${name}\n      ${e.message}`); }
}

// ---- localStorage shim ----
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
};
globalThis.window = globalThis;
globalThis.document = {
  baseURI: 'https://example.test/',
  documentElement: { dataset: {}, style: { setProperty() {} }, lang: '', dir: '' },
  addEventListener() {}, removeEventListener() {},
};
Object.defineProperty(globalThis, 'navigator', {
  value: { language: 'en-US', userAgent: 'node-test', hardwareConcurrency: 8, deviceMemory: 8 },
  configurable: true, writable: true,
});

// ---- event-based IndexedDB shim ----
class Emitter {
  constructor() { this._l = new Map(); }
  addEventListener(t, f) { if (!this._l.has(t)) this._l.set(t, new Set()); this._l.get(t).add(f); }
  removeEventListener(t, f) { this._l.get(t)?.delete(f); }
  dispatch(t, e = { target: this }) { for (const f of [...(this._l.get(t) ?? [])]) f(e); }
}
class IDBRequestShim extends Emitter { constructor() { super(); this.result = undefined; this.error = null; this.transaction = null; } }
class IDBObjectStoreShim { get() {} getAll() {} getAllKeys() {} put() {} delete() {} }
class IDBTransactionShim extends Emitter {}
class IDBDatabaseShim extends Emitter {}
class IDBIndexShim {}
class IDBCursorShim { advance() {} continue() {} continuePrimaryKey() {} }
globalThis.IDBRequest = IDBRequestShim;
globalThis.IDBObjectStore = IDBObjectStoreShim;
globalThis.IDBTransaction = IDBTransactionShim;
globalThis.IDBDatabase = IDBDatabaseShim;
globalThis.IDBIndex = IDBIndexShim;
globalThis.IDBCursor = IDBCursorShim;

class FakeStore extends IDBObjectStoreShim {
  constructor(db, name) { super(); this.db = db; this.name = name; this.rows = db.tables.get(name); this.keyPath = db.keyPaths.get(name); }
  put(value, key) {
    const k = key ?? value[this.keyPath];
    this.rows.set(structuredClone(k), structuredClone(value));
    return succeed(k);
  }
  get(key) { return succeed(structuredClone(this.rows.get(key))); }
  getAll() { return succeed([...this.rows.values()].map((v) => structuredClone(v))); }
  getAllKeys() { return succeed([...this.rows.keys()]); }
  delete(key) { this.rows.delete(key); return succeed(undefined); }
}
function succeed(value) {
  const r = new IDBRequestShim();
  queueMicrotask(() => { r.result = value; r.dispatch('success'); });
  return r;
}
class FakeTx extends IDBTransactionShim {
  constructor(db, names) {
    super();
    this.db = db;
    this.objectStoreNames = Array.isArray(names) ? names : [names];
    queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => this.dispatch('complete'))));
  }
  objectStore(name) { return new FakeStore(this.db, name); }
}
class FakeDB extends IDBDatabaseShim {
  constructor() {
    super();
    this.keyPaths = new Map([['projects', 'id'], ['media', undefined], ['peaks', undefined], ['kv', undefined]]);
    this.tables = new Map([...this.keyPaths.keys()].map((n) => [n, new Map()]));
    this.objectStoreNames = { contains: (n) => this.keyPaths.has(n) };
  }
  createObjectStore(name, opts = {}) { this.keyPaths.set(name, opts.keyPath); if (!this.tables.has(name)) this.tables.set(name, new Map()); }
  transaction(names) { return new FakeTx(this, names); }
}
const fakeDb = new FakeDB();
globalThis.indexedDB = {
  open() {
    const req = new IDBRequestShim();
    queueMicrotask(() => {
      req.result = fakeDb;
      req.transaction = new FakeTx(fakeDb, [...fakeDb.keyPaths.keys()]);
      req.dispatch('upgradeneeded', { target: req, oldVersion: 0, newVersion: 1 });
      req.dispatch('success');
    });
    return req;
  },
};

// ---- bundle the libs (splitting keeps one module instance across entries) ----
mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/dataSafety.ts', out: 'dataSafety' },
    { in: 'src/lib/deviceProfile.ts', out: 'deviceProfile' },
    { in: 'src/lib/keymap.ts', out: 'keymap' },
    { in: 'src/lib/prefs.ts', out: 'prefs' },
    { in: 'src/lib/i18n.ts', out: 'i18n' },
  ],
  bundle: true, splitting: true, format: 'esm', platform: 'node', outdir: 'tmp-test/safety',
  outExtension: { '.js': '.mjs' }, logLevel: 'error', external: ['idb'],
});
const {
  beginSession, heartbeat, endSession, detectCrash, clearCrash,
  saveHistory, loadHistory, clearHistory,
  createBackup, listBackups, restoreBackup, deleteBackup,
  findMissingMedia, relinkScore, relinkFiles,
  auditStorage, cleanOrphans, clearWaveformCache,
} = await import('../tmp-test/safety/dataSafety.mjs');
const { decideTier, previewSize, FrameWatchdog, detectDevice, saveSafetyPrefs, loadSafetyPrefs } = await import('../tmp-test/safety/deviceProfile.mjs');
const { normalizeCombo, keymapConflicts, comboFor, loadKeymap, saveKeymap, BINDINGS, reassignedDefaults } = await import('../tmp-test/safety/keymap.mjs');
const { loadPrefs, savePrefs, buildBugReport, crashReportFields, neverSent } = await import('../tmp-test/safety/prefs.mjs');
const { t, setLocale, registerCatalogue, translationCoverage, isRTL, LOCALES, formatBytesLocalized } = await import('../tmp-test/safety/i18n.mjs');

const proj = (id = 'p1') => ({
  id, name: 'Test', settings: { width: 1920, height: 1080, fps: 30 },
  tracks: [{ id: 't1', kind: 'video', clips: [{ id: 'c1', assetId: 'a1', start: 0, duration: 4 }, { id: 'c2', assetId: 'a2', start: 4, duration: 2 }] }],
  updatedAt: Date.now(),
});
const assetList = [
  { id: 'a1', name: 'beach.mp4', kind: 'video', size: 100, duration: 10, width: 1920, height: 1080 },
  { id: 'a2', name: 'city.mp4', kind: 'video', size: 200, duration: 8, width: 1920, height: 1080 },
];
const assetsRec = Object.fromEntries(assetList.map((a) => [a.id, a]));
const savedRow = (id, assets = assetList) => ({ id, project: proj(id), assets, savedAt: Date.now() });

console.log('crash detection');
await atest('no marker means no crash', async () => {
  assert.equal((await detectCrash()).crashed, false);
});
await atest('a clean close is not a crash', async () => {
  await beginSession(proj());
  await heartbeat(3);
  await endSession();
  assert.equal((await detectCrash()).crashed, false);
});
await atest('an open marker is detected as a crash', async () => {
  await beginSession(proj('p9'));
  await heartbeat(7);
  const r = await detectCrash();
  assert.equal(r.crashed, true);
  assert.equal(r.projectId, 'p9');
  assert.equal(r.edits, 7);
});
await atest('recovery is only offered when the project still exists', async () => {
  assert.equal((await detectCrash()).recoverable, false, 'nothing saved yet');
  fakeDb.tables.get('projects').set('p9', savedRow('p9'));
  assert.equal((await detectCrash()).recoverable, true);
  await clearCrash();
  assert.equal((await detectCrash()).crashed, false);
});

console.log('history across restarts');
await atest('history round-trips', async () => {
  await saveHistory('p1', [proj(), proj()], []);
  const got = await loadHistory('p1');
  assert.equal(got.past.length, 2);
});
await atest('history is capped so it cannot grow without bound', async () => {
  const past = Array.from({ length: 80 }, (_, i) => ({ ...proj(), name: `step ${i}` }));
  await saveHistory('p1', past, []);
  const got = await loadHistory('p1');
  assert.equal(got.past.length, 30);
  assert.equal(got.past.at(-1).name, 'step 79', 'keeps the newest steps');
});
await atest('clearHistory removes the stack', async () => {
  await clearHistory('p1');
  assert.equal(await loadHistory('p1'), null);
});

console.log('backups');
await atest('backups rotate to the limit', async () => {
  for (let i = 0; i < 8; i++) await createBackup({ ...proj(), name: `v${i}` }, assetsRec, 5);
  const list = await listBackups('p1');
  assert.equal(list.length, 5);
  assert.ok(list.every((b) => typeof b.id === 'string'));
});
await atest('a backup restores its exact project', async () => {
  const list = await listBackups('p1');
  const rec = await restoreBackup('p1', list[0].id);
  assert.equal(rec.project.id, 'p1');
  assert.equal(rec.assets.length, 2);
});
await atest('deleting a backup works', async () => {
  const list = await listBackups('p1');
  await deleteBackup('p1', list[0].id);
  assert.equal((await listBackups('p1')).length, list.length - 1);
});

console.log('relinking');
test('score prefers an exact name, then stem, then size', () => {
  const a = assetList[0];
  assert.equal(relinkScore(a, { name: 'beach.mp4', size: 1 }), 100);
  assert.equal(relinkScore(a, { name: 'beach.mov', size: 1 }), 80);
  assert.equal(relinkScore(a, { name: 'other.bin', size: 100 }), 70);
  assert.ok(relinkScore(a, { name: 'beach.mp4', size: 1 }) > relinkScore(a, { name: 'random.mp4', size: 999 }));
});
await atest('missing media is reported with its clip count', async () => {
  fakeDb.tables.get('media').clear();
  const missing = await findMissingMedia(proj(), assetsRec);
  assert.equal(missing.length, 2);
  assert.equal(missing[0].clips, 1);
});
await atest('relinkFiles re-points assets by name without touching the timeline', async () => {
  fakeDb.tables.get('media').set('a1', new Blob(['old']));
  const file = new File(['new bytes'], 'beach.mp4', { type: 'video/mp4' });
  const patches = [];
  const r = await relinkFiles(assetsRec, [file], (id, patch) => patches.push({ id, patch }));
  assert.equal(r.relinked.length, 1);
  assert.equal(r.relinked[0].assetId, 'a1');
  assert.equal(r.unmatched.length, 0);
  assert.equal(patches[0].id, 'a1');
  assert.equal(fakeDb.tables.get('media').get('a1').size, file.size);
});

console.log('storage audit');
await atest('audit finds orphaned media and peaks', async () => {
  fakeDb.tables.get('projects').set('p1', savedRow('p1', [assetList[0]]));
  fakeDb.tables.get('media').set('a1', new Blob(['known']));
  fakeDb.tables.get('media').set('zz', new Blob(['orphan']));
  fakeDb.tables.get('peaks').set('a1', new Float32Array([1]));
  fakeDb.tables.get('peaks').set('ghost', new Float32Array([2]));
  const r = await auditStorage();
  assert.deepEqual(r.orphanMedia.map((o) => o.id), ['zz']);
  assert.deepEqual(r.orphanPeaks, ['ghost']);
  assert.equal(r.mediaFiles, 2);
});
await atest('cleanOrphans removes only orphans', async () => {
  const r = await cleanOrphans();
  assert.equal(r.removedMedia, 1);
  assert.equal(r.removedPeaks, 1);
  assert.ok(fakeDb.tables.get('media').has('a1'), 'referenced media survives');
  assert.ok(!fakeDb.tables.get('media').has('zz'));
});
await atest('imported fonts are never treated as orphans', async () => {
  fakeDb.tables.get('media').set('font_inter', new Blob(['font']));
  const r = await auditStorage();
  assert.ok(!r.orphanMedia.some((o) => o.id === 'font_inter'));
});
await atest('waveform cache can be cleared wholesale', async () => {
  const n = await clearWaveformCache();
  assert.equal(n, 1);
  assert.equal(fakeDb.tables.get('peaks').size, 0);
});

console.log('device profile');
function withDevice(over, fn) {
  const saved = globalThis.navigator;
  globalThis.navigator = { ...saved, ...over };
  try { return fn(); } finally { globalThis.navigator = saved; }
}
test('a small phone is detected as low-end', () => {
  withDevice({ hardwareConcurrency: 4, deviceMemory: 2, userAgent: 'Android Mobile' }, () => {
    const d = detectDevice();
    assert.equal(d.lowEnd, true);
    assert.equal(d.mobile, true);
    assert.ok(d.reasons.length >= 2);
  });
});
test('a desktop is not', () => {
  withDevice({ hardwareConcurrency: 16, deviceMemory: 16, userAgent: 'node-test' }, () => {
    assert.equal(detectDevice().lowEnd, false);
  });
});
const desktop = { mobile: false, cores: 16, memoryGB: 16, lowEnd: false, reasons: [] };
const smooth = { frameMs: 16, droppedRatio: 0, throttled: false, reason: '' };
test('battery saver engages when unplugged and low', () => {
  const d = decideTier(loadSafetyPrefs(), desktop, { supported: true, level: 0.1, charging: false, dischargingMinutes: 20 }, smooth);
  assert.equal(d.tier, 'saver');
  assert.ok(d.cheapEffects);
});
test('charging at low battery does not engage saver', () => {
  const d = decideTier(loadSafetyPrefs(), desktop, { supported: true, level: 0.1, charging: true, dischargingMinutes: null }, smooth);
  assert.equal(d.tier, 'full');
});
test('sustained missed frames engage the thermal guard', () => {
  const d = decideTier(loadSafetyPrefs(), desktop, { supported: false, level: 1, charging: true, dischargingMinutes: null },
    { frameMs: 40, droppedRatio: 0.7, throttled: true, reason: 'hot' });
  assert.equal(d.tier, 'saver');
  assert.equal(d.scale, 0.5);
});
test('low-end mode caps the preview but keeps effects', () => {
  const d = decideTier({ ...loadSafetyPrefs(), lowEndMode: 'on' }, desktop, { supported: false, level: 1, charging: true, dischargingMinutes: null }, smooth);
  assert.equal(d.tier, 'balanced');
  assert.equal(d.cheapEffects, false);
});
test('preview size keeps aspect and respects the pixel cap', () => {
  const full = previewSize(1920, 1080, { tier: 'full', scale: 1, cheapEffects: false, targetFps: 30, reasons: [] }, 1280 * 720);
  assert.ok(full.width <= 1280);
  assert.equal(Math.round((full.width / full.height) * 100), Math.round((1920 / 1080) * 100));
  const tiny = previewSize(640, 360, { tier: 'saver', scale: 0.5, cheapEffects: true, targetFps: 24, reasons: [] }, 320 * 180);
  assert.ok(tiny.width >= 320);
});
test('the watchdog only trips after two bad windows and recovers', () => {
  const w = new FrameWatchdog(30, 90);
  for (let i = 0; i < 90; i++) w.sample(70);
  assert.equal(w.state().throttled, false, 'one bad window is not enough');
  for (let i = 0; i < 90; i++) w.sample(70);
  assert.equal(w.state().throttled, true);
  for (let i = 0; i < 90; i++) w.sample(16);
  assert.equal(w.state().throttled, false, 'recovers after a clearly good window');
});
test('prefs persist and the battery threshold is clamped to a fraction', () => {
  saveSafetyPrefs({ lowEndMode: 'on', batteryThreshold: 5 });
  const p = loadSafetyPrefs();
  assert.equal(p.lowEndMode, 'on');
  assert.ok(p.batteryThreshold > 0 && p.batteryThreshold <= 1);
  saveSafetyPrefs({ lowEndMode: 'auto', batteryThreshold: 0.25 });
});

console.log('keymap');
test('combos normalise consistently', () => {
  assert.equal(normalizeCombo('ctrl + shift + s'), 'Ctrl+Shift+S');
  assert.equal(normalizeCombo('space'), 'Space');
  assert.equal(normalizeCombo('alt+m'), 'Alt+M');
});
test('defaults come from the binding table', () => {
  assert.equal(comboFor('history.undo', {}), 'Ctrl+Z');
  assert.equal(comboFor('edit.split', {}), 'S');
});
test('a custom binding suppresses the old default', () => {
  saveKeymap({ 'edit.split': 'X' });
  assert.ok(reassignedDefaults(loadKeymap()).has('S'));
  assert.equal(comboFor('edit.split'), 'X');
});
test('conflicts are detected', () => {
  saveKeymap({ 'edit.split': 'R' });
  const c = keymapConflicts(loadKeymap());
  assert.ok(c.some((x) => x.combo === 'R' && x.actions.includes('edit.reverse')));
  localStorage.removeItem('lemonit-keymap');
});
test('every binding targets a real action id shape', () => {
  assert.ok(BINDINGS.length >= 25);
  assert.ok(BINDINGS.every((b) => /^[a-z]+\.[a-zA-Z]+$/.test(b.action)));
});

console.log('preferences');
test('defaults are privacy-preserving', () => {
  const p = loadPrefs();
  assert.equal(p.crashReports, false);
  assert.equal(p.updateCheck, false);
});
test('scale and autosave are clamped', () => {
  savePrefs({ uiScale: 9, autosaveSeconds: 900 });
  const p = loadPrefs();
  assert.equal(p.uiScale, 1.4);
  assert.equal(p.autosaveSeconds, 10);
  savePrefs({ uiScale: 1, autosaveSeconds: 1.2 });
});
test('a bug report never contains media or project names', () => {
  const draft = buildBugReport({
    version: '1.3.0', userAgent: 'ua', screen: '1x1', locale: 'en',
    project: { tracks: 2, clips: 5, width: 1920, height: 1080, fps: 30 },
  });
  assert.ok(!/beach|city|Test/.test(draft.body));
  assert.ok(draft.url.startsWith('https://github.com/lemonys-001/Lemonit/issues/new?'));
  assert.ok(draft.body.includes('"clips": 5'));
});
test('the privacy preview lists what is and is not sent', () => {
  assert.ok(crashReportFields().length >= 5);
  assert.ok(neverSent().some((s) => /media files/i.test(s)));
});

console.log('i18n');
test('English is the fallback for unknown keys', () => {
  assert.equal(t('does.not.exist'), 'does.not.exist');
  assert.equal(t('nav.home'), 'Home');
});
await atest('locale files ship for every advertised locale', async () => {
  for (const l of LOCALES) {
    const p = path.join(root, 'public/locales', `${l.code}.json`);
    assert.ok(existsSync(p), `${l.code}.json missing`);
    const json = JSON.parse(readFileSync(p, 'utf8'));
    assert.ok(Object.keys(json).length >= 60, `${l.code} too small`);
  }
});
await atest('a registered catalogue translates and reports coverage', async () => {
  registerCatalogue('es', { 'nav.home': 'Inicio' });
  await setLocale('es');
  assert.equal(t('nav.home'), 'Inicio');
  assert.ok(translationCoverage('es').total >= 60);
  await setLocale('en');
});
await atest('RTL locales flip the document direction', async () => {
  registerCatalogue('ar', JSON.parse(readFileSync(path.join(root, 'public/locales/ar.json'), 'utf8')));
  await setLocale('ar');
  assert.equal(isRTL(), true);
  assert.equal(globalThis.document.documentElement.dir, 'rtl');
  await setLocale('en');
  assert.equal(globalThis.document.documentElement.dir, 'ltr');
});
test('numbers are formatted for the active locale', () => {
  assert.ok(/MB/.test(formatBytesLocalized(1536000)));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
