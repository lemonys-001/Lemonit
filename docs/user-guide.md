# User guide

The layout is the same on every device: **preview** on top, **timeline** below,
a **tab bar** at the bottom (Edit · Audio · Text · Effects · AI · Export), a tool
**dock** on the left, and a contextual **inspector** on the right that appears
only when a clip is selected. On phones the dock and inspector open as bottom
sheets.

## Importing media

- Open the **Edit** tab and click **Import media**, or drag files anywhere onto
  the app. Supported: video, audio, images, and `.cube` LUTs.
- Imported files appear in the **Library**. Click a card (or drag it onto the
  timeline) to add it. Video/audio append to a track; images become 4-second
  overlay clips.
- Large videos can get a **proxy** (a smaller working copy) from the card menu
  to keep the timeline smooth. The original is always used for export.
- Set the **project shape** (16:9, 9:16, 1:1, 4:5) at the top of the Edit tab.

## The timeline

- **Tracks** stack top-to-bottom: text/overlay tracks render above video tracks.
  Add tracks with the **+** button; each track has mute, hide, lock and remove.
- **Move** a clip by dragging it; drag vertically to move it to a compatible
  track. **Trim** with the handles on either end.
- **Snapping** pulls edges to other clips, the playhead and markers (toggle with
  the magnet button). **Zoom** with Ctrl/⌘ + wheel, pinch on touch, or +/−.
- **Right-click** a clip for split, duplicate, merge, reverse, freeze frame,
  detach audio, delete and ripple delete.
- The **playhead** scrubs by dragging the ruler. Waveforms and thumbnails are
  drawn on clips automatically.

## Editing a clip (inspector)

Select a clip to open the inspector. Sections appear based on the clip type:

- **Transform** — position, scale, rotation, opacity, flip, blend mode, crop.
- **Speed & time** — 0.1×–4× speed, reverse, quick speed chips.
- **Color** — exposure, contrast, saturation, temperature, tint, gamma,
  vignette, blur, sharpen, plus an interactive **RGB curves** editor and looks.
- **Green screen** — enable chroma key, pick the key color, tune similarity and
  smoothness.
- **Mask** — rectangle or ellipse with feather and invert.
- **Audio** — volume, fade in/out, 3-band EQ (for clips with sound).
- **Keyframes** — move the playhead inside the clip, set a value, then tap the
  diamond to keyframe position, scale, rotation, opacity or volume over time.

### Split, merge, ripple

- **Split (S)** cuts the selected clip(s) at the playhead.
- **Merge** joins adjacent clips from the same source.
- **Ripple delete (Shift+Del)** removes a clip and closes the gap by shifting
  everything after it left.

### Freeze frame & detach audio

- **Freeze frame (F)** grabs the current frame as an image and inserts a still.
- **Detach audio** splits a video's sound onto its own audio track so you can
  edit or replace it independently.

## Text & stickers

- **Text** tab → **Add text**, or pick a styled preset (Title, Subtitle, Caption,
  Neon, Typewriter, Lower third). Emoji **stickers** are one tap.
- In the inspector edit content, font, size, weight, color, outline, background,
  alignment and animation (fade, rise, pop, typewriter, slide).
- Use **AI → Auto Captions** to generate timed captions from speech, then export
  them as **SRT**.

## Effects

- **Transitions** apply between a clip and the next one (crossfade, fade to
  black/white, wipes, slides, circle, zoom, pixelize). Set the duration.
- **Looks** are one-click filter presets; fine-tune in the inspector's Color
  section or import a **.cube LUT**.

## Audio

- **Audio** tab → **Record voiceover** plays the timeline while you speak; the
  take lands at the playhead. **Import audio** adds music/SFX.
- Adjust volume, fades and EQ per clip in the inspector or the Audio tab.
- For cleanup, use **AI → Noise Suppression**.

## Projects & autosave

- Projects **autosave** to your device (IndexedDB) as you edit.
- **Projects** (top bar) lists saved projects, and lets you start new ones.
- **Export current** writes a `.lemonit` file (a ZIP containing the project and
  its media) to back up or move a project; **Import .lemonit** restores it.
- **Ctrl/⌘+S** also saves a `.lemonit` file.

## Undo / redo

Every edit is undoable (80 steps). Use the top-bar arrows or **Ctrl/⌘+Z** /
**Ctrl/⌘+Shift+Z**. Playback and panel layout are not part of undo history.
