# Lemonit — product audit (Phase 0)

**Version audited:** 1.6.0 · **Date:** 2026-11-29 · **Method:** live app in headless
Chromium (1440×900 and 390×844), real clicks and drags, plus source reading. Every
finding below was reproduced; none is inferred from the code alone.

> Status: **shipped as v1.7.0** (<https://github.com/lemonys-001/Lemonit/releases/tag/v1.7.0>).
> All six findings are fixed, with a regression test or browser probe each; the
> two Phase-3 additions (per-clip re-link, named markers) shipped with them.
> Phase 4 then dogfooded the deployed build and found six more defects — four of
> which independently blocked exporting a real 26-second film. Those are in
> [`dogfood.md`](./dogfood.md) and also shipped in 1.7.0.

Baseline health is good: `tsc -b` clean, 23/23 node suites green, no console errors on
a normal session, no horizontal overflow at 390×844, autosave survives reload.

---

## Findings

Severity: **S1** data loss / broken core promise · **S2** feature broken in normal use
· **S3** truthful-but-rough UI · **S4** nit.

| # | Screen / control | Expected | Actual | Sev | Status |
|---|---|---|---|---|---|
| 1 | Export → MP4 (Auto engine) with a **still image** on the timeline | An MP4 whose still is visible | Toast: *"Export failed: FFmpeg encode failed (code 1)"*; log ends `media_asset_*.png: No such file or directory`. Reproduced from a fresh profile with one imported PNG. | **S1** | Write every input with `assetId` into the wasm FS, whatever its `kind` (`'image'` today, `'media'` only before). Add a unit test that asserts *all* asset-bearing inputs are writable, not just the ones the graph test fabricates. |
| 2 | Export panel → engine chip (MP4) | Matches what the export will do | Says **"WebCodecs unavailable — using FFmpeg.wasm"**; the export in the same panel reports **"via WebCodecs (GPU)"**. The chip checks a *combined* A+V probe (`webCodecsSupport`), while the MP4 path silently exports **video-only** when AAC is missing — the engine label then claims GPU success on a silent file. | **S2** | Split the probe into video/audio capability. Audio unavailable ⇒ say so on the panel ("MP4 will be silent — this browser has no AAC encoder; use FFmpeg for sound") and offer the FFmpeg engine, instead of an unqualified success. |
| 3 | Settings → Shortcuts tab (rebinding) | Every shortcut in the help sheet is rebindable | The registry (`lib/keymap.ts` `BINDINGS`) has **no entry** for `D` (keyframe), `Shift+D` (auto-key), `Alt+[`/`Alt+]` (keyframe nav), `d/D` canvas tools, `+`/`-` zoom, `←`/`→` step, `Alt+S` solo, `Shift+T`, `M`, `F`, `Ctrl+D`… they are documented but not rebindable; the tab lists a shorter set. | **S2** | Add the missing actions to `BINDINGS` and make the tab render *from* that registry so the two lists can never drift. Regression test: every row in the help sheet has a binding entry. |
| 4 | Keyboard shortcuts dialog (`?`) | No React warnings | Console: *"Encountered two children with the same key, `Esc`"* — `SHORTCUTS` lists `Esc` twice. | **S3** | Key rows by index or merge the duplicate `<kbd>` value. |
| 5 | Mobile (390×844) editor timeline | Several tracks visible | **184px per track**: the 4 track-head buttons become a 2×2 grid of 44px targets *and* the lane grows to 104px, so only ~2 tracks fit; mastering 4+ tracks means constant scrolling. | **S2** | Keep a **44px hit area** but not a 44px visual grid: stack the track head as a single 44px row of 4 icon buttons (+44px lane) or collapse secondary buttons (mute/lock) behind one menu; target ≤112px per track. |
| 6 | Mobile home → "Import media" on the four project-shape cards | 44px touch target | 175×32px — below the floor the rest of the app enforces. | **S4** | `min-height: var(--tap)` on coarse pointers. |

**Checked and passing (no action):** import → edit → reload → export lossless (#persistence
probe: 5 clips restored); photo-mode crash + persisted-mode lockout (ErrorBoundary clears
`lemonit-mode` and offers "Back to video"); FFmpeg core is the ESM build with a build-time
guard; export errors surface real text (never `"undefined"`); autosave waits for
`projectLoaded` and surfaces failures with a recovery hint; clip overlap resolution exists;
no undefined CSS tokens (6 flagged vars all have fallbacks); J/K/L shuttle, marquee
multi-select, copy/cut/paste, ripple/roll/slip/slide, markers + shortcuts, transition edge
badges, bins, render queue, version history/backups, waveform/vectorscope, RTL text,
Beginner/Pro — all present and wired. **Also verified working:** the keyframe diamond
button (adds a key), `D` (removes it), `Shift+D` (arms auto-key).

---

## Ranked plan (impact ÷ effort)

| Rank | Work | Why now | Effort |
|---|---|---|---|
| **1** | **Fix still-image/mixed export** (#1) + a unit test that every asset-bearing graph input gets written | "Export fails" is the one failure users can't work around. | S |
| **2** | **Truthful engine reporting** (#2) | The panel currently contradicts itself and can ship a silent MP4 while claiming GPU success. | S |
| **3** | Register every advertised shortcut for rebinding (#3) | Documented shortcut that Settings can't rebind is a promise gap. | S |
| **4** | **Mobile timeline density** (#5) + the 32px shape-card buttons (#6) | The phone layout shows ~2 tracks; every mobile user pays this. | M |
| **5** | Shortcuts-dialog duplicate key (#4) | Cleanup. | XS |
| **6** | High-impact gaps *not yet shipped* — **(a)** per-clip “replace media” on a missing source (relink lives only in Settings today); **(b)** named/coloured markers with a marker list | The remaining workflow frictions found in dogfooding. | M each |

Deliberately **not** doing in this pass: nested sequences / multicam (schema churn,
hard to keep old `.lemonit` files readable), 3D text, signed builds.

---

## Evidence

Probes live in `tmp-test/` (git-ignored): `audit-ui.mjs`, `audit-dead-controls.mjs`,
`audit-controls2.mjs`, `audit-persistence.mjs`, `audit-mobile.mjs`,
`audit-export-matrix.mjs`, `audit-export2.mjs`, `audit-wc-webm.mjs`,
`repro-graph.mjs`. Screenshots: `audit-*.png`.

---

## Outcome (1.7.0)

| # | Fix | Proof |
|---|---|---|
| 1 | Every asset-bearing graph input is written (stills, still overlays, LUTs) via `inputsToWrite()` | `test:export` (13) + browser: the exact repro now reports *"Exported Untitled project.mp4 (230.1 KB) via FFmpeg.wasm"* |
| 2 | WebCodecs video/audio capability split; Auto keeps audio by using FFmpeg; explicit WebCodecs labelled `· silent` with a one-click switch | `test:export` + browser with a synthesised VP8+Opus clip: toast *"…avc1.42003e · silent"*, panel warning shown |
| 3 | All documented shortcuts are registry entries; groups render from the registry | `test:shortcuts` (17) + browser: rebind Keyframe→F9, press F9, keyframe lands |
| 4 | Esc documented once | `test:shortcuts` duplicate check |
| 5 | Phone tracks 184px → ~113px; shape-card buttons 32px → 44px | 390×844 probe: no overflow, zero controls under 44px |
| 6 | Desktop Settings button + Escape/focus behaviour; per-clip Re-link; named/coloured markers with migration | browser probes `verify-settings-entry`, `verify-relink`, `verify-markers`; `test:markers` (33) |

Deliberately deferred: nested sequences / multicam (schema churn against old
`.lemonit` files), 3D text, signed builds — see the ranked plan above.
