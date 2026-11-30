# Android app

Lemonit ships as a native Android app (APK) built with [Capacitor](https://capacitorjs.com).
It is the same editor as the web version, wrapped in an Android WebView, with
**every asset bundled inside the APK** — so it runs with no server and no connection.

## Install

1. Download `Lemonit-<version>.apk` from the
   [latest release](https://github.com/lemonys-001/Lemonit/releases/latest).
2. Open the file on your phone. Android asks to allow installs from that source
   (your browser or file manager) — allow it once, then tap **Install**.
3. Launch **Lemonit** from your app drawer.

Requirements: **Android 6.0 (API 23) or newer**, and a recent Android System
WebView / Chrome (the editor uses WebGL2 and WebAssembly).

> The APK is signed with the project's release key, not with a Play Store key, so
> it is distributed as a direct download rather than through Google Play. Keep
> using the same download source so updates install over the existing app.

## What works offline

Everything that matters is inside the package:

| Part | Offline? | Notes |
|------|----------|-------|
| Editor UI, timeline, photo editor | ✅ | Bundled app assets |
| Video decode / encode / export | ✅ | `ffmpeg-core.wasm` bundled |
| AI inference runtime | ✅ | ONNX Runtime + RNNoise `.wasm` bundled |
| Projects, media, autosave | ✅ | Stored on-device (IndexedDB) |
| Exporting files | ✅ | Written to Documents/Lemonit on the device |
| Voiceover recording | ✅ | Microphone, no connection needed |
| Documentation | ✅ | Docs are bundled; the book icon opens them locally |
| **AI model weights** | ⚠️ once | Whisper / MODNet / SpeechT5 download on first use, then cache on-device |
| Update check | ❌ | Needs a connection, by design |

So a fresh install edits, renders and exports video and photos with airplane mode
on. Only the optional AI features that need model weights require one download;
after that they are cached and work offline too. Noise suppression (RNNoise) is
bundled and never downloads anything.

The web version's service worker is deliberately **not** registered inside the
APK: the assets already live in the package, and a service worker could keep
serving stale files after an app update.

## Updates

The app checks for updates itself — no store, no account.

- **On launch** it quietly asks GitHub whether a newer release exists. If there
  is one, a banner appears at the top: *Update available — vX.Y.Z* with a
  **Download** button.
- **Any time**, tap the **`vX.Y.Z · Updates`** chip in the lower-left corner to
  check manually. You get either the update banner or a
  "You're on the latest version" toast.
- **Download** opens the new APK in your browser. Once it downloads, tap it and
  Android updates the app in place — your projects and cached models are kept.

If you are offline the check simply reports that it couldn't reach GitHub; the
editor keeps working normally.

The check compares the version bundled in the APK against the `tag_name` of the
newest GitHub release, and prefers an `.apk` asset when one is attached.

## Where exports are saved

Android's WebView has no browser-style download handler, so the app writes
exports straight to device storage instead:

- **Documents / Lemonit** — the normal location. Files are indexed by the media
  scanner, so rendered videos show up in your gallery and in the Files app.
- If public storage is unavailable (older Android, or a denied permission), the
  app falls back to its own folder,
  `Android/data/com.lemonit.app/files/Lemonit`, and tells you which one it used.

A toast confirms the location after every export. Large renders are written in
chunks, so 4K exports don't run the phone out of memory.

## Permissions

| Permission | Why | When asked |
|------------|-----|------------|
| `INTERNET` | Optional AI model downloads, update check | Install |
| `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` | Voiceover recording | Only when you first record |
| `WRITE/READ_EXTERNAL_STORAGE` | Saving exports to public Documents on **Android 10 and older** | Only on those versions |

Android 11+ uses scoped storage, so no storage permission is needed there. The
app never requests camera or location access. Media you edit is picked through
the system file picker and kept in the app's own on-device database.

## Building it yourself

You need Node 22, JDK 21 and the Android SDK (platform 35, build-tools 35.0.0).

```bash
npm ci
npm run android:apk      # build web app → cap sync → gradlew assembleRelease
```

The APK lands in `android/app/build/outputs/apk/release/app-release.apk`.

Other useful commands:

```bash
npm run android:sync     # rebuild web assets and copy them into android/
npm run icons:android    # regenerate launcher icons from the Lemonit mark
npx cap open android     # open the project in Android Studio
```

CI does the same thing in `.github/workflows/android.yml`: on a `v*` tag (or a
manual run) it builds the web app and docs, syncs them into the Android project,
assembles the release APK, and attaches it to the matching GitHub release.

### Signing

`android/app/lemonit.keystore` is a PKCS12 key committed to the repository so
every build is signed identically — that is what lets a new APK install as an
update over the previous one. It is a public project key, not a secret. For a
private distribution, replace it with your own keystore and load the credentials
from CI secrets in `android/app/build.gradle`.
