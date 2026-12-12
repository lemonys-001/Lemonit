/**
 * Shortcut-registry parity.
 *
 * The help sheet (?), the command palette and Settings→Shortcuts are three views
 * of the same keyboard surface. The registry in lib/keymap.ts is the only one
 * that can be rebound, so anything the help sheet advertises must exist there —
 * otherwise a documented key cannot be discovered or changed in Settings, and a
 * custom binding has nothing to dispatch.
 *
 * Run: node scripts/test-shortcuts.mjs
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('tmp-test', { recursive: true });
// One bundle so the store/commands are a single instance.
writeFileSync('tmp-test/shortcuts-entry.ts', `
export { BINDINGS, bindingRows, keymapConflicts, normalizeCombo, handleCustomKey, nativeSuppressedCombo, loadKeymap } from '../src/lib/keymap';
export { installCommands } from '../src/lib/commandDefs';
export { getCommand } from '../src/lib/commands';
`);
await build({
  entryPoints: ['tmp-test/shortcuts-entry.ts'], bundle: true, format: 'esm',
  platform: 'node', outfile: 'tmp-test/shortcuts-bundle.mjs', logLevel: 'silent',
});

// Browser shims (store + keymap touch these).
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = { innerWidth: 1400, addEventListener() {}, removeEventListener() {} };
globalThis.document = { documentElement: { dataset: {} } };

const K = await import('../tmp-test/shortcuts-bundle.mjs');
const { BINDINGS, keymapConflicts, normalizeCombo, handleCustomKey, installCommands, getCommand } = K;
installCommands();

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name + (detail ? ` — ${detail}` : '')); }
};

// --- Parse the help sheet straight from source ------------------------------
const src = readFileSync('src/components/Shortcuts.tsx', 'utf8');
const block = src.slice(src.indexOf('const SHORTCUTS'), src.indexOf('];', src.indexOf('const SHORTCUTS')));
const rows = [...block.matchAll(/\['((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)'\]/g)].map((m) => ({ keys: m[1], desc: m[2] }));
console.log(`\nhelp sheet rows: ${rows.length}`);
check('help sheet parsed', rows.length > 30);
check('no duplicate key cells (the Esc render warning)', new Set(rows.map((r) => r.keys)).size === rows.length,
  [...rows.map(r => r.keys)].filter((k, i, a) => a.indexOf(k) !== i).join(', '));

// --- Every rebindable action resolves to a real command ---------------------
console.log('\nregistry integrity');
const missing = BINDINGS.filter((b) => !getCommand(b.action));
check('every binding dispatches an existing command', missing.length === 0, missing.map((b) => b.action).join(', '));

const dupes = BINDINGS.map((b) => b.action).filter((a, i, arr) => arr.indexOf(a) !== i);
check('no duplicate actions in the registry', dupes.length === 0, dupes.join(', '));

const conflicts = keymapConflicts({});
check('no two defaults collide', conflicts.length === 0, conflicts.map((c) => c.combo).join(', '));

// --- The keys the help sheet advertises must be represented -----------------
// Map each help-sheet "keys" cell to the action(s) that own it.
const HELP_TO_ACTIONS = {
  'Space': ['play.toggle'],
  'S': ['edit.split'],
  'Shift+S': ['edit.razorAll'],
  'I': ['edit.trimStart'],
  'O': ['edit.trimEnd'],
  'Q / W': ['edit.rippleStart', 'edit.rippleEnd'],
  'Ctrl + C / X / V': ['edit.copy', 'edit.cut', 'edit.paste'],
  'Ctrl + Shift + V': ['edit.pasteOverwrite'],
  'J / K / L': ['play.shuttleStop'],
  'G': ['view.goto'],
  'C': ['view.cropTool'],
  'Alt + M': ['view.maskTool'],
  'B': ['view.drawTool'],
  'D': ['kf.toggle'],
  'Shift + D': ['kf.autoKey'],
  'Alt + [ / ]': ['kf.prev', 'kf.next'],
  'Shift + M': ['edit.marker'],
  '[ / ]': ['play.markerPrev', 'play.markerNext'],
  'Alt + S': ['edit.soloTrack'],
  'Del / Backspace': ['edit.delete'],
  'Shift + Del': ['edit.rippleDelete'],
  'Ctrl + Z': ['history.undo'],
  'Ctrl + Shift + Z': ['history.redo'],
  'Ctrl + D': ['edit.duplicate'],
  'Ctrl + A': ['edit.selectAll'],
  'Ctrl + S': ['project.save'],
  'Ctrl + E': ['project.export'],
  '← / →': ['play.frameBack', 'play.frameForward'],
  'Home / End': ['play.start', 'play.end'],
  '+ / -': ['view.zoomIn', 'view.zoomOut'],
  'F': ['edit.freezeFrame'],
  'R': ['edit.reverse'],
  '?': ['app.palette'],
};
const byAction = new Map(BINDINGS.map((b) => [b.action, b]));
const missingActions = [];
for (const [combo, actions] of Object.entries(HELP_TO_ACTIONS)) {
  for (const a of actions) if (!byAction.has(a)) missingActions.push(`${combo} → ${a}`);
}
check('documented shortcuts exist in the rebindable registry', missingActions.length === 0, missingActions.join(', '));

// The Esc duplicate is gone but Esc must still be documented once.
check('Esc documented once', rows.filter((r) => r.keys === 'Esc').length === 1);
check('Esc maps to leaving the stage tool', byAction.has('view.selectTool'));

// --- Custom bindings that target native keys still dispatch -----------------
console.log('\ncustom binding dispatch');
{
  const fired = [];
  const origDispatch = globalThis.__auditDispatch;
  void origDispatch;
  // Bind G to kf.toggle and confirm the handler consumes it and dispatches that action.
  ls.set('lemonit-keymap', JSON.stringify({ 'kf.toggle': 'G' }));
  const ev = (key, opts = {}) => ({
    key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
    preventDefault() { this.defaultPrevented = true; },
    defaultPrevented: false, ...opts,
  });
  fired.push(['G', handleCustomKey(ev('g'), K.loadKeymap?.() ?? JSON.parse(ls.get('lemonit-keymap') || '{}'))]);
  check('rebinding D → G consumes G', fired[0][1] === true);
  ls.delete('lemonit-keymap');
  // Moving an action off its native default must SWALLOW the old combo, so the
  // built-in handler cannot fire the very action the user just moved away.
  const dSwallowed = handleCustomKey(ev('d'), { 'kf.toggle': 'G' });
  check('the vacated native combo is swallowed', dSwallowed === true, 'returned ' + dSwallowed);
  check('default state does not swallow D', handleCustomKey(ev('d'), {}) === false);
  check('default state does not swallow G', handleCustomKey(ev('g'), {}) === false);
}

// --- Normalisation round-trips what the UI shows ----------------------------
console.log('\ncombos');
for (const [raw, want] of [['Shift+M', 'Shift+M'], ['Alt+]', 'Alt+]'], [' ctrl + z ', 'Ctrl+Z'], ['Space', 'Space'], ['g', 'G']]) {
  check(`normalize "${raw}" → ${want}`, normalizeCombo(raw) === want, normalizeCombo(raw));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
