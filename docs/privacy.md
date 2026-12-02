# Privacy & reliability

Lemonit is **local-first**. Your footage, projects, presets and settings live on
your device. There is no backend, no account, no analytics and no watermark.

## What stays on your device

- **Media and projects** are stored in the browser's IndexedDB. Nothing is
  uploaded to edit, preview or export.
- **Autosave** writes your project locally as you work (the debounce window is
  configurable in Settings → Data). A recovery prompt offers the last autosave
  if a session ends unexpectedly.
- **Backups** — Lemonit keeps a small rolling set of local project backups
  (the limit is configurable). You can also export a `.lemonit` file at any
  time as a portable, offline copy.
- **Presets, bins, keymap, language and theme** are local preferences.
- **AI models** (captions, background removal, speech, denoise) are downloaded
  on demand from their original hosts and then cached locally; inference runs
  on your device. Model downloads are the only large network fetches, and they
  are optional.

## What can leave your device (only if you ask)

- **Crash reports** are **off by default**. When enabled, Lemonit only prepares
  a GitHub issue draft that you can read and edit before submitting — it never
  sends anything silently. Settings → Privacy lists exactly what is *never*
  included.
- **Update checks** are opt-in. The native app can check GitHub for a newer
  release; the web app updates via its service worker.
- **Plugins** are installed explicitly by you, with a consent dialog that shows
  each requested permission and the code's source. A plugin with the `network`
  permission can make requests; one without it cannot.

## Reliability notes

- The preview compositor is WebGL; if a GPU context is lost or refused, Lemonit
  explains the real reason and offers a retry rather than showing a black box.
- Export runs in-browser (FFmpeg/WebCodecs). Very long or high-resolution
  exports are memory-bound by the browser; the export panel warns about known
  limits per format.
- Storage persistence is requested where the browser supports it, so the
  browser is less likely to evict your projects under storage pressure.

## Honest limits

Lemonit does not claim end-to-end encrypted cloud sync, real-device GPU
certification across every browser, or provenance signing (C2PA). Optional
cloud features are designed to be self-hostable. When a capability is partial
(for example RAW = embedded preview, PSD = composite), the docs and the app say
so plainly.
