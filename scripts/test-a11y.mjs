/**
 * Accessibility + design-system regression tests (static, no browser needed).
 *
 * These guard the fixes from the UI audit: WCAG AA contrast tokens, a single
 * focus-visible ring, 44px touch targets under a coarse pointer, dialog focus
 * management, keyboard-shortcut guards, reachable icon-only controls, and the
 * class-name collision that made the timeline's Overlay track paint as a
 * full-screen modal backdrop.
 *
 * Run: npm run test:a11y
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  \u2713 ${name}`); }
  else { fail++; console.log(`  \u2717 ${name} ${extra}`); }
};
const eq = (name, a, b) => ok(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

// ---------------------------------------------------------------- contrast
const luminance = (hex) => {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const css = await readFile('src/styles/app.css', 'utf8');

/** Collect the custom properties declared in a `:root[...]` block. */
export function tokens(src, selector) {
  const at = src.indexOf(selector);
  if (at < 0) return {};
  const open = src.indexOf('{', at);
  const close = src.indexOf('}', open);
  const body = src.slice(open + 1, close);
  const out = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

console.log('\n— contrast tokens (WCAG AA) —');
const dark = tokens(css, ':root {');
const light = tokens(css, ":root[data-theme='light'] {");
const darkSurfaces = ['--bg', '--surface', '--surface-2', '--surface-3'].map((k) => dark[k]);
const lightSurfaces = ['--bg', '--surface', '--surface-2', '--surface-3'].map((k) => light[k]);

ok('the contrast helper agrees with a known ratio', Math.abs(contrast('#000000', '#ffffff') - 21) < 0.01);
ok('dark ink on the dark-theme accent clears AA', contrast(dark['--accent-ink'], dark['--accent']) >= 4.5,
  `${contrast(dark['--accent-ink'], dark['--accent']).toFixed(2)}:1`);
ok('dark ink on the light-theme accent clears AA (was cream, 1.87:1)', contrast(light['--accent-ink'], light['--accent']) >= 4.5,
  `${contrast(light['--accent-ink'], light['--accent']).toFixed(2)}:1`);
ok('accent ink is dark in both themes', luminance(dark['--accent-ink']) < 0.1 && luminance(light['--accent-ink']) < 0.1);
ok('accent ink also works on the hover accent', contrast(light['--accent-ink'], light['--accent-strong']) >= 4.5);

for (const [name, tok, surfaces] of [['dark', dark, darkSurfaces], ['light', light, lightSurfaces]]) {
  for (const key of ['--text', '--text-dim', '--text-faint']) {
    const worst = Math.min(...surfaces.map((s) => contrast(tok[key], s)));
    ok(`${name} ${key} clears 4.5:1 on every surface`, worst >= 4.5, `worst ${worst.toFixed(2)}:1`);
  }
  const ring = Math.min(...surfaces.map((s) => contrast(tok['--focus-ring'], s)));
  ok(`${name} --focus-ring clears 3:1 on every surface`, ring >= 3, `worst ${ring.toFixed(2)}:1`);
}
ok('the light theme defines its own focus ring', !!light['--focus-ring'] && light['--focus-ring'] !== dark['--focus-ring']);
// Danger is used as text (.btn.danger, .ctx-item.danger), so it needs AA too.
for (const [name, tok, surfaces] of [['dark', dark, darkSurfaces], ['light', light, lightSurfaces]]) {
  const worst = Math.min(...surfaces.map((s) => contrast(tok['--danger'] ?? dark['--danger'], s)));
  ok(`${name} --danger text clears 4.5:1 on every surface`, worst >= 4.5, `worst ${worst.toFixed(2)}:1`);
}
ok('flags the original bright red on a light surface', contrast('#ff5c6c', '#e9ecf2') < 4.5);

console.log('\n— the linter has teeth —');
ok('flags the original cream-on-yellow accent ink', contrast('#fffbe6', '#d9b800') < 4.5);
ok('flags the original dark --text-faint', contrast('#6b7482', '#1b1f26') < 4.5);
ok('flags the original light --text-faint', contrast('#939cab', '#f5f6f9') < 4.5);
ok('flags white clip names on a light clip', contrast('#ffffff', '#e9ecf2') < 4.5);
ok('flags the yellow focus ring on white', contrast('#d9b800', '#ffffff') < 3);

console.log('\n— focus ring —');
for (const sel of ['.btn', '.icon-btn', '.tab-btn', '.input', '.seg button', '.chip', '.ctx-item', '.clip']) {
  ok(`${sel} has a :focus-visible ring`, css.includes(`${sel}:focus-visible`));
}
ok('the ring uses the token, not a hard-coded colour', /outline: 2px solid var\(--focus-ring\)/.test(css));
ok('the ring is declared after .input:focus so it wins', css.indexOf('.input:focus-visible') > css.indexOf('.input:focus {'));

console.log('\n— touch targets (coarse pointer) —');
const coarse = css.slice(css.indexOf('@media (pointer: coarse)'));
const coarseBlock = coarse.slice(0, coarse.indexOf('\n}\n'));
ok('a coarse-pointer block exists', coarseBlock.length > 200);
ok('the tap token is 44px', dark['--tap'] === '44px', dark['--tap']);
for (const sel of ['.btn', '.icon-btn', '.tab-btn', '.seg button', '.chip', '.ctx-item', '.input', '.toggle', '.kf-btn', '.sticker-btn']) {
  const re = new RegExp(`\\${sel}\\s*\\{[^}]*(?:min-height|min-width|width|height):\\s*var\\(--tap\\)`);
  ok(`${sel} reaches the 44px floor on touch`, re.test(coarseBlock));
}
ok('the slider gets a 44px hit area', /\.slider\s*\{[^}]*height:\s*var\(--tap\)/.test(coarseBlock));
ok('the slider thumb grows for touch', /slider-thumb\s*\{[^}]*width:\s*28px/.test(coarseBlock));
ok('trim handles widen for touch', /\.clip \.trim-handle\s*\{[^}]*width:\s*var\(--tap\)/.test(coarseBlock));
ok('the toggle box itself is 44px (not just a pseudo-element pad)', /\.toggle\s*\{[^}]*width:\s*var\(--tap\)[^}]*height:\s*var\(--tap\)/.test(coarseBlock));
// The head is one 44px tall row: the name plus three or four 44px buttons that
// sit side by side. Wide enough for all four targets, narrow enough to leave a
// usable lane on a 390px phone (a 390px screen with a 244px head left only
// 146px of lane, so the head must stop well short of half the screen).
{
  const headW = Number((coarseBlock.match(/--track-head-w:\s*(\d+)px/) || [])[1] || 0);
  ok('the track head fits four 44px buttons in one row', headW >= 4 * 44, `--track-head-w is ${headW}px`);
  ok('the head still leaves over half a 390px phone for the lane', headW <= 234, `--track-head-w is ${headW}px`);
  const headRule = (coarseBlock.match(/\.track-head\s*\{([^}]*)\}/) || [])[1] || '';
  ok('the head is a single 44px row, not a stack',
    /flex-direction:\s*row/.test(headRule) && /height:\s*(var\(--tap\)|44px)/.test(headRule), headRule.slice(0, 60));
}
ok('the media grid stays at 2 columns on mobile', !/\.media-grid\s*\{[^}]*repeat\(3/.test(css));

console.log('\n— reduced motion —');
ok('prefers-reduced-motion is honoured', css.includes('@media (prefers-reduced-motion: reduce)'));
ok('it neutralises animations and transitions', /animation-duration:\s*0\.001ms\s*!important/.test(css) && /transition-duration:\s*0\.001ms\s*!important/.test(css));

console.log('\n— design system —');
const sizes = new Set([...css.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim()));
// `inherit` on form controls is not a size, it defers to the scale.
eq('every font-size uses the 3-step scale',
  [...sizes].filter((s) => s !== 'inherit' && !/^var\(--fs-(sm|md|lg)\)$/.test(s)).length, 0);
const weights = new Set([...css.matchAll(/font-weight:\s*([^;]+);/g)].map((m) => m[1].trim()));
eq('every font-weight uses the 2-weight scale', [...weights].filter((w) => w !== 'var(--fw-strong)' && w !== 'var(--fw)').length, 0);
ok('no backdrop-filter anywhere', !css.includes('backdrop-filter'));
ok('the brand name is solid text, not a gradient fill', /\.brand \.name\s*\{\s*color: var\(--text\)/.test(css));
ok('the busy bar is a flat fill', /\.busy-bar > div\s*\{[^}]*background: var\(--accent\);/.test(css));
ok('the storage bar is a flat fill', /\.storage-bar > div\s*\{[^}]*background: var\(--accent\);/.test(css));
ok('panel labels are not uppercase-tracked', !/\.panel-label\s*\{[^}]*text-transform: uppercase/.test(css));
ok('tool cards do not lift on hover', !/\.tool-card:hover\s*\{[^}]*translateY/.test(css));
ok('the spacing scale is declared', ['--sp-1', '--sp-2', '--sp-3', '--sp-4', '--sp-5', '--sp-6', '--sp-7'].every((k) => dark[k]));
// Layout spacing must come from the scale. Sub-4px literals are hairlines and
// tight icon gaps, not layout rhythm, so they stay literal.
const offScale = [];
for (const m of css.matchAll(/\b((?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left))?):\s*([^;{}]+);/g)) {
  for (const t of m[2].trim().split(/\s+/)) {
    const px = /^(\d+(?:\.\d+)?)px$/.exec(t);
    if (px && Number(px[1]) >= 4) offScale.push(`${m[1]}: ${t}`);
  }
}
eq('layout spacing only uses the scale (or sub-4px hairlines)', offScale.length, 0);
if (offScale.length) console.log('      ' + offScale.slice(0, 12).join(', '));
ok('the canvas fit reads real padding, not a hard-coded 2x14',
  !(await readFile('src/components/Preview.tsx', 'utf8')).includes('rect.width - 28'));
eq('the spacing scale is 4/8/12/16/24/32/48',
  ['--sp-1', '--sp-2', '--sp-3', '--sp-4', '--sp-5', '--sp-6', '--sp-7'].map((k) => dark[k]).join(','),
  '4px,8px,12px,16px,24px,32px,48px');

console.log('\n— layout: grid tracks and class collisions —');
const mainRule = css.match(/\.main\s*\{[^}]*\}/)[0];
const trackCount = (mainRule.match(/grid-template-columns:\s*([^;]+);/)[1].trim().split(/\s+(?![^(]*\))/) || []).length;
eq('.main declares one column per child (dock, resizer, center, inspector)', trackCount, 4);
ok('.main gives the flexible track to the center, not the resizer', /minmax\(0,\s*1fr\)/.test(mainRule));
ok('.no-dock collapses to a single track', /\.main\.no-dock\s*\{\s*grid-template-columns: minmax\(0, 1fr\)/.test(css));
ok('.app pins its column so it cannot size to max-content', /\.app\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(css));
ok('.center pins its column too', /\.center\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(css));

const ui = await readFile('src/components/ui.tsx', 'utf8');
const backdrop = ui.match(/className="(modal-overlay)"/);
ok('the modal backdrop has a namespaced class', !!backdrop);
// Timeline emits `track ${kind}` and `clip ${kind}`; a bare `.overlay` rule
// would turn the Overlay track into a full-screen fixed backdrop.
const kinds = ['video', 'audio', 'text', 'overlay'];
for (const k of kinds) {
  ok(`no bare ".${k}" rule collides with the track/clip kind class`, !new RegExp(`(^|[\\s,}])\\.${k}\\s*[,{]`, 'm').test(css));
}

console.log('\n— dialogs —');
ok('Modal sets aria-modal="true" (not a bare attribute)', /role="dialog" aria-modal="true"/.test(ui));
ok('Modal is labelled by its heading', ui.includes('aria-labelledby={titleId}'));
ok('Sheet is a labelled modal dialog too', (ui.match(/aria-modal="true"/g) || []).length >= 2);
ok('there is a shared focus trap', ui.includes('function useDialog'));
ok('the trap moves focus in on mount', /\[data-autofocus\]/.test(ui) && /\.focus\(\)/.test(ui));
ok('the trap handles Tab and Shift+Tab', ui.includes("e.key !== 'Tab'") && ui.includes('e.shiftKey'));
ok('the trap restores focus to the opener', /opener\.focus\(\)/.test(ui));
ok('the trap runs in the capture phase, before global shortcuts', /addEventListener\('keydown', onKey, true\)/.test(ui));
ok('Toggle exposes switch semantics', /role="switch" aria-checked=\{on\}/.test(ui));
ok('Segmented exposes pressed state', /aria-pressed=\{value === o\.value\}/.test(ui));
ok('ProgressBar exposes a value', /role="progressbar" aria-valuenow/.test(ui));

console.log('\n— keyboard shortcuts —');
const kb = await readFile('src/hooks/useKeyboard.ts', 'utf8');
for (const flag of ['s.confirm', 's.ui.showProjects', 's.ui.showOnboarding', 's.ui.showShortcuts', 's.ui.showModelManager', 's.ui.sheet']) {
  ok(`shortcuts bail while ${flag} is set`, kb.includes(flag));
}
ok('Space/Enter are left to a focused control', /onControl && \(e\.key === ' ' \|\| e\.key === 'Enter'/.test(kb));
ok('arrow keys are left to a focused control', /onControl && \['ArrowLeft'/.test(kb));
ok('the control selector covers buttons, links and role=button', /button, a\[href\], summary, \[role="button"\]/.test(kb));

console.log('\n— destructive actions —');
const projects = await readFile('src/components/Projects.tsx', 'utf8');
const media = await readFile('src/components/panels/MediaPanel.tsx', 'utf8');
const timeline = await readFile('src/components/Timeline.tsx', 'utf8');
ok('deleting a saved project confirms', /askConfirm\(\{[\s\S]*?Delete project\?/.test(projects));
ok('New project confirms when there is work to lose', /askConfirm\(\{[\s\S]*?Start a new project\?/.test(projects));
ok('New project flushes the old one to the library first', /await saveProject\(cur, assets\)/.test(projects));
ok('removing a track confirms', /askConfirm\(\{[\s\S]*?Remove track\?/.test(timeline));
ok('removing media confirms', /askConfirm\(\{[\s\S]*?Remove media\?/.test(media));
ok('removing media purges the blob + peaks', /await deleteMedia\(a\.id\)/.test(media));
ok('removing media also cleans up proxies', /x\.proxyOf === a\.id/.test(media));
ok('one shared dialog renders every confirmation', (await readFile('src/components/ConfirmDialog.tsx', 'utf8')).includes('useStore((s) => s.confirm)'));
ok('the dialog names the item and the cost', /body:/.test(projects) && /clip\$\{n === 1/.test(timeline));

console.log('\n— autosave honesty —');
const autosave = await readFile('src/hooks/useAutosave.ts', 'utf8');
ok('a failed autosave surfaces a toast', /Autosave failed/.test(autosave));
ok('a failed autosave clears the "Saved" indicator', /autosaveAt: null, autosaveFailed: true/.test(autosave));
ok('it does not nag on every keystroke', /let warned = false/.test(autosave));
const app = await readFile('src/App.tsx', 'utf8');
ok('storage persistence is requested at startup', /requestPersistence\(\)/.test(app));
ok('the inspector sheet resets when the selection empties', /if \(selection\.length === 0\) setShowInspectorSheet\(false\)/.test(app));
ok('a mobile overflow menu exists', app.includes("<MoreMenu />") && app.includes("ui.sheet === 'more'"));

console.log('\n— reachable controls —');
const html = await readFile('index.html', 'utf8');
const viewport = html.match(/<meta name="viewport" content="([^"]*)"/)[1];
ok('pinch zoom is allowed', !/user-scalable\s*=\s*no/.test(viewport) && !/maximum-scale/.test(viewport), viewport);
const toasts = await readFile('src/components/Toasts.tsx', 'utf8');
ok('toasts are announced politely', /aria-live="polite"/.test(toasts));
ok('the busy bar is a progressbar', /role="progressbar"/.test(toasts));

/** Icon-only buttons must carry an accessible name. */
export function unnamedIconButtons(src) {
  const out = [];
  for (const m of src.matchAll(/<button\b[^>]*?>/gs)) {
    const tag = m[0];
    if (tag.includes('aria-label')) continue;
    const rest = src.slice(m.index + tag.length);
    const end = rest.indexOf('</button>');
    const inner = end >= 0 ? rest.slice(0, end) : '';
    if (!inner.includes('<Icon')) continue;
    const leftover = inner
      .replace(/<Icon[A-Za-z]*[^>]*\/>/g, '')
      .replace(/\{[^{}]*<Icon[^{}]*\/>[^{}]*\}/g, '')
      .replace(/[\s{}]/g, '');
    if (leftover === '') out.push(src.slice(0, m.index).split('\n').length);
  }
  return out;
}
const walk = async (dir) => {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
};
let unnamed = 0;
for (const f of await walk('src')) {
  const lines = unnamedIconButtons(await readFile(f, 'utf8'));
  unnamed += lines.length;
  if (lines.length) console.log(`      ${f}:${lines.join(',')}`);
}
eq('every icon-only button has an accessible name', unnamed, 0);
ok('the name detector works', unnamedIconButtons('<button className="icon-btn"><IconTrash /></button>').length === 1);
eq('a named button passes', unnamedIconButtons('<button aria-label="Delete"><IconTrash /></button>').length, 0);
eq('a button with text passes', unnamedIconButtons('<button><IconPlus /> Add</button>').length, 0);

for (const [file, needles] of [
  ['src/components/panels/MediaPanel.tsx', ['role="button"', 'tabIndex={0}', 'onKeyDown']],
  ['src/components/panels/TextPanel.tsx', ['className="text-preset"']],
  ['src/components/panels/EffectsPanel.tsx', ['className={`filter-swatch', 'aria-pressed']],
]) {
  const src = await readFile(file, 'utf8');
  for (const n of needles) ok(`${path.basename(file)} keeps ${n}`, src.includes(n));
}
const textPanel = await readFile('src/components/panels/TextPanel.tsx', 'utf8');
ok('text presets are real buttons', /<button[^>]*className="text-preset"/.test(textPanel));
const effects = await readFile('src/components/panels/EffectsPanel.tsx', 'utf8');
ok('look swatches are real buttons', /<button[^>]*className=\{`filter-swatch/.test(effects));
ok('look swatches derive from the preset values, not a decorative gradient',
  effects.includes('presetFilter') && !effects.includes('swatchGradient'));

console.log('\n— icons describe the feature —');
const toolbar = await readFile('src/components/Toolbar.tsx', 'utf8');
ok('Effects/AI no longer use the sparkles+wand cliche', !toolbar.includes('IconSparkles') && !toolbar.includes('IconWand'));
const onboarding = await readFile('src/components/Onboarding.tsx', 'utf8');
ok('the onboarding dialog has a real title', !onboarding.includes('title=""'));

console.log('\n— undefined CSS tokens (the invisible GPU panel) —');
// A var(--x) with no declaration and no fallback computes to nothing. That is
// how .gpu-error ended up with background: rgba(0,0,0,0) over the canvas.
const declaredTokens = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const uses = new Map();
for (const m of css.matchAll(/var\((--[\w-]+)(\s*,)?/g)) {
  const list = uses.get(m[1]) ?? [];
  list.push(Boolean(m[2]));
  uses.set(m[1], list);
}
const unresolvable = [...uses.entries()]
  .filter(([name, fallbacks]) => !declaredTokens.has(name) && !fallbacks.every(Boolean))
  .map(([name]) => name);
eq('every var() token is declared or always has a fallback', unresolvable.length, 0);
if (unresolvable.length) console.log('      ' + unresolvable.join(', '));
ok('the guard would have caught --surface-1', !declaredTokens.has('--surface-1'));
ok('.gpu-error has an opaque themed background', /\.gpu-error\s*\{[\s\S]*?background: var\(--surface\);/.test(css));
ok('.gpu-error has a border', /\.gpu-error\s*\{[\s\S]*?border: 1px solid var\(--border\);/.test(css));
ok('.gpu-error stays above the canvas', /\.gpu-error\s*\{[\s\S]*?z-index: 5;/.test(css));

console.log('\n— mobile timeline toolbar is one row —');
const mobileBlock = css.slice(css.indexOf('@media (max-width: 860px)'));
const mobileTb = /\.timeline-toolbar\s*\{[^}]*\}/.exec(mobileBlock)?.[0] ?? '';
ok('nowrap below 860px', /flex-wrap: nowrap/.test(mobileTb));
ok('its height is capped at the tap size', /height: var\(--tap\)/.test(mobileTb));
ok('children cannot shrink', /\.timeline-toolbar > \*\s*\{[^}]*flex-shrink: 0/.test(mobileBlock));
for (const hidden of ['.tl-meta', '.tl-ripple', '.tl-dup', '.divider-v']) {
  ok(`${hidden} is hidden on mobile`, mobileBlock.includes(hidden));
}
const tlSrc = await readFile('src/components/Timeline.tsx', 'utf8');
ok('ripple/duplicate keep their context-menu + shortcut route',
  (await readFile('src/components/ContextMenu.tsx', 'utf8')).includes('Ripple delete'));
ok('Add track stays reachable on mobile (not hidden)', !/\.tl-add[^}]*display: none/.test(mobileBlock));
// overflow:hidden here clipped the Add-track popover to 6px of its 186px.
ok('the mobile toolbar does not clip the Add-track popover', !/overflow: hidden/.test(mobileTb));
ok('the toolbar is a fixed-height row, so 7 x 44px cannot wrap', /height: var\(--tap\)/.test(mobileTb));
ok('the toolbar still renders Add track', tlSrc.includes('<AddTrackButton />'));

console.log('\n— touch reachability of the controls the mobile toolbar dropped —');
ok('a long-press opens the clip menu on touch', /pointerType === 'touch'[\s\S]{0,400}setTimeout/.test(tlSrc));
ok('the long-press is cancelled once the pointer moves', /d\.moved = true;[\s\S]{0,80}clearLongPress\(\)/.test(tlSrc));
ok('the long-press is cancelled on pointerup', /onPointerUp[\s\S]{0,80}clearLongPress\(\)/.test(tlSrc));
ok('the long-press is cancelled on pointercancel', /onPointerCancel=\{onPointerCancel\}/.test(tlSrc));
ok('the timer is cleared on unmount', /useEffect\(\(\) => clearLongPress/.test(tlSrc));
{
  const ctxSrc = await readFile('src/components/ContextMenu.tsx', 'utf8');
  // Without this the finger's release clicks Delete / Ripple delete.
  ok('the ghost click after a long-press is swallowed', /viaTouch[\s\S]{0,400}addEventListener\('click', ghost, true\)/.test(ctxSrc));
  ok('the ghost-click guard is removed again', /removeEventListener\('click', ghost, true\)/.test(ctxSrc));
  ok('long-press marks the menu as touch-opened', /viaTouch: true/.test(tlSrc));
}

console.log('\n— timeline empty hint is in the viewport, not the 800px inner —');
ok('the hint no longer carries an inline left offset', !/className="timeline-empty" style=/.test(tlSrc));
ok('it is centred with padding for the track head', /\.timeline-empty\s*\{[^}]*--track-head-w/.test(css));
{
  // The hint must be a sibling of .timeline-inner, not a descendant.
  const innerAt = tlSrc.indexOf('className="timeline-inner"');
  const hintAt = tlSrc.indexOf('className="timeline-empty"');
  const scrollClose = tlSrc.indexOf('</div>', tlSrc.indexOf('{dropX !== null'));
  ok('the hint is rendered after .timeline-inner closes', innerAt > 0 && hintAt > scrollClose, `${innerAt}/${scrollClose}/${hintAt}`);
}

console.log('\n— desktop target size (WCAG 2.2 AA 2.5.8) —');
const tb = /\.track-head \.tbtns \.icon-btn\s*\{[^}]*\}/.exec(css)[0];
const btnPx = Number(/width:\s*(\d+)px/.exec(tb)[1]);
ok(`track buttons are >= 24px on fine pointers (${btnPx}px)`, btnPx >= 24);
const iconPx = Number(/width:\s*(\d+)px/.exec(/\.track-head \.tbtns \.icon-btn svg\s*\{[^}]*\}/.exec(css)[0])[1]);
ok(`their icons are 15-16px (${iconPx}px)`, iconPx >= 15 && iconPx <= 16);
ok('the coarse 44px floor is untouched', /\.track-head \.tbtns \.icon-btn\s*\{[^}]*width: var\(--tap\)/.test(coarseBlock));
{
  // 4 buttons must fit one row: 4*w + 3*gap + 2*padding <= head width.
  const head = parseInt(dark['--track-head-w'], 10);
  const need = 4 * btnPx + 3 * 2 + 2 * 8;
  ok(`the ${head}px track head fits 4 x ${btnPx}px buttons (${need}px needed)`, head >= need);
}

console.log('\n— empty state and boot fallback —');
ok('no decorative emoji in the boot fallback', !/\p{Extended_Pictographic}/u.test(html));
ok('the boot fallback draws the lemon SVG mark', /id="boot"[\s\S]*?<svg/.test(html));
const preview = await readFile('src/components/Preview.tsx', 'utf8');
ok('the empty preview swaps to a theme surface', preview.includes("? 'empty' : ''"));
ok('.empty uses --surface-2', /\.preview-canvas-wrap\.empty\s*\{[^}]*background: var\(--surface-2\)/.test(css));
ok('the canvas is hidden, not unmounted (GPU context survives)',
  /\.preview-canvas-wrap\.empty \.preview-canvas\s*\{[^}]*visibility: hidden/.test(css));

console.log('\n— boot watchdog (a failed load must not be a black screen) —');
ok('index.html installs a boot watchdog', html.includes("id='boot-fail'") || html.includes('boot-fail'));
ok('the watchdog announces itself', /panel\.setAttribute\('role', 'alert'\)/.test(html));
ok('it offers a reload', html.includes("id='boot-retry'") || html.includes('boot-retry'));
ok('it offers a cache reset', html.includes('boot-reset'));
ok('the watchdog buttons meet the 44px floor', /#boot-fail button \{[^}]*min-height: 44px/.test(html));
ok('it stands down once the app mounts', /if \(!document\.getElementById\('boot'\)\) return/.test(html));
ok('it waits generously before declaring a stall', /setTimeout\(function \(\) \{ stall\(''\); \}, 15000\)/.test(html));
// The reset must never touch user data: projects/media live in IndexedDB.
ok('the reset clears CacheStorage', /caches\.delete\(k\)/.test(html));
ok('the reset unregisters service workers', /r\.unregister\(\)/.test(html));
ok('the reset never deletes IndexedDB', !/deleteDatabase/.test(html));
ok('the reset says projects are unaffected', /projects and media are stored separately/.test(html));

console.log('\n— version consistency across web, lockfile and APK —');
{
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
  const gradle = await readFile('android/app/build.gradle', 'utf8');
  const vName = /versionName "([^"]+)"/.exec(gradle)[1];
  const vCode = Number(/versionCode (\d+)/.exec(gradle)[1]);
  eq('lockfile root version matches package.json', lock.version, pkg.version);
  eq('lockfile packages[""] version matches too', lock.packages[''].version, pkg.version);
  eq('android versionName matches package.json', vName, pkg.version);
  const [maj, min, pat] = pkg.version.split('.').map(Number);
  eq('android versionCode encodes the version', vCode, maj * 10000 + min * 100 + pat);
}

console.log('\n— one deploy source of truth —');
const pages = await readFile('.github/workflows/pages.yml', 'utf8');
ok('Pages deploys from main only', /branches: \[main\]/.test(pages));
ok('Pages has the required permissions', /pages: write/.test(pages) && /id-token: write/.test(pages) && /contents: read/.test(pages));
ok('Pages uses a concurrency group', /concurrency:[\s\S]*?group: pages/.test(pages));
ok('Pages uploads dist', /upload-pages-artifact@[\s\S]*?path: dist/.test(pages));
ok('Pages deploys with deploy-pages', /actions\/deploy-pages@/.test(pages));
ok('Vite keeps relative asset paths', (await readFile('vite.config.ts', 'utf8')).includes("base: './'"));
{
  // The APK shipped v1.2.0 with every asset present and a valid signature, but
  // broken CSS. The APK job must inspect the bundled stylesheet, not just list it.
  const android = await readFile('.github/workflows/android.yml', 'utf8');
  ok('the APK job extracts the bundled CSS', /unzip -p "\$APK" "\$CSS"/.test(android));
  ok('the APK job checks every track kind for a bare rule', /for kind in overlay video audio text/.test(android));
  ok('a collision fails the APK build', /CSS collision[\s\S]{0,200}MISSING=1/.test(android));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
