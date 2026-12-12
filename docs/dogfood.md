# Phase 4 — dogfooding the deployed build

The brief was to use Lemonit like a real editor, on the deployed UI, and cut a
20–30 second 1080p 16:9 film: a title, three or more shots including a photo,
two or more cuts and one trim, a transition, an effect, a music bed with a fade
and a caption. Then export MP4 on both engines, play the file, and fix the top
three friction points.

Everything below was done through the interface with real pointer and keyboard
input, not by calling store methods.

## What the film is

| Property | Value |
|---|---|
| Duration | **26.00 s** (transport read `00:26.00`; the MP4 reports 26.0 s) |
| Resolution | **1920 × 1080**, 30 fps, 16:9 |
| File | `Untitled project.mp4`, **16 056 890 bytes (15.31 MB)** |
| Container | MP4, `ftyp isom`, `moov` before `mdat` (faststart) |
| Codecs | `avc1` (H.264) + `mp4a` (AAC) |
| Engine | FFmpeg.wasm |
| Playback | loaded in a `<video>`: 1920×1080, duration 26, clock advances 0 → 2.9 s in 3 s, seeks to 25.8 s, no decode error |

Timeline: nine base video clips (three shots cycled three times, one trimmed
and one split), a 3 s photo beat on an overlay track, a title and a caption on
the text track, and a 26 s music bed under all of it with a 5 s fade-out and a
marker named "Cold open".

## Friction found, in the order it appeared

Each of these was reproduced, root-caused and fixed; each now has a regression
test. The first four are the export chain: they hid behind one another, so the
film could not be exported at all until all four were fixed.

1. **A recording imports as 00:00.** MediaRecorder WebM has no Duration in its
   header, so `video.duration` is permanently `Infinity`; the importer coerced
   that to `0` and placed a 0.2 s clip. Lemonit's own "Record screen or camera"
   produces exactly this shape, so the feature broke itself. Fixed with the
   spec-blessed end-seek (`settleDuration`), also applied to the audio and
   converted-video probes. → `test:media-probe`, 13 assertions.
2. **Silent video counted as having audio.** `hasAudio` defaulted to `true` for
   any non-image asset, so the audio graph referenced `[n:a]` and `amix` for a
   stream that does not exist: *"Stream specifier ':a' … matches no streams"*,
   export code 1. Fixed by measuring the file (`detectVideoAudio`) and by making
   the graph refuse stills and LUTs as audio sources.
3. **The mixdown could go missing.** `inputsToWrite` filtered on `assetId`, and
   the Web Audio `mix.wav` has none, so it was never written: *"mix.wav: No such
   file or directory"*. The mixdown can now also fail softly.
4. **The graph exhausted the wasm heap.** One `concat=n=2` per clip built a
   left-deep chain of eleven nested concat filters for twelve clips; each stage
   queues full 1080p frames. The encode died 4.4 s in with *"Error while
   filtering: Out of memory"*. Joins are now a single `concat=n=N`, xfade stays
   pairwise but its inputs are normalised to `yuv420p` (an RGB input inserted a
   converter that buffered whole frames), x264 gets bounded lookahead and one
   frame thread, and bakes render at 960 wide in 8-bit `argb`.
   → `test:export`, 13 → 23 assertions.
5. **The failure message dropped the reason.** The panel split the error on its
   first newline, discarding the FFmpeg log tail that explains *why* — the user
   saw only "FFmpeg encode failed (code 1)". It now shows the summary plus the
   most useful log line and offers the other engine. (This is how bugs 2–4 were
   found at all; before the change they were invisible outside DevTools.)
6. **The mobile timeline was still cramped.** The earlier density pass shrank
   the lanes but left the track head stacked at 118px, so a track was 119px and
   only two of four tracks were visible at 390×844. The head is now one 44px
   row and a track is 57–65px: four tracks visible, targets unchanged.
   → `test:a11y`, 190 assertions.

## Both engines

- **FFmpeg.wasm** — the export above.
- **WebCodecs** — selected explicitly, the panel reads *"WebCodecs can encode
  video only here — Auto uses FFmpeg so your sound is kept"* and the export
  routes to FFmpeg so the music survives. That is fix #2 from the audit
  behaving correctly on a real project: no silent file, no false success.

## Accepted trade-offs

- Keyframe diamonds stay 28px on touch; they sit inside a 64px lane and a 44px
  target would overlap adjacent keys. The whole diamond row remains tappable.
- Mobile lanes are 56–64px by track kind so a clip body stays ≥44px tall.
- The track head is 232px wide on touch, which is wider than a classic NLE
  head, but it is the price of four 44px targets in one row with full names.
- Bakes render at 960px and are scaled into the 1080p graph. A title or a photo
  pan is unaffected; it is a memory decision, not a quality one.

## Screenshots

`docs/shots/` holds the before/after pairs, captured from a v1.6.0 build and
this branch's build at the same viewport (1440×900 desktop, 390×844 phone):

| File | Shows |
|---|---|
| `before-desktop-editor.png` / `after-desktop-editor.png` | the editor on desktop |
| `after-desktop-settings.png` | Settings, which 1.6.0 could not open with a pointer at all — there is no `before-` pair because the button did not exist outside the mobile More sheet (a probe reported `settings reachable by pointer: false` on 1.6.0, `true` here) |
| `before-mobile-timeline.png` / `after-mobile-timeline.png` | four tracks at 390×844: 119px each with two visible, versus 57–65px each with all four visible |

## What is still platform-limited

- Firefox cannot encode H.264/AAC through WebCodecs, so MP4 there always goes
  through FFmpeg.wasm; Auto picks it and says so.
- The wasm core is 32-bit, so extremely long timelines with many bakes remain
  bounded by heap growth rather than by the machine's RAM.
- iOS Safari caps the wasm heap lower than desktop; long exports are slower for
  that reason, not because of a code path difference.
