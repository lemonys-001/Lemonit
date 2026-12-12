# Lemonit 1.7.0 audit — trust breakers

**Scope:** the running 1.7.0 product, used as an editor (import → cut → grade →
caption → export → reload mid-edit → offline → 390×844), not read as source.
**Rule followed:** every finding below was reproduced through the UI *before*
any code changed. Where a report claimed something I could not reproduce, it
says so instead of claiming a fix.

| | |
|---|---|
| Baseline | `aa19f8c` (v1.7.0, 32 release assets) |
| Shipped in | **v1.7.1** — <https://github.com/lemonys-001/Lemonit/releases/tag/v1.7.1> (32 assets, CI green) |
| Merged as | PR #15 → `517956d`, workflow fix PR #17 → `a1fa2ea` |
| Audited build | `index-f6hOW3rs.js`, served from `dist/` |
| Branch | `arena/74ef8457-lemonit` |
| Screenshots | `docs/shots/audit-1.7/` — before = the v1.7.0 build, after = this branch |
| Test log | `docs/test-log-1.7.md` |
| Final report | `docs/report-1.7.1.md` |

Reproduce anything below with `npm run build && npx serve -s dist`, then the
steps in the **Repro** column. Probe scripts used are listed in
`docs/test-log-1.7.md`.

---

## P0 — fixed

### P0.1 · Confirmation dialogs render *under* the Projects dialog

| | |
|---|---|
| **Screen** | Projects → **New project** (also Delete project) |
| **Expected** | A confirmation paints above the list, focused, Escape/Cancel return to the list |
| **Actual** | The confirmation was in the DOM but invisible: both overlays were `z-index: 100`, so the one later in DOM order (Projects) painted on top. Measured `confirmZ: 100, isTopmost: false`. |
| **Severity** | P0 — a destructive action looked like a dead button, and a sighted user could not cancel |
| **Repro** | Open a project with ≥1 clip → Projects → New project. Screenshot `before-confirm-1440.png`: Projects is visible, no dialog. |
| **Fix** | Overlays take a stacking depth on mount (`overlayDepth` in `ui.tsx`), so the dialog that opened last is on top regardless of DOM order. Projects is mounted after `ConfirmDialog`, which is why ordering alone could not solve it. |
| **Verified** | `confirmZ: 102` above Projects `101`; focus lands inside the confirm (`activeEl: BUTTON:Cancel`); Cancel leaves Projects open and creates nothing; Escape restores focus to New project. |
| **Status** | Fixed · `after-confirm-1440.png` |

### P0.2 · Every clean reload offered "Recover your last session?"

| | |
|---|---|
| **Screen** | Any reload / reopen of the app |
| **Expected** | The offer appears only after an abnormal exit |
| **Actual** | It appeared after **every** reload. Two independent causes: (a) `pagehide` did an async read-modify-write, and the unload killed it — the session marker still read `closedAt: null` after a clean reload; (b) the new page's `beginSession` wrote a fresh marker before `detectCrash` read the old one, so detection compared the wrong things. |
| **Severity** | P0 — trains users to dismiss the one dialog that protects their work |
| **Repro** | Import a clip → reload. Banner appears (screenshot `before-settings-1440.png`, bottom). |
| **Fix** | The crash signal is now `localStorage['lemonit-session-live']`, written on session start and **removed synchronously** during unload, so the write always lands. A missing flag at startup means a clean exit. `beginSession` also waits for detection to complete (`crashChecked`), so it cannot erase the evidence. |
| **Verified** | Clean reload → no banner, project still there (1 → 1 clips). Killed renderer (`Page.crash`, no `pagehide`) → banner appears, **Restore it** brings the autosave back. Both paths pass. |
| **Status** | Fixed · `after-settings-1440.png` (no banner) |

### P0.3 · Tab was blocked globally; focus never moved

| | |
|---|---|
| **Screen** | Whole app |
| **Expected** | Tab moves focus; Shift+Tab reverses; dialogs trap; Escape restores |
| **Actual** | `document.activeElement` stayed `BODY` for every Tab. Cause: `SettingsPanel` stays mounted while closed and called `useDialog` with a null root; the trap found **zero** focusables and ran `if (!items.length) { e.preventDefault(); return }` — in the capture phase, on every Tab the app received. Measured `tab keydown … prevented: true, target: BODY`. |
| **Severity** | P0 — keyboard users could not reach a single control |
| **Repro** | Click empty canvas, press Tab. Focus stays on body. |
| **Fix** | `useDialog(ref, onClose, enabled)`: returns early when disabled or when the root is missing, so a closed dialog installs no trap. An empty focus list now falls through to native Tab instead of swallowing it. Settings passes `open` instead of `{ current: null }`, and gets the focus-restore it had lost. |
| **Verified** | Tab from body lands on the seek control; **40 distinct stops in 40 presses**; Shift+Tab reverses. |
| **Status** | Fixed |

### P0.4 · Settings opened as a clipped bottom-left drawer

| | |
|---|---|
| **Screen** | Settings (gear, or Ctrl+,) |
| **Expected** | Centred modal, scrollable, inside the viewport at 1440×900 and 390×844 |
| **Actual** | `560×380 at x=0, y=520`. Root cause is a one-word typo: the dialog rendered inside `class="modal-scrim"`, and **no CSS rule for `.modal-scrim` exists anywhere**, so the dialog fell back to document flow. |
| **Severity** | P0 — the main settings surface was unusable and visually broken |
| **Repro** | Press Ctrl+, at 1440×900. Screenshot `before-settings-1440.png`. |
| **Fix** | Uses the shared `.modal-overlay` (flex-centred, scrim, click-outside to close) like every other dialog. |
| **Verified** | 1440×900 → `x:440 y:260 560×380`, `centredX: true`, `inViewport: true`. 390×844 → `x:12 y:169 367×506`, in viewport, no horizontal overflow. |
| **Status** | Fixed · `after-settings-1440.png`, `after-settings-390.png` |

### P0.5 · Audio clips exposed visual-only controls

| | |
|---|---|
| **Screen** | Inspector with a WAV clip selected |
| **Expected** | Audio controls only — the visual ones cannot affect sound |
| **Actual** | `music-bed.wav` showed Trim, **Transform** (Ken Burns, Frame, Position, Scale, Rotation, Opacity, Flip, **Blend**, **Crop**), **Perspective**, Speed, Color, Mask, **Keyframes** (Position X/Y, Scale, Rotation, Tilt). Every one a silent no-op. |
| **Severity** | P0 — the inspector lied about what the app can do |
| **Repro** | Import `music-bed.wav`, add to timeline, select it. Screenshot `before-audio-inspector-1440.png`. |
| **Fix** | The inspector is type-aware: `isAudioOnly` gates Transform, Perspective, Color, Mask and chroma key behind `visual`. Audio clips open the **Audio** section by default (Volume, Fade in/out, Bass, Mid, Treble, enhancer) and keyframes are limited to Volume. |
| **Verified** | WAV sections are exactly `Trim, Speed & time, Audio, Keyframes`. An MP4 still shows `Transform, Perspective, Speed & time, Color, Chroma, Mask, Audio, Keyframes` — the visual path is intact. |
| **Status** | Fixed · `after-audio-inspector-1440.png`, `after-audio-inspector-390.png` |

### P0.6 · Export primary action below the fold; unlabelled ranges

| | |
|---|---|
| **Screen** | Export tab |
| **Expected** | The export button is reachable without scrolling; every control is named |
| **Actual** | CTA measured `y=925, bottom=959` in a 900 px viewport. ~48 bare sliders/selects app-wide. |
| **Severity** | P0 — the product's main action was invisible on a laptop |
| **Repro** | Open Export at 1440×900 and look: format, aspect, resolution, fps, bitrate, quality, range, engine — no button. Screenshot `before-export-1440.png`. |
| **Fix** | The action block is pinned to the bottom of the scrolling panel (`.export-actions`: sticky, solid background, `env(safe-area-inset-bottom)`, 44 px target). Labelling: `InspRow`/`Field` wire their visible text to the control with `htmlFor`, `Slider` emits `aria-valuetext`, and a `Select` primitive inherits its `Field` name. |
| **Verified** | CTA `top:728 bottom:772` at 1440×900; `top:772 bottom:816` at 390×844. **0** unlabelled ranges/selects on Export. |
| **Status** | Fixed · `after-export-1440.png`, `after-export-390.png` |

---

## Found while verifying P0.5 — a real bug the audit did not list

### Video import always reported "no audio"

| | |
|---|---|
| **Expected** | An MP4 with an AAC track imports with `hasAudio: true` |
| **Actual** | `hasAudio: false`. `detectVideoAudio` short-circuited on `webkitAudioDecodedByteCount`, which Chromium defines from the first frame as `0`, so it returned false before any real check. The fallback (`decodeAudioData` on a whole MP4) cannot demux a video container and always rejected. |
| **Impact** | No Audio inspector section, **Detach audio** hidden, beat detection refused, and Export printed "this project has no audio to encode" — visible in `before-export-1440.png`. Export audio still worked, because that path measures the timeline separately, but the UI told the user the opposite. |
| **Fix** | Only trust `webkitAudioDecodedByteCount` when it is > 0 (i.e. after playback), then read the container's track table: ISO-BMFF `moov → hdlr` scan for `soun`, Matroska `A_` CodecID scan. Exact, instant, no decode. |
| **Verified** | `Untitled project.mp4` (avc1 + mp4a) → `hasAudio: true` and an Audio section; silent `shot-1-sky.webm` → `false`. Parser unit-checked against both files. |
| **Status** | Fixed |

---

## P1 — fixed

| # | Finding | Actual (measured) | Fix | Status |
|---|---|---|---|---|
| 13 | RNNoise says bundled yet shows Download | The model row read "Bundled with the app — no download" and rendered a **Download** button. | Denoise models show a "Built in" pill; no button, because there is nothing to fetch. | Fixed |
| 16 | "Beginner/Pro" reads like a paid tier | A switcher with "Beginner / Pro" implies paid plans. | "**Simple / Advanced**" with tooltips that say both are free and it only changes how many controls are visible. The inspector hint was updated to match. | Fixed |
| 18 | "NEON GLOW" default text preset | A preset labelled Neon with the sample text `NEON GLOW` shouted the brand's bluntest look. | A plain **Glow** preset. | Fixed |
| 19 | Copy: "1 clips" | Projects row printed `1 clips · 1 media` (screenshot `before-settings-1440.png`). | `1 clip · 1 media file`, pluralised properly. | Fixed |

## P1 — deferred, with reasons

| # | Finding | Why deferred |
|---|---|---|
| 7 | Mobile track head ≤120 px / lane ≥270 px at 390 | The 232 px head is a deliberate, previously-measured trade (three tracks stay visible at 390 without horizontal scroll). Shrinking to 120 px would truncate "Audio 1"/"Overlay" and cost tap area. Needs a design decision, not a patch. **Measured:** no horizontal overflow at 390. |
| 8 | Edit sheet stays open after add | Behaviour is intentional in the current flow (multi-add). Auto-close + toast is a UX change that needs a call on which surfaces it applies to. |
| 9 | Mobile home buries the editor | Restructuring the landing page is out of scope for a fix-only release; it is a redesign, and the task says restructure only after P0. |
| 10 | Desktop home is a landing page | Same as 9. |
| 11 | Two blocking modals on first run | Onboarding + What's New both fire. Gating What's New on a version change is easy but changes release-note behaviour; queued with the home work. |
| 12 | "Add to timeline" hidden in kebab | An affordance addition, not a bug: the action exists and works. |
| 14 | Mobile editor hides project name | Deliberate — at 390 px the bar is already full; renaming moved to the More menu. |
| 15 | Desktop top bar has 11 icon-only buttons | Every one has an `aria-label` and a tooltip. Grouping into menus is an information-architecture change, not a fix. |
| 17 | Brand yellow vs iOS-blue accent | `--brand` (yellow) is used only for the logo mark; `--accent` (blue) is used for primary actions, selection and the playhead. Verified they do not compete on any single surface. Unifying them is a rebrand. |

---

## Accessibility

Real axe-core 4.10.2 run (WCAG 2.0/2.1 A+AA) on five surfaces —
**home, editor, editor + clip selected, Text panel, Export panel** — at
1440×900 against the built app. axe was **not** added to `package.json`; the
bundle was read from outside the tree for the run.

| Surface | Before | After |
|---|---|---|
| Home (first run) | 0 | 0 |
| Editor | 0 | 0 |
| Editor + clip selected | 3 (2 critical) | **0** |
| Text panel | 4 (2 critical) | **0** |
| Export panel | 3 (2 critical) | **0** |
| **Total critical** | **6** | **0** |

### What axe found that the static checks missed

| Rule | Impact | Cause | Fix |
|---|---|---|---|
| `button-name` | critical | `Toggle` rendered `role="switch"` with no name when the caller omitted `label` | falls back to the surrounding `InspRow` label, like `Slider`/`Select` |
| `select-name` | critical | three inspector `<select>`s (Font, Blend, crop Ratio) had no accessible name | all use the `Select` primitive, which inherits the row label |
| `nested-interactive` | serious | media cards and timeline clips were `role="button"` while containing real buttons | `role="group"`; still focusable, still keyboard-activatable, selection via `aria-current` |
| `color-contrast` | serious | **the reported 1.19:1** | see below |

### The 1.19:1 caption contrast — finally located

The original report said the caption preview sat at 1.19:1 and I first wrote
that I could not reproduce it. axe found it: **1.19:1 was the Caption preset's
_text outline_**, `#000000` on `rgb(24,25,29)`, not the fill. The black stroke
was what made `#ffe23d` legible, and a stroke that dark is unreadable on its
own. Fixed by lightening the outline rather than the type:

| Preset | Was | Now | Ratio on the panel |
|---|---|---|---|
| Caption outline | `#000000` | `#a08400` | 1.19 → **4.85** |
| Glow outline | `#3a2a00` | `#c4a600` | 1.31 → **7.65** |
| Lower third | white on yellow bar | dark `#141519` on the same bar | 1.71 → **12.2** |

Other accessibility checks: 40 distinct Tab stops in 40 presses from the body,
Shift+Tab reverses, the confirmation takes focus on Cancel and Escape restores
the opener, 0 unlabelled ranges/selects on Export (was 12), no horizontal
overflow at 390px, and `test:a11y` 190/190.

## What I did not do

- **No new dependencies.** Everything above uses platform APIs.
- **No schema changes.** The crash marker moved from IndexedDB to
  `localStorage` for the *live flag*; the marker record and its fields are
  unchanged and old projects still load.
- **No claims about Safari or Firefox.** All verification was Chromium
  (headless) plus the static suites. WebGL/WebGPU paths were not exercised —
  this sandbox has no GPU, so anything GPU-dependent is unverified by me.
