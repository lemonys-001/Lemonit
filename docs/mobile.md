# Mobile & touch

Lemonit is a responsive PWA designed to work on phones and tablets as well as
desktops. Install it to your home screen for a full-screen, offline app.

## Install on mobile

- **Android / Chrome**: menu → **Install app** (or the install button in the top
  bar on desktop).
- **iOS / Safari**: Share → **Add to Home Screen**.

Once installed, Lemonit launches full-screen and works offline after the first
load. AI models are cached the first time you use them.

## Layout on small screens

Below ~860px wide, the editor switches to a touch layout:

- The **preview** sits on top, the **timeline** below.
- The left dock becomes a **bottom sheet**: tap a tab in the bottom toolbar
  (Edit, Audio, Text, Effects, AI, Export) to open its tools; tap again or press
  the handle to close.
- Selecting a clip shows an **Adjust** button that opens the clip inspector as a
  sheet.
- The **photo editor** uses the same pattern: the stage and filmstrip stay on
  screen, and the five photo tools open in a bottom sheet.

## Touch gestures

### Timeline
- **Pinch** with two fingers to zoom in / out.
- **Drag the ruler** (or the playhead handle) to scrub.
- **Drag a clip** to move it; drag its **edges** to trim. Drag vertically to
  move it to another track.
- **Tap** a clip to select; long-press / right-click for the context menu.

### Preview
- In **object tracking**, tap the object in the preview to set the track point.

### Photo editor
- **Swipe** the filmstrip horizontally to browse photos.
- **Hold** the *Original* badge to compare before / after.
- Curves and sliders are fully touch-driven.

## Performance tips

- Large 4K videos are heavy on phones. Use **Create proxy** (Edit tab) to edit a
  lightweight 640px copy; exports still use the original.
- AI features run on-device. On phones without WebGPU they fall back to
  WebAssembly (CPU) — slower but functional. Keep clips short for per-frame AI
  (background removal is limited to ≤25s).
- Close other tabs to free memory for big exports.

## Safe areas

Lemonit respects notch / home-indicator safe areas (`env(safe-area-inset-*)`),
so controls are never hidden behind system UI in full-screen mode.
