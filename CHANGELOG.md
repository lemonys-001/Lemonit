# Changelog

All notable changes to Lemonit are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project adheres to
[Semantic Versioning](https://semver.org/). Lemonit is free, open source
(GPL-3.0-or-later), local-first, with no accounts, no watermark and no tracking.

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

[1.4.0]: https://github.com/lemonys-001/Lemonit/releases/tag/v1.4.0
[1.3.0]: https://github.com/lemonys-001/Lemonit/releases/tag/v1.3.0
