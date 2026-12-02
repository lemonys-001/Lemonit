# Public roadmap

Lemonit is a free, local-first video & photo editor. This roadmap is public and
community-driven — priorities shift with feedback. Nothing here is a paid tier;
everything ships to everyone at once.

Legend: ✅ done · 🚧 in progress · 🔜 planned ·  exploring

## Format & media
- ✅ Wide import: MP4/MOV/MKV/AVI/WebM/HEVC/ProRes/VFR, MP3/WAV/AAC/FLAC,
  JPG/PNG/WebP/HEIC/RAW(preview)/PSD(composite)/SVG/GIF/Lottie
- ✅ Export: video, audio-only, image sequences, GIF, PNG/PDF; AV1/VP9/Opus via WebCodecs
- ✅ Auto-fix VFR, rotation, colour space (Rec.709/2020, HDR10/HLG, log)
- ✅ Interchange: FCP7 XML, EDL, FCPXML, CapCut/VN import; SRT/VTT/ASS subtitles
- ✅ Self-hosted FFmpeg documented with build + GPL/patent notes (`docs/codecs.md`)
- 🔜 Full RAW demosaic (currently embedded preview); layered PSD
- 💡 AV1 encode in FFmpeg (needs a threaded core / libaom)

## Core editing
- ✅ Crop/rotate/flip/aspect/canvas background; rich text (fonts, outline, shadow)
- ✅ Ripple/roll/slip/slide, markers, keyframes, masks, chroma key, blending
- ✅ Colour grading (curves, scopes, LUTs), audio mix, beat sync, layouts
- ✅ Logo overlay, intro/outro, countdown, lower thirds (no watermark)
- 🔜 Text gradients / 3D / full RTL shaping; time remapping curves
- 🔜 Multicam, nested timelines, compound clips, bins
- 💡 Screen/webcam recording, auto-zoom

## Reliability & data safety
- ✅ Autosave, crash recovery, undo history surviving restarts
- ✅ Media relink + missing-file handling; cache manager + storage cleaner
- ✅ Local backup/restore + `.lemonit` export to your own storage (no required cloud)
- ✅ Low-end mode, battery saver, frame-time thermal guard; GPU fallback ladder
- 🔜 Incremental/diff backups; cross-device project sync via user-owned storage

## Privacy & open source
- ✅ Local-first editing and on-device AI; no telemetry by default
- ✅ Opt-in crash reports with payload preview; opt-in update checker; no accounts
- ✅ AI provenance labels in export metadata; per-model license docs
- 🔜 Self-hostable optional cloud connectors (opt-in)

## Licensing & assets
- ✅ GPL-3.0-or-later license + rationale (`LICENSING.md`)
- ✅ Full dependency audit (`THIRD_PARTY_LICENSES.md`, reproducible)
- ✅ Per-asset license info (`ASSETS_LICENSES.md`); CC0 SFX/LUTs/icons, OFL Inter
- ✅ Patent-encumbered codecs kept optional/system-provided

## Community
- ✅ Issue/PR templates, CONTRIBUTING, CODE_OF_CONDUCT, this roadmap
- ✅ Free plugin/extension API + docs + GitHub-based community registry (no paid store)
- 🔜 Community template/preset sharing via open repos
- ✅ Optional "Support the project" link (no nag screens)

## Product basics
- ✅ Settings panel, shortcut customization, language switcher, local preferences
- ✅ Opt-in update checker, changelog, prefilled bug-report button
- ✅ Help docs (13 pages), in-app tips
- ✅ Sample projects · 🔜 beginner/pro mode toggle

## Accessibility & international
- ✅ Screen-reader labels, keyboard-only nav, high contrast, scalable UI, reduce motion
- ✅ Community translation files (en/es/hi/te/ar/de), RTL layout, regional formats
- 🔜 More languages; full RTL text shaping in the text engine

## Developer quality
- ✅ Clean module structure; CI (Actions) with 18 test suites; automated render tests
- ✅ README with setup + architecture; per-platform builds (web/desktop/Android)
- ✅ Plugin API docs · 🔜 perf benchmarks; reproducible builds + signed releases
- 💡 Safari/Firefox/real-device GPU & WebCodecs verification matrix

## How to influence this

Open a [feature request](https://github.com/lemonys-001/Lemonit/issues/new/choose)
or start a [discussion](https://github.com/lemonys-001/Lemonit/discussions).
Good first issues are labelled
[`good first issue`](https://github.com/lemonys-001/Lemonit/labels/good%20first%20issue).
