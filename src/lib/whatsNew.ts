/**
 * "What's new" — a small, honest release-notes dialog shown once per version.
 * The notes are bundled (no network), and the last-seen version is stored on
 * the device. Only versions with an entry here produce a dialog.
 */

export interface WhatsNewEntry { title: string; items: { heading: string; body: string }[] }

export const WHATS_NEW: Record<string, WhatsNewEntry> = {
  '1.7.1': {
    title: 'What’s new in Lemonit 1.7.1',
    items: [
      { heading: 'Tab works again', body: 'A closed Settings panel was swallowing every Tab press. Keyboard navigation now moves focus through the whole app, dialogs keep it inside, and Escape puts it back where you were.' },
      { heading: 'Confirmations you can see', body: '“Start a new project?” used to open *underneath* the Projects list. It now paints on top and lands on Cancel, so a destructive action is never a guessing game.' },
      { heading: 'No more false “Recover your last session?”', body: 'A normal reload is no longer treated as a crash. The offer appears only when the app really closed unexpectedly — and it still restores your autosave then.' },
      { heading: 'Settings is a real dialog', body: 'It opened as a small box in the bottom-left corner because of a one-word styling typo. It is centred, scrollable and fits your phone again.' },
      { heading: 'Audio controls for audio', body: 'A WAV clip no longer offers Crop, Perspective, Ken Burns or Blend. You get Volume, fades, EQ, cleanup and speed, which are the ones that do something.' },
      { heading: 'The export button is on screen', body: 'It sat just below the fold on a laptop. It is now pinned to the bottom of the panel, with the safe-area padding a phone needs.' },
      { heading: 'Your videos have sound again', body: 'Every imported video used to claim it had no audio track — hiding the Audio section and warning that the export was silent. The importer now reads the container and tells the truth.' },
      { heading: 'Every slider has a name', body: 'Around fifty sliders and selects announced themselves as just “slider”. Screen readers now hear the same label you see.' },
      { heading: 'Simple / Advanced', body: 'The Beginner / Pro switch looked like a paid tier. It is renamed, and both modes remain free — it only changes how many controls are visible.' },
    ],
  },
  '1.7.0': {
    title: 'What’s new in Lemonit 1.7.0',
    items: [
      { heading: 'Stills export properly', body: 'A photo on the timeline used to fail every FFmpeg export with “file not found”. Mixed photo + video projects now export correctly.' },
      { heading: 'Honest WebCodecs audio', body: 'If your browser cannot encode AAC, the export panel says so and switches to FFmpeg so your sound is kept — no more silent “successes”.' },
      { heading: 'Every shortcut is rebindable', body: 'Keyframes, auto-key, stepping, zoom and more now appear in Settings → Shortcuts, and Settings has a proper button in the toolbar.' },
      { heading: 'Missing media tells you', body: 'Select a clip whose file is gone and the inspector offers to re-link it — which fixes every clip using that file at once.' },
      { heading: 'Named markers', body: 'Markers can have a name and a colour, with a list in the Layers panel to jump, rename, recolour or remove them.' },
      { heading: 'Roomier phone timeline', body: 'A track is one 44px header row plus its lane — about half its old height — so all four tracks fit on screen instead of two.' },
      { heading: 'Recordings have a length', body: 'Screen and camera recordings, and any WebM from a browser recorder, used to import as a 0.2-second clip. They now read their real duration.' },
      { heading: 'Long films export again', body: 'A 26-second, twelve-shot 1080p film used to fail with “Out of memory” or “matches no streams”. The filter graph is built to fit the encoder, and export errors now tell you the actual reason instead of just a code.' },
    ],
  },
  '1.6.0': {
    title: 'What’s new in Lemonit 1.6.0',
    items: [
      { heading: 'Edit right on the frame', body: 'Select a layer and drag it to move, pull a corner to resize, or use the top handle to rotate — no panel, no typing numbers.' },
      { heading: 'One-tap keyframes', body: 'The diamond button (or D) keys position, size, rotation and opacity at the playhead. Tap again to remove.' },
      { heading: 'Auto-key', body: 'Arm auto-key (Shift+D) and every canvas edit records a keyframe automatically, like a traditional NLE.' },
      { heading: 'Draggable keyframes', body: 'Keyframe diamonds on the timeline are now live: click to jump to a key, drag to retime it. Alt+[ / Alt+] hop between keys.' },
      { heading: 'Works in Beginner mode', body: 'All of the above is reachable without the Pro numeric panels — direct manipulation for everyone.' },
    ],
  },
  '1.5.0': {
    title: 'What’s new in Lemonit 1.5.0',
    items: [
      { heading: 'Loop & repeat', body: 'Repeat a clip ×2 or ×3 from the context menu or the palette — later clips ripple to make room.' },
      { heading: 'Fit / Fill framing', body: 'One tap to letterbox a clip inside the frame or scale it to cover the frame.' },
      { heading: 'Media bins', body: 'Organise the library into bins and filter by them, like a classic project panel.' },
      { heading: 'Shareable presets', body: 'Save text styles and colour looks, then export/import them as JSON to share with anyone.' },
      { heading: 'Preview guides', body: 'Rule-of-thirds and title/action-safe overlays, plus a loop-playback toggle.' },
    ],
  },
};

const KEY = 'lemonit-seen-version';

export function lastSeenVersion(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

export function markVersionSeen(version: string): void {
  try { localStorage.setItem(KEY, version); } catch { /* private mode */ }
}

/** Show the dialog only when this version has notes and hasn't been seen. */
export function shouldShowWhatsNew(seen: string | null, current: string): boolean {
  return !!WHATS_NEW[current] && seen !== current;
}
