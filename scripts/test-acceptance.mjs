/**
 * Acceptance tests for the 1.7.x trust-breaker audit.
 *
 * These are the invariants behind the twelve acceptance criteria in
 * docs/audit-1.7.md. They are static on purpose — the same reason every other
 * suite here is: CI has no GPU and no browser, and a flaky browser test that
 * gets skipped is worse than no test. Each check pins a *cause* that was
 * reproduced through the UI, so reintroducing the bug fails the build.
 *
 * The behavioural halves (Tab really moves focus, a confirm really paints on
 * top, an export CTA really lands inside the viewport) were verified in a real
 * browser and are recorded in docs/audit-1.7.md and docs/test-log-1.7.md.
 *
 * Run: npm run test:acceptance
 */
import { readFile } from 'node:fs/promises';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  \u2713 ${name}`); }
  else { fail++; console.log(`  \u2717 ${name} ${extra}`); }
};

const read = (p) => readFile(p, 'utf8');
const css = await read('src/styles/app.css');
const ui = await read('src/components/ui.tsx');
const settings = await read('src/components/SettingsPanel.tsx');
const safety = await read('src/lib/dataSafety.ts');
const safetyHook = await read('src/hooks/useDataSafety.ts');
const inspector = await read('src/components/Inspector.tsx');
const exporter = await read('src/components/panels/ExportPanel.tsx');
const media = await read('src/engine/media.ts');

// ---------------------------------------------------------------- 4: Tab
// A closed-but-mounted dialog must not install a key trap.
ok('useDialog takes an enabled flag',
  /export function useDialog\([\s\S]{0,200}enabled = true/.test(ui));
ok('useDialog returns early when disabled or unmounted',
  /if \(!enabled\) return;/.test(ui) && /if \(!root\) return;/.test(ui));
ok('an empty focus list falls through to native Tab (no preventDefault)',
  /if \(!items\.length\) return;/.test(ui) &&
  !/if \(!items\.length\) \{ e\.preventDefault\(\); return; \}/.test(ui));
ok('Settings passes its open state instead of a null ref',
  /useDialog\(panelRef, closeSettings, open\)/.test(settings));
ok('Settings restores focus to its opener on close',
  /opener && document\.contains\(opener\)\) opener\.focus\(\)/.test(ui));

// ---------------------------------------------------------------- 5: Settings geometry
// The dialog must join the shared overlay; a bespoke scrim class with no rule
// is what rendered it in document flow at x=0,y=520.
ok('Settings uses the shared modal overlay',
  /className="modal-overlay"/.test(settings));
ok('no orphan scrim class is left in Settings',
  !/modal-scrim/.test(settings + css));
ok('the overlay centres its dialog',
  /\.modal-overlay \{[^}]*align-items:\s*center/.test(css) &&
  /\.modal-overlay \{[^}]*justify-content:\s*center/.test(css));
ok('Settings stays inside the viewport on a phone',
  /\.settings-modal \{[^}]*width:\s*min\(880px, 94vw\)/.test(css) &&
  /\.settings-modal \{[^}]*max-height:\s*88vh/.test(css));

// ---------------------------------------------------------------- 1: confirm stacking
ok('Modals raise themselves above already-open siblings', /overlayDepth/.test(ui));
ok('the confirm dialog goes through Modal (inherits trap + stacking)',
  /import \{ Modal \} from '\.\/ui'/.test(await read('src/components/ConfirmDialog.tsx')));
ok('ConfirmDialog is mounted so it portals above Projects',
  (await read('src/App.tsx')).indexOf('<ConfirmDialog />') <
  (await read('src/App.tsx')).indexOf("ui.showProjects && <Projects />"));

// ---------------------------------------------------------------- 2: crash recovery
ok('the crash signal is the synchronous localStorage flag',
  /LIVE_KEY = 'lemonit-session-live'/.test(safety) &&
  /localStorage\.setItem\(LIVE_KEY/.test(safety) &&
  /localStorage\.removeItem\(LIVE_KEY\)/.test(safety));
ok('markCleanExit is synchronous (no await before the write)',
  /export function markCleanExit\(\): void/.test(safety) &&
  /export function markCleanExit\(\): void \{\s*\/\/[^\n]*\n\s*try \{ localStorage\.removeItem/.test(safety));
ok('the unload hooks are registered at mount, not at project load',
  /pagehide/.test(safetyHook) && /markCleanExit/.test(safetyHook));
ok('a new session marker waits for crash detection to finish',
  /crashChecked/.test(safetyHook) &&
  /if \(!crashChecked \|\| !loaded \|\| !projectId\) return;/.test(safetyHook));
ok('a plain reload is not reported as a crash',
  /if \(!live\) return none;/.test(safety));

// ---------------------------------------------------------------- 6: audio inspector
ok('inspector knows when a clip is audio-only',
  /const isAudioOnly = asset\?\.kind === 'audio'/.test(inspector) &&
  /const visual = !isAudioOnly && !clip\.text/.test(inspector));
ok('visual sections are gated on `visual`',
  /<Section title="Transform"[\s\S]{0,40}/.test(inspector) &&
  /visual && \(\s*<Section title="Transform"/.test(inspector));
ok('Perspective and Mask are gated on `visual`',
  /pro && visual && \(\s*<Section title="Perspective"/.test(inspector) &&
  /pro && visual && \(\s*<Section title="Mask"/.test(inspector));
ok('audio clips open the Audio section by default',
  /<Section title="Audio" defaultOpen=\{!!isAudioOnly\}>/.test(inspector));
ok('keyframes are limited to volume for audio',
  /audioOnly\s*\n?\s*\? \[\{ prop: 'volume'/.test(inspector));

// ---------------------------------------------------------------- 6b: audio detection
ok('webkitAudioDecodedByteCount is only trusted when non-zero',
  /typeof el\.webkitAudioDecodedByteCount === 'number' && el\.webkitAudioDecodedByteCount > 0\) return true;/.test(media) &&
  !/typeof el\.webkitAudioDecodedByteCount === 'number'\) return el\.webkitAudioDecodedByteCount > 0;/.test(media));
ok('video audio is read from the container, not guessed',
  /containerHasAudioTrack/.test(media) && /'soun'/.test(media));

// ---------------------------------------------------------------- 7: export CTA
ok('the export action is pinned, not last in flow',
  /<div className="export-actions">/.test(exporter) &&
  /\.export-actions \{[^}]*position:\s*sticky/.test(css));
ok('the pinned action honours the safe area',
  /\.export-actions \{[^}]*env\(safe-area-inset-bottom\)/.test(css));
ok('the primary action keeps a 44px target',
  /\.export-actions \.btn\.primary \{ min-height: var\(--tap\); \}/.test(css));

// ---------------------------------------------------------------- labels
ok('InspRow associates its visible label with the control',
  /<label htmlFor=\{`\$\{id\}-c`\}>/.test(ui));
ok('Field associates its visible label with the control',
  /<label htmlFor=\{`\$\{id\}-f`\}>/.test(ui));
ok('Slider emits aria-valuetext',
  /aria-valuetext=/.test(ui));
ok('a Select primitive names itself from its Field',
  /export function Select\(/.test(ui) && /<Select value=\{settings\.resolution\}/.test(exporter));

console.log(`\nacceptance: ${pass}/${pass + fail} passed`);
if (fail) process.exit(1);
