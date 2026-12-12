# Lemonit 1.7.1 — final report

**Shipped:** <https://github.com/lemonys-001/Lemonit/releases/tag/v1.7.1> —
32 assets, built from `a1fa2ea` on `main`. Pages, Android APK and Release all
green.

**One thing went wrong on the way, and it is in this report rather than in a
deleted branch:** the first merge of `main` left conflict markers inside the
three workflow files. Git auto-merged them without flagging a conflict, so
nothing reviewed them, and the v1.7.1 tag I cut failed instantly. I retracted
the tag, fixed the YAML (PR #17), added a gate that walks the tree for conflict
markers, and re-tagged from the corrected commit. The gate is the lasting part:
it would have caught the mistake before the tag existed.

Follow-up to the 1.7.0 audit. No features were added. Six P0 defects that made
the product look broken were found, reproduced, and fixed, together with the
accessibility problems a real axe run surfaced and one audio bug found while
verifying the inspector.

## Provably fixed

Each line was measured before and after through the running app. The numbers
are in `docs/test-log-1.7.md`; the full finding table with repro steps is in
`docs/audit-1.7.md`.

| # | Was | Now | Evidence |
|---|---|---|---|
| 1 | "Start a new project?" rendered **under** Projects (both `z-index: 100`) | confirm at `z 102` over Projects `101`, focus on Cancel, Cancel is a no-op | `after-confirm-1440.png`, probe |
| 2 | **Every** clean reload offered crash recovery | clean reload silent; a killed renderer still offers it and restores the autosave | `verify-p02.mjs`: 4/4 |
| 3 | Tab blocked app-wide (`prevented: true`, focus stuck on `BODY`) | 40 distinct stops in 40 presses, Shift+Tab reverses, Escape restores | probe |
| 4 | Settings at `x=0 y=520 560×380` — a `.modal-scrim` class with no CSS rule | `440,260` centred at 1440×900; `12,169` in-viewport at 390×844 | `after-settings-*.png` |
| 5 | A WAV offered Transform, Ken Burns, Crop, Perspective, Mask, Blend | audio shows Trim, Speed, Audio, Keyframes — on desktop **and** mobile | `after-audio-inspector-*.png` |
| 6 | Export CTA at `y=925` in a 900px viewport | pinned footer at `y=728`; 0 unlabelled ranges/selects (was 12) | `after-export-*.png` |
| — | Every imported video reported `hasAudio: false` | container read directly: MP4+AAC → `true`, silent WebM → `false` | `unit-hasaudio.mjs` |
| — | 6 axe **critical** violations across 4 surfaces | **0** violations of any impact on 5 surfaces | `axe-audit.mjs` |
| — | the reported **1.19:1** caption contrast | it was the Caption preset's *outline*; now 4.85, 7.65 and 12.2:1 | `axe-contrast.mjs` |

Regression cover: `npm run test:acceptance` (31 checks, wired into CI) pins the
*cause* of every item above, and `verify-no-regress.mjs` re-drove import,
copy/paste, Shift+M, J/K/L, multi-select and text-add with zero console errors.

Gates: `typecheck` clean, `build` clean, **28/28 suites pass**.

## Platform-limited

- **Browser coverage.** Everything was verified in Chromium. Safari and Firefox
  are **not** claimed: neither was available here, and the sandbox cannot
  install one. The code paths that differ (`mozHasAudio`, `audioTracks`) are
  feature-detected and unchanged, but untested.
- **GPU paths.** No WebGL/WebGPU in this sandbox, so canvas/WebGPU rendering,
  scopes and the WebCodecs encoder were exercised only through their
  fallbacks. The export engine picker still falls back to FFmpeg, which the
  existing suites cover.
- **Native shells.** The Android APK and Electron builds are produced by CI;
  I did not run them on a device, so “works on Android” is a CI statement, not
  a hands-on one.
- **Real-device touch.** 390×844 was emulated with touch events and a mobile
  UA. That catches layout and target size, not real-thumb ergonomics.

## Next, if this continues

Ordered by what a user is most likely to hit:

1. **#10/#9 home restructure** — the desktop home is still a landing page, and
   on a phone the editor is buried below it. This is the largest remaining
   trust gap and needs a design pass, not a patch.
2. **#11 first-run gating** — onboarding and What’s New both fire on first run;
   gate the latter on a version change.
3. **#15 top-bar menus** — 11 icon buttons with labels and tooltips, but no
   grouping. An information-architecture change.
4. **#8 Edit sheet auto-close** — needs a decision on which surfaces close.
5. **#7 mobile track density** — measured as deliberate today (no horizontal
   overflow at 390 with four tracks); revisiting it means trading label
   legibility for lane width.
6. **#17 accent unification** — currently brand yellow is logo-only and blue is
   the action colour; unifying them is a rebrand.

## Deferred on purpose

`docs/audit-1.7.md` lists every deferred item with its reason. None were
dropped silently, and none were marked fixed without a measurement.

## What I would not claim

- I did not add a dependency for axe; it ran from a temporary copy, so CI does
  not repeat it. The 31 static acceptance checks are the CI-enforceable part.
- The mobile "audio inspector" screenshot initially captured the timeline
  instead of the inspector. That was a script bug, not a product bug — fixed
  and re-shot. It is mentioned because the first version would have been a
  dishonest "after".
