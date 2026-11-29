# Lemonit Documentation

**Lemonit** is a free, local-first **video & photo editor** with on-device AI.
It runs entirely in your browser (or as a desktop app) — no backend, no
accounts, no uploads, no watermark. Your media never leaves your device.

> **New in v1.1:** a full [photo editor](photo.html), AI photo tools (background
> removal, auto-enhance), auto color for video, smoother object tracking, a
> refined [mobile & touch](mobile.html) experience, and an
> [Android app](android.html) that works offline and updates itself.

> **Try it now:** the editor is hosted at the site root. Open the
> [editor](../index.html) and start cutting. Install it as an app from the top
> bar to use it offline.

## What you can do

- **Video edit** — multi-track timeline, trim / split / merge / ripple delete,
  keyframe animation, speed & reverse, crop / rotate / flip, transitions,
  filters, color grading with curves, green-screen, masks, blend modes.
- **Photo edit** — exposure / color / curves, crop with aspect presets, rotate /
  flip / straighten, one-tap looks, AI background removal & auto-enhance, export
  to PNG / JPEG / WebP with upscaling.
- **Text & audio** — styled captions and stickers, voiceover recording,
  music/SFX import, volume / fades / EQ, waveforms.
- **AI (on-device)** — auto captions, background removal (video & photo), noise
  suppression, text-to-speech, scene detection, silence removal, auto-reframe,
  object tracking, auto color, upscaling, stabilization.
- **Export** — MP4, WebM, GIF, MP3 up to 4K, with GPU acceleration where
  available and a WebAssembly fallback everywhere else.

## Guides

| Page | What's inside |
|------|---------------|
| [User guide](user-guide.html) | Importing, the timeline, editing tools, text, effects, audio |
| [Photo editor](photo.html) | Adjust, crop, looks, AI photo tools, exporting photos |
| [AI features](ai.html) | Every AI tool, model sizes, offline use, privacy |
| [Exporting](export.html) | Formats, resolutions, engines, social presets |
| [Shortcuts](shortcuts.html) | Keyboard, mouse and touch reference |
| [Mobile & touch](mobile.html) | Installing on phones, touch gestures, performance |
| [Android app](android.html) | Installing the APK, offline use, in-app updates, building it |
| [Architecture](architecture.html) | How the engine, WebAssembly and workers fit together |
| [Desktop apps](desktop.html) | Native builds for Windows / Linux / macOS |
| [FAQ & troubleshooting](faq.html) | Browser support, common issues, privacy |

## Quick start

1. Open the editor and drop a video into the **Edit** tab (or onto the timeline).
2. Drag the clip onto a track. Press **Space** to play, **S** to split at the
   playhead, **Del** to remove.
3. Select a clip to reveal its settings in the inspector on the right.
4. Open the **Export** tab, pick a format, and hit **Export**. The file is
   rendered on your device and downloaded — nothing is uploaded.

## Privacy in one line

Everything — decoding, editing, encoding, AI — happens locally. The only
network requests Lemonit ever makes are to **download AI model weights** (once,
then cached), to **load the app itself**, and — in the Android app — to
**check for updates**. See the [FAQ](faq.html#privacy).
