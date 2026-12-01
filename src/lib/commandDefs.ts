/**
 * The built-in command set. Every entry points at an action that already
 * exists, so the palette and the scripting API cannot do anything the UI
 * cannot — they are a second front door, not a second implementation.
 */
import { useStore } from '../state/store';
import { registerCommand, type Command } from './commands';
import {
  splitAtPlayhead, razorAllTracks, reverseSelected, setSelectedSpeed,
  trimStartToPlayhead, trimEndToPlayhead, rippleTrimToPlayhead, copySelected,
  pasteAtPlayhead, addMarkerAtPlayhead, gotoMarker, soloSelectedTrack,
  selectAll, detachAudio, totalDuration,
} from './actions';
import { applyLayout, clearLayout } from './layoutActions';
import { LAYOUTS } from './layouts';
import { addLibrarySound } from './sfxActions';
import { SFX_LIBRARY } from './sfx';
import { exportClipLut } from './grading';

let installed = false;

/** Register everything once. Safe to call from multiple entry points. */
export function installCommands(): void {
  if (installed) return;
  installed = true;
  const s = () => useStore.getState();
  const hasSelection = () => s().selection.length > 0;
  const add = (c: Command) => registerCommand(c);

  // ---- Playback ----
  add({ id: 'play.toggle', title: 'Play / Pause', category: 'Playback', shortcut: 'Space', keywords: ['start', 'stop', 'preview'], run: () => s().setPlaying(!s().playing) });
  add({ id: 'play.start', title: 'Go to start', category: 'Playback', shortcut: 'Home', run: () => s().setTime(0) });
  add({ id: 'play.end', title: 'Go to end', category: 'Playback', shortcut: 'End', run: () => s().setTime(totalDuration()) });
  add({ id: 'play.markerNext', title: 'Next marker', category: 'Playback', shortcut: ']', run: () => gotoMarker(1) });
  add({ id: 'play.markerPrev', title: 'Previous marker', category: 'Playback', shortcut: '[', run: () => gotoMarker(-1) });

  // ---- Editing ----
  add({ id: 'edit.split', title: 'Split at playhead', category: 'Edit', shortcut: 'S', available: hasSelection, run: () => splitAtPlayhead() });
  add({ id: 'edit.razorAll', title: 'Razor all tracks at playhead', category: 'Edit', shortcut: 'Shift+S', run: () => razorAllTracks() });
  add({ id: 'edit.delete', title: 'Delete selected clips', category: 'Edit', shortcut: 'Del', available: hasSelection, run: () => s().removeClips(s().selection) });
  add({ id: 'edit.rippleDelete', title: 'Ripple delete selected clips', category: 'Edit', shortcut: 'Shift+Del', available: hasSelection, run: () => s().removeClips(s().selection, true) });
  add({ id: 'edit.duplicate', title: 'Duplicate selected clips', category: 'Edit', shortcut: 'Ctrl+D', available: hasSelection, run: () => s().duplicateClips(s().selection) });
  add({ id: 'edit.copy', title: 'Copy selected clips', category: 'Edit', shortcut: 'Ctrl+C', available: hasSelection, run: () => copySelected(false) });
  add({ id: 'edit.cut', title: 'Cut selected clips', category: 'Edit', shortcut: 'Ctrl+X', available: hasSelection, run: () => copySelected(true) });
  add({ id: 'edit.paste', title: 'Paste at playhead', category: 'Edit', shortcut: 'Ctrl+V', run: () => pasteAtPlayhead(false) });
  add({ id: 'edit.selectAll', title: 'Select all clips', category: 'Edit', shortcut: 'Ctrl+A', run: () => selectAll() });
  add({ id: 'edit.trimStart', title: 'Trim start to playhead', category: 'Edit', shortcut: 'I', available: hasSelection, run: () => trimStartToPlayhead() });
  add({ id: 'edit.trimEnd', title: 'Trim end to playhead', category: 'Edit', shortcut: 'O', available: hasSelection, run: () => trimEndToPlayhead() });
  add({ id: 'edit.rippleStart', title: 'Ripple trim start to playhead', category: 'Edit', shortcut: 'Q', available: hasSelection, run: () => rippleTrimToPlayhead('start') });
  add({ id: 'edit.rippleEnd', title: 'Ripple trim end to playhead', category: 'Edit', shortcut: 'W', available: hasSelection, run: () => rippleTrimToPlayhead('end') });
  add({ id: 'edit.reverse', title: 'Reverse selected clips', category: 'Edit', shortcut: 'R', available: hasSelection, run: () => reverseSelected() });
  add({ id: 'edit.detachAudio', title: 'Extract audio from selected clip', category: 'Edit', available: hasSelection, keywords: ['detach', 'separate'], run: () => { const id = s().selection[0]; if (id) detachAudio(id); } });
  add({ id: 'edit.soloTrack', title: 'Solo selected track', category: 'Edit', shortcut: 'Alt+S', available: hasSelection, run: () => soloSelectedTrack() });
  add({ id: 'edit.marker', title: 'Add marker at playhead', category: 'Edit', shortcut: 'Shift+M', run: () => addMarkerAtPlayhead() });

  // Speed presets go through the same action the inspector uses.
  for (const v of [0.25, 0.5, 1, 2, 4]) {
    add({
      id: `edit.speed.${String(v).replace('.', '_')}`,
      title: `Set speed to ${v}×`, category: 'Edit', keywords: ['slow', 'fast', 'ramp'],
      available: hasSelection, run: () => setSelectedSpeed(v),
    });
  }

  // ---- History ----
  add({ id: 'history.undo', title: 'Undo', category: 'History', shortcut: 'Ctrl+Z', run: () => s().undo() });
  add({ id: 'history.redo', title: 'Redo', category: 'History', shortcut: 'Ctrl+Y', run: () => s().redo() });

  // ---- View ----
  const tabs: [string, string][] = [
    ['edit', 'Edit'], ['layers', 'Layers'], ['audio', 'Audio'], ['text', 'Text'],
    ['draw', 'Draw'], ['effects', 'Effects'], ['ai', 'AI'], ['export', 'Export'],
  ];
  for (const [id, label] of tabs) {
    add({ id: `view.tab.${id}`, title: `Open the ${label} tab`, category: 'View', keywords: ['panel', 'tab'], run: () => s().setUI({ tab: id as never }) });
  }
  add({ id: 'view.home', title: 'Go to the home screen', category: 'View', run: () => s().setUI({ screen: 'home' }) });
  add({ id: 'view.theme', title: 'Toggle light / dark theme', category: 'View', keywords: ['appearance', 'dark', 'light'], run: () => s().toggleTheme() });
  add({ id: 'view.cropTool', title: 'Crop tool on the preview', category: 'View', shortcut: 'C', available: hasSelection, run: () => s().setUI({ stageTool: 'crop' }) });
  add({ id: 'view.maskTool', title: 'Mask tool on the preview', category: 'View', shortcut: 'Alt+M', available: hasSelection, run: () => s().setUI({ stageTool: 'mask' }) });
  add({ id: 'view.drawTool', title: 'Draw on the preview', category: 'View', shortcut: 'B', run: () => s().setUI({ stageTool: 'draw', tab: 'draw' }) });
  add({ id: 'view.selectTool', title: 'Leave the stage tool', category: 'View', shortcut: 'Esc', run: () => s().setUI({ stageTool: 'select' }) });

  // ---- Layouts ----
  for (const l of LAYOUTS) {
    add({
      id: `layout.${l.id}`, title: `Layout: ${l.name}`, category: 'Layout',
      keywords: ['split', 'screen', 'pip', 'grid'], hint: l.hint,
      available: () => s().selection.length >= l.count,
      run: () => { applyLayout(l.id); },
    });
  }
  add({ id: 'layout.clear', title: 'Reset position and crop', category: 'Layout', available: hasSelection, run: () => clearLayout() });

  // ---- Sound library ----
  for (const x of SFX_LIBRARY) {
    add({
      id: `sfx.${x.id}`, title: `Add sound: ${x.name}`, category: 'Sound',
      keywords: ['sfx', 'library', x.category.toLowerCase()], hint: x.hint,
      run: async () => { await addLibrarySound(x.id, 100); },
    });
  }

  // ---- Colour ----
  add({
    id: 'color.exportLut', title: 'Export this grade as a .cube LUT', category: 'Colour',
    keywords: ['lut', 'cube', 'grade'], available: hasSelection,
    run: () => {
      const st = s();
      const clip = st.project.tracks.flatMap((t) => t.clips).find((c) => c.id === st.selection[0]);
      if (clip) exportClipLut(clip);
    },
  });

  // ---- Project ----
  add({
    id: 'project.save', title: 'Download project file', category: 'Project', shortcut: 'Ctrl+S',
    keywords: ['save', 'backup', 'lemonit'],
    run: async () => {
      const { exportProjectFile } = await import('../engine/projectIO');
      const { downloadBlob } = await import('./utils');
      const blob = await exportProjectFile(true);
      downloadBlob(blob, `${s().project.name}.lemonit`);
    },
  });
  add({ id: 'project.export', title: 'Open export settings', category: 'Project', shortcut: 'Ctrl+E', run: () => s().setUI({ tab: 'export' }) });
}

/** Test seam: allow re-registration after a registry reset. */
export function resetCommandInstall(): void { installed = false; }
