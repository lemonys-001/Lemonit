# Changelog

All notable changes to Lemonit are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project adheres to
[Semantic Versioning](https://semver.org/). Lemonit is free, open source
(GPL-3.0-or-later), local-first, with no accounts, no watermark and no tracking.

## [1.7.1] — 2026-12-12

Trust-breaker pass on a live audit of 1.7.0 (`docs/audit-1.7.md`). No new
features: six P0 defects that made the app look broken, plus the audio-detection
bug found while verifying them. Every finding was reproduced through the UI
before it was fixed.

### Fixed
- **Tab did nothing, anywhere.** `SettingsPanel` stays mounted while closed and
  installed the shared focus trap with a null root, so the trap found zero
  focusables and called `preventDefault()` on every Tab the app received.
  `useDialog` now takes an `enabled` flag, does nothing without a root, and
  falls through to native Tab when a dialog contains nothing focusable. A
  closed Settings also no longer loses the opener it should restore focus to.
  Measured: 40 distinct stops in 40 presses from the body.
- **Confirmations rendered *under* the dialog that raised them.** Overlays were
  all `z-index: 100`, so DOM order won and "Start a new project?" was invisible
  behind Projects. Overlays now take a stacking depth on mount (confirm 102 vs
  Projects 101) and focus lands on Cancel.
- **Every clean reload offered "Recover your last session?"** The crash marker
  was written during `pagehide` with an async read-modify-write that unload
  killed, and the next session overwrote the marker before detection read it.
  The crash signal is now a synchronous `localStorage` flag, and a new session
  waits for detection to finish. Clean reloads are silent; a killed tab still
  offers recovery and restores the autosave.
- **Settings opened as a 560×380 box in the bottom-left corner.** It rendered
  inside `class="modal-scrim"`, a class with no CSS rule anywhere, so it fell
  into document flow. It now uses the shared centred overlay: `440,260` at
  1440×900, in-viewport at 390×844.
- **Audio clips offered visual-only controls.** A WAV showed Transform, Ken
  Burns, Frame, Blend, Crop, Perspective, Mask and position keyframes — all
  silent no-ops. The inspector is type-aware; audio gets Volume, fades, EQ,
  enhancer and speed, and opens the Audio section by default.
- **The export button was below the fold.** `y=925` in a 900px viewport. The
  action is now a sticky, safe-area-aware footer: `728`.
- **Every imported video claimed it had no audio.** `detectVideoAudio`
  short-circuited on `webkitAudioDecodedByteCount`, which Chromium reports as
  `0` before playback, and its fallback could not demux a video container. It
  now reads the container's track table (MP4 `moov → hdlr`, Matroska `A_`
  CodecID). An MP4 with an AAC track imports `hasAudio: true`, so Audio,
  Detach audio, beat detection and the export pre-flight are correct.
- **~48 sliders and selects had no accessible name.** `InspRow` and `Field`
  associate their visible label via `htmlFor`, `Slider` emits `aria-valuetext`,
  and a new `Select` inherits its field's name. Export measured 0 unlabelled.

### Changed
- **"Beginner / Pro" → "Simple / Advanced"**, with tooltips that say both are
  free and the switch only changes how many controls are shown. It read like a
  paid tier, which Lemonit does not have.
- The "Neon" text preset is a plain **Glow** — the `NEON GLOW` sample shouted.
- RNNoise is marked **Built in** instead of offering a Download it never needed.
- Projects rows say "1 clip · 1 media file" instead of "1 clips".

### Added
- `npm run test:acceptance` — 31 static checks pinning each cause above, wired
  into the CI suite list.
- `docs/audit-1.7.md` and `docs/test-log-1.7.md`, plus before/after screenshots
  in `docs/shots/audit-1.7/`.

### Known limits
- Deferred P1 items are listed with reasons in `docs/audit-1.7.md` (mobile
  control density, home restructuring, top-bar menus, first-run modal gating,
  accent unification).
- The reported 1.19:1 caption-preview contrast could not be reproduced against
  the built app and is left open rather than claimed fixed.
- Safari/Firefox and GPU render paths were not exercised in this pass.

## [1.7.0] — 2026-12-12

A correctness pass driven by a live audit of 1.6.0 (`docs/audit.md`): the two
ways an export could quietly disappoint, the keyboard surface that was wider
than the settings for it, and two long-standing workflow gaps.

### Fixed
- **Still images broke every FFmpeg export.** Stills are tagged `kind: 'image'`
  by the graph builder while the exporter copied only `kind === 'media'`, so a
  photo on the timeline never reached the wasm filesystem:
  `media_….png: No such file or directory` → "Export failed: FFmpeg encode
  failed (code 1)". Every asset-bearing input is now written, and `test:export`
  pins the invariant (stills, still overlays, LUTs).
- **The export panel contradicted itself about WebCodecs.** The engine chip
  probed video *and* audio together, so a browser without an AAC encoder read
  "WebCodecs unavailable" while the export in the same panel ran the WebCodecs
  path, produced a **silent** MP4 and reported plain GPU success. Capability is
  now split: Auto keeps your sound by choosing FFmpeg, and an explicit
  WebCodecs export is labelled `· silent` with the reason and a one-click
  "Switch to FFmpeg and re-export".
- **The shortcuts help sheet listed `Esc` twice**, a React duplicate-key
  warning on every open. One row now.
- **Settings could not be reached with a pointer on desktop** — the gear only
  existed inside the mobile More sheet. `Ctrl+,` worked; the toolbar now has a
  Settings button too. Settings also ignored Escape and dropped focus on close;
  it uses the shared dialog behaviour now (Escape closes, Tab is trapped, focus
  returns to the opener).
- **Scripted escape from the old marker shape** — see the marker migration.

### Added
- **Every documented shortcut is rebindable.** Settings→Shortcuts rendered 32
  actions while the help sheet advertised many more (D, Shift+D, Alt+[/],
  arrows, zoom, G, F, Q/W, Alt+S, Ctrl+Shift+V…). They are registry entries now
  (`native: true` marks combos the built-in handler owns, and only those
  defaults are swallowed when an action moves), the missing commands exist, and
  the list renders its groups from the registry so it cannot drift again.
  `test:shortcuts` enforces registry ↔ command ↔ help-sheet parity.
- **Per-clip “Re-link file…”** in the inspector when a clip's media is gone —
  it says which file and that re-linking fixes every clip using it, then writes
  the blob back under the same asset id. Previously this lived only in
  Settings→Data and the timeline just showed black frames.
- **Named, coloured markers** with a list in the Layers panel: jump, inline
  rename, six colour swatches, remove. Ruler flags and scrubber ticks take the
  colour; labels and tooltips take the name. Old projects keep loading:
  `migrateMarkers()` lifts legacy `number[]` on every load path (IndexedDB,
  `.lemonit`, interchange) and is idempotent — the file version stays 1.

### Fixed — found by dogfooding
A real 26-second 1080p film (three shots, a photo, a title, a caption, a
crossfade, a look and a music bed) could not be exported at all. Four defects
sat behind one another; each now has a regression test. Full account in
`docs/dogfood.md`.

- **Recordings imported as 00:00.** A MediaRecorder WebM has no duration in its
  header, so `video.duration` is `Infinity`; it was coerced to `0` and the clip
  was placed at 0.2 s. Lemonit's own “Record screen or camera” produces exactly
  that shape, so the feature broke itself. The real duration is recovered by
  seeking past the end, for video, audio and converted files.
- **Silent video was treated as having audio**, so the FFmpeg audio graph
  referenced a stream that does not exist (*“matches no streams”*) and the
  export failed outright. Audio presence is now measured from the file.
- **The audio mixdown could disappear**: `mix.wav` was never written because it
  has no asset id, giving *“mix.wav: No such file or directory”*. The mixdown
  may also fail softly and fall back to FFmpeg's own mixing.
- **A long timeline exhausted the 32-bit wasm heap.** One concat per clip built
  a chain of eleven nested filters; it now emits a single `concat=n=N`,
  normalises crossfade inputs, bounds the x264 lookahead and renders bakes at
  960px in 8-bit.
- **Export errors hid the reason.** The panel kept only the first line of the
  FFmpeg error; it now shows the explanatory line beside the summary.
- **Phone tracks were still cramped.** The earlier pass shortened the lanes but
  left the track head stacked at 118px. It is one 44px row now: a track is
  57–65px instead of 119px, so four tracks fit at 390×844 where two did.

### Changed
- **Phone timeline density.** A track cost 184px (44px name row + 2×2 grid of
  44px buttons + 104px lane) so barely two tracks fit at 390×844. The name is a
  label, not a target, so it shares one text line; the four buttons keep the
  full 44px floor; lanes return to desktop heights. Tracks are ~113px — three
  where two used to fit. The home screen's four shape-card "Import media"
  buttons (the only 32px controls in the app) now meet the 44px floor.
- Version bumped to **1.7.0** (web, lockfile, Android `versionCode 10700`).

## [1.6.0] — 2026-11-29

Direct manipulation on the preview canvas — edit by dragging, not by typing
numbers into a panel. Everything here works in Beginner mode too.

### Added
- **Transform gizmo.** Select a layer and a box appears right on the frame:
  drag the body to move, a corner to resize, the top handle to rotate. Shift
  locks movement to one axis / snaps rotation to 15°; Alt opts out of centre
  snapping. A live readout shows X/Y, scale or angle while you drag, and the
  whole gesture is a single undo step.
- **One-tap keyframes.** A diamond button in the preview (or `D`) keys position,
  size, rotation and opacity at the playhead; tap again to remove them. Animated
  properties dragged on the canvas update their key at the playhead instead of
  fighting the animation.
- **Auto-key mode.** Arm it with the toolbar toggle or `Shift+D` and every canvas
  transform edit records a keyframe automatically. Persisted per device.
- **Draggable timeline keyframes.** The keyframe diamonds on a clip are now live
  buttons: click to jump the playhead to a key, drag to retime every property
  keyed there (one undo step). `Alt+[` / `Alt+]` hop between keys.
- New palette commands: keyframe transform, toggle auto-key, next/previous
  keyframe. New `test:gizmo` suite (60 checks) wired into all CI workflows, plus
  a browser acceptance probe for the gizmo.

### Changed
- Version bumped to **1.6.0** (web, lockfile and Android `versionCode 10600`).
- Keyframe diamonds are grouped per unique time and reachable by keyboard.

## [1.5.0] — 2026-11-29

A second feature-parity batch, plus the first GitHub Release since 1.2.1.

### Added
- **Loop & repeat.** Repeat the selected clip ×2 / ×3 from the context menu,
  the inspector, or the command palette; later clips ripple to make room and
  the whole repeat is one undo step.
- **Fit / Fill framing.** One tap to letterbox a clip inside the frame (Fit) or
  scale it to cover the frame with a centre crop (Fill), using the renderer's
  own contain-fit math so preview and export agree.
- **Media bins.** Organise the library into named bins, filter by bin, move
  clips between bins, and rename or delete bins — like a classic project panel.
- **Shareable style presets.** Save a text style or colour look, apply it to any
  clip, and export/import the whole preset library as a small JSON file. Text
  presets never carry the words; looks never carry a local LUT id.
- **Preview guides.** Rule-of-thirds and title/action-safe overlays (visual
  only, never exported), cycled from the preview or the palette.
- **Loop playback.** A toggle that wraps preview playback at the timeline end.
- **What's New.** Bundled, once-per-version release notes (no network), also
  reachable from Settings → About.
- New palette commands: repeat ×2/×3, fit/fill frame, cycle guides, toggle loop.
- New `test:features` suite (54 checks) wired into all CI workflows.

### Changed
- Version bumped to **1.5.0** (web, lockfile and Android `versionCode 10500`).
- Docs: Pro features page expanded; new privacy & reliability page.

## [1.4.0] — 2026-11-29

A polish and feature-parity release: a calmer, more capable editor.

### Added
- **Beginner / Pro mode.** A top-bar switch (and **More → Editor mode** on
  mobile) hides advanced inspector sections for new editors and reveals them
  for power users. Remembered on the device.
- **Screen & camera recording.** Capture a screen/window/tab or the camera,
  with optional microphone and system audio, straight into the library and
  timeline via the browser's `MediaRecorder`. Local-only, real-time.
- **Motion presets.** One-tap Ken Burns, zoom in/out and pan left/right in
  **Transform → Motion**, written as ordinary keyframes so preview and export
  match.
- **Richer text.** Two-colour **gradient fill** with adjustable angle,
  **letter spacing**, and a **right-to-left** shaping hint for Arabic/Hebrew.
- **Preview scrubber.** A keyboard-accessible seek bar under the preview with
  marker ticks.
- **Pro features docs page** and this changelog.
- New `test:polish` suite (motion, recording helpers, text defaults,
  normalization, sample coordinates), wired into all CI workflows.

### Changed
- **Visual design pass.** Layered surfaces and depth, accent glows on the
  primary/play buttons, filled sliders, colour-coded timeline tracks, a glowing
  playhead, hover-lift cards on Home, and a refined toolbar/modal motion.
- **Cleaner timeline.** Keyframe diamonds now appear on hover/selection instead
  of cluttering every clip; labels get a legibility scrim and trim grips sit at
  the clip edges.
- Version bumped to **1.4.0** (web, lockfile and Android `versionCode 10400`).

### Fixed
- **Sample projects render correctly.** Text clips used a normalized
  0.5 = centre coordinate, but the engine treats `clip.x/y` as centre offsets;
  samples now use the offset convention so titles are centred and on-screen.
- Samples open on a frame where the first title is faded in, instead of the
  black `t=0` of a fade-in.
- Countdown sample description no longer relies on glyphs that can render as
  tofu boxes.
- Older text clips normalize forward to include the new gradient/RTL fields.

## [1.3.0]

### Added
- **Free, open plugin API** with a permission-gated runtime, a consent dialog,
  and a community registry (lower-third, title-card and social-preset plugins).
- **Built-in sample projects** (title & lower third, vertical social reel,
  countdown) generated entirely from text — no media, CC0, offline.
- **Data-safety** tools: autosave recovery, local backups and a settings/privacy
  panel.
- Broad **format support** (HEVC/ProRes/RAW preview/PSD composite/SVG/GIF/Lottie,
  subtitle and font import, XML/EDL interchange) with honest capability notes.
- **Licensing** clarity: GPL-3.0-or-later, third-party and asset license
  manifests, and a compatibility check.

## Earlier

See the Git history and `ROADMAP.md` for the foundation: the WebGL compositor,
timeline editing, on-device AI (captions, background removal, TTS, denoise), the
photo editor, the export catalogue, and Android/desktop packaging.

[1.7.0]: https://github.com/lemonys-001/Lemonit/releases/tag/v1.7.0
[1.6.0]: https://github.com/lemonys-001/Lemonit/releases/tag/v1.6.0
[1.5.0]: https://github.com/lemonys-001/Lemonit/releases/tag/v1.5.0
[1.4.0]: https://github.com/lemonys-001/Lemonit/releases/tag/v1.4.0
[1.3.0]: https://github.com/lemonys-001/Lemonit/releases/tag/v1.3.0
