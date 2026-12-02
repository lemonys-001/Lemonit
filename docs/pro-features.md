# Pro editing features

Lemonit keeps a calm surface for first-time editors and a deep toolset for
power users. Everything here runs **locally in your browser** — no account, no
upload, no watermark.

## Beginner / Pro mode

The top bar has a **Beginner / Pro** switch (on a phone it lives in **More →
Editor mode**).

- **Beginner** hides the advanced inspector sections — perspective / corner
  pin, masks, green-screen keying and keyframes — so a new editor sees only the
  essentials: trim, text, transform, speed, colour and audio.
- **Pro** shows every control.

Your choice is remembered on the device. Switching modes never changes your
project; it only changes how many controls are on screen.

## Record screen or camera

In the **Edit** tab, **Record screen or camera** captures straight into your
library:

1. Pick **Screen** (a screen, window or tab) or **Camera**.
2. Toggle **Microphone** and, for screen capture, **System / tab audio**.
3. **Start recording**, then **Stop & import**.

The finished clip is added to the library and dropped on the timeline. Capture
uses the browser's `MediaRecorder`, so it is **real-time** (not an offline
render) and the container/codec is whatever your browser supports — usually
WebM/VP9 or MP4/H.264. Nothing leaves your device. If a browser lacks
`MediaRecorder` or screen capture, the option explains that instead of failing
silently.

## Motion presets (Ken Burns / auto-zoom)

Select a clip and open **Transform → Motion** for one-tap moves:

- **Ken Burns** — a slow zoom-in with a gentle diagonal drift.
- **Zoom in / Zoom out** — push in or pull back.
- **Pan right / Pan left** — a horizontal drift.
- **None** — removes the motion keyframes.

These write ordinary scale/position keyframes, so the preview and the export
are identical, and you can fine-tune or delete them in the **Keyframes** section
(Pro mode).

## Richer text

The text inspector gained:

- **Gradient fill** — a two-colour gradient with an adjustable angle, on top of
  the solid colour.
- **Letter spacing** — tighten or loosen tracking.
- **Right-to-left** — enables the browser's text shaper for Arabic and Hebrew
  so glyphs join and order correctly.

Gradient and RTL settings are stored in the project and rendered by the same
canvas rasterizer used for export. Older projects open unchanged (the new
fields default to off).

## Preview scrubber

A slim **scrubber** sits under the preview. Click or drag to seek; markers show
as ticks. It is keyboard accessible (arrow keys step a frame, Home/End jump to
the ends) and complements the timeline playhead.

## A note on honesty

These are real, working features, but a few limits are worth stating plainly:
recording quality depends on your browser and hardware; RTL relies on the
browser's shaper (not a full bidi layout engine); and motion presets are
keyframe convenience, not optical-flow interpolation. Lemonit does not claim
features it cannot deliver in a local-first web app.
