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
  selectAll, detachAudio, totalDuration, repeatSelected, freezeFrameAtPlayhead, slipSelected,
} from './actions';
import { fitPatch, fillPatch } from './frameFit';
import { applyLayout, clearLayout } from './layoutActions';
import { LAYOUTS } from './layouts';
import { EXPORT_FORMATS, PROJECT_ACCEPT, SUBTITLE_ACCEPT, FONT_ACCEPT } from './formats';
import { INTERCHANGE_EXPORTS, exportInterchange, importTimelineFile } from './interchangeActions';
import { exportSubtitleFile, importSubtitleFile } from './subtitleActions';
import { importFont } from './fonts';
import { generateLogLut } from './mediaFix';
import { LOG_FLAVOURS, type LogFlavour } from './mediaInfo';
import { errorMessage } from './utils';
import { addLibrarySound } from './sfxActions';
import { SFX_LIBRARY } from './sfx';
import { exportClipLut } from './grading';
import { toggleTransformKeyframe, gotoKeyframe } from './transformActions';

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
  add({ id: 'edit.repeat2', title: 'Repeat selected clip ×2', category: 'Edit', keywords: ['loop', 'duplicate', 'again'], available: hasSelection, run: () => repeatSelected(2) });
  add({ id: 'edit.repeat3', title: 'Repeat selected clip ×3', category: 'Edit', keywords: ['loop', 'duplicate', 'again'], available: hasSelection, run: () => repeatSelected(3) });
  add({
    id: 'transform.fit', title: 'Fit clip inside frame', category: 'Edit', keywords: ['letterbox', 'scale', 'frame'], available: hasSelection,
    run: () => { const c = s().project.tracks.flatMap((t) => t.clips).find((x) => x.id === s().selection[0]); if (c) s().updateClip(c.id, fitPatch()); },
  });
  add({
    id: 'transform.fill', title: 'Fill frame with clip', category: 'Edit', keywords: ['cover', 'crop', 'scale', 'frame'], available: hasSelection,
    run: () => {
      const st = s();
      const c = st.project.tracks.flatMap((t) => t.clips).find((x) => x.id === st.selection[0]);
      const a = c?.assetId ? st.assets[c.assetId] : null;
      if (c && a) st.updateClip(c.id, fillPatch(a.width, a.height, st.project.settings.width, st.project.settings.height, c.crop));
    },
  });
  add({
    id: 'view.guides', title: 'Cycle framing guides', category: 'View', keywords: ['thirds', 'safe', 'grid', 'overlay'],
    run: () => { const order = ['none', 'thirds', 'safe', 'both'] as const; const cur = s().ui.guides; s().setUI({ guides: order[(order.indexOf(cur) + 1) % order.length] }); },
  });
  add({ id: 'play.loop', title: 'Toggle loop playback', category: 'Playback', keywords: ['repeat', 'cycle'], run: () => s().setUI({ loopPlayback: !s().ui.loopPlayback }) });
  add({ id: 'edit.copy', title: 'Copy selected clips', category: 'Edit', shortcut: 'Ctrl+C', available: hasSelection, run: () => copySelected(false) });
  add({ id: 'edit.cut', title: 'Cut selected clips', category: 'Edit', shortcut: 'Ctrl+X', available: hasSelection, run: () => copySelected(true) });
  add({ id: 'edit.paste', title: 'Paste at playhead', category: 'Edit', shortcut: 'Ctrl+V', run: () => pasteAtPlayhead(false) });
  add({ id: 'edit.selectAll', title: 'Select all clips', category: 'Edit', shortcut: 'Ctrl+A', run: () => selectAll() });
  add({ id: 'edit.pasteOverwrite', title: 'Paste and overwrite', category: 'Edit', shortcut: 'Ctrl+Shift+V', keywords: ['stamp', 'insert'], run: () => pasteAtPlayhead(true) });
  add({ id: 'edit.trimStart', title: 'Trim start to playhead', category: 'Edit', shortcut: 'I', available: hasSelection, run: () => trimStartToPlayhead() });
  add({ id: 'edit.trimEnd', title: 'Trim end to playhead', category: 'Edit', shortcut: 'O', available: hasSelection, run: () => trimEndToPlayhead() });
  add({ id: 'edit.rippleStart', title: 'Ripple trim start to playhead', category: 'Edit', shortcut: 'Q', available: hasSelection, run: () => rippleTrimToPlayhead('start') });
  add({ id: 'edit.rippleEnd', title: 'Ripple trim end to playhead', category: 'Edit', shortcut: 'W', available: hasSelection, run: () => rippleTrimToPlayhead('end') });
  add({ id: 'edit.reverse', title: 'Reverse selected clips', category: 'Edit', shortcut: 'R', available: hasSelection, run: () => reverseSelected() });
  add({ id: 'edit.detachAudio', title: 'Extract audio from selected clip', category: 'Edit', available: hasSelection, keywords: ['detach', 'separate'], run: () => { const id = s().selection[0]; if (id) detachAudio(id); } });
  add({ id: 'edit.soloTrack', title: 'Solo selected track', category: 'Edit', shortcut: 'Alt+S', available: hasSelection, run: () => soloSelectedTrack() });
  add({ id: 'edit.marker', title: 'Add marker at playhead', category: 'Edit', shortcut: 'Shift+M', run: () => addMarkerAtPlayhead() });

  // ---- Keyframes ----
  add({ id: 'kf.toggle', title: 'Keyframe transform at playhead', category: 'Keyframe', shortcut: 'D', keywords: ['diamond', 'animate', 'motion'], available: hasSelection, run: () => toggleTransformKeyframe() });
  add({ id: 'kf.autoKey', title: 'Toggle auto-key mode', category: 'Keyframe', shortcut: 'Shift+D', keywords: ['record', 'animate'], run: () => s().setUI({ autoKey: !s().ui.autoKey }) });
  add({ id: 'kf.next', title: 'Next keyframe', category: 'Keyframe', shortcut: 'Alt+]', available: hasSelection, run: () => gotoKeyframe(1) });
  add({ id: 'kf.prev', title: 'Previous keyframe', category: 'Keyframe', shortcut: 'Alt+[', available: hasSelection, run: () => gotoKeyframe(-1) });

  // Speed presets go through the same action the inspector uses.
  for (const v of [0.25, 0.5, 1, 2, 4]) {
    add({
      id: `edit.speed.${String(v).replace('.', '_')}`,
      title: `Set speed to ${v}×`, category: 'Edit', keywords: ['slow', 'fast', 'ramp'],
      available: hasSelection, run: () => setSelectedSpeed(v),
    });
  }

  // ---- History ----
  add({ id: 'app.palette', title: 'Command palette', category: 'App', shortcut: 'Ctrl+K', keywords: ['search', 'commands'], run: () => s().setUI({ showPalette: !s().ui.showPalette }) });
  add({ id: 'app.settings', title: 'Settings', category: 'App', shortcut: 'Ctrl+,', run: () => s().setUI({ showSettings: !s().ui.showSettings }) });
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

  // ---- Native-keyboard actions that used to be unreachable from Settings ----
  // These keys were handled inside useKeyboard with no registry entry, so the
  // help sheet listed them but Settings could not rebind them (and a custom
  // binding had nothing to dispatch). They now live here too.
  add({ id: 'play.frameBack', title: 'Step back one frame', category: 'Playback', shortcut: 'ArrowLeft', keywords: ['step', 'previous frame'], run: () => s().setTime(Math.max(0, s().time - 1 / s().project.settings.fps)) });
  add({ id: 'play.frameForward', title: 'Step forward one frame', category: 'Playback', shortcut: 'ArrowRight', keywords: ['step', 'next frame'], run: () => s().setTime(Math.min(totalDuration(), s().time + 1 / s().project.settings.fps)) });
  add({ id: 'view.zoomIn', title: 'Zoom timeline in', category: 'View', shortcut: '+', keywords: ['scale', 'magnify'], run: () => s().setZoom(s().zoom * 1.25) });
  add({ id: 'view.zoomOut', title: 'Zoom timeline out', category: 'View', shortcut: '-', keywords: ['scale', 'shrink'], run: () => s().setZoom(s().zoom / 1.25) });
  add({ id: 'edit.freezeFrame', title: 'Freeze frame at playhead', category: 'Edit', shortcut: 'F', available: hasSelection, run: () => freezeFrameAtPlayhead() });
  add({ id: 'play.shuttleStop', title: 'Stop shuttle', category: 'Playback', shortcut: 'K', keywords: ['pause', 'jkl'], run: () => s().setPlaying(false) });
  add({ id: 'view.goto', title: 'Go to timecode', category: 'View', shortcut: 'G', keywords: ['seek', 'jump', 'time'], run: () => s().setUI({ showGoto: true }) });
  add({ id: 'edit.slipBack', title: 'Slip source back one frame', category: 'Edit', shortcut: ',', available: hasSelection, run: () => slipSelected(-1 / s().project.settings.fps) });
  add({ id: 'edit.slipForward', title: 'Slip source forward one frame', category: 'Edit', shortcut: '.', available: hasSelection, run: () => slipSelected(1 / s().project.settings.fps) });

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

  // ---- Interchange & subtitles (Phase 7) ----
  for (const x of INTERCHANGE_EXPORTS) {
    add({
      id: `interchange.${x.id}`, title: `Export timeline: ${x.label}`, category: 'Interchange',
      keywords: ['xml', 'edl', 'fcpxml', 'premiere', 'resolve', 'final cut', 'handoff'],
      hint: x.note,
      run: () => { exportInterchange(x.id); },
    });
  }
  add({
    id: 'interchange.import', title: 'Import a timeline (XML / EDL / CapCut / VN)', category: 'Interchange',
    keywords: ['premiere', 'resolve', 'final cut', 'capcut', 'vn', 'draft'],
    run: () => pickFile(PROJECT_ACCEPT, async (f) => { await importTimelineFile(f); }),
  });
  for (const f of ['srt', 'vtt', 'ass'] as const) {
    add({
      id: `subtitles.export.${f}`, title: `Export subtitles as ${f.toUpperCase()}`, category: 'Subtitles',
      keywords: ['captions', 'subtitles', f],
      available: () => s().project.tracks.some((t) => t.clips.some((c) => c.text?.content)),
      run: () => {
        const n = exportSubtitleFile(f);
        s().toast(`Exported ${n} cue${n === 1 ? '' : 's'} as ${f.toUpperCase()}`, 'success');
      },
    });
  }
  add({
    id: 'subtitles.import', title: 'Import subtitles (SRT / VTT / ASS)', category: 'Subtitles',
    keywords: ['captions', 'subtitles', 'srt', 'vtt', 'ass'],
    run: () => pickFile(SUBTITLE_ACCEPT, async (f) => { await importSubtitleFile(f); }),
  });
  add({
    id: 'fonts.import', title: 'Import a font (TTF / OTF / WOFF)', category: 'Text',
    keywords: ['typeface', 'font', 'ttf', 'otf'],
    run: () => pickFile(FONT_ACCEPT, async (f) => {
      const entry = await importFont(f);
      s().toast(`Font "${entry.family}" added`, 'success');
    }),
  });

  // ---- Footage auto-fix ----
  add({
    id: 'media.fix', title: 'Check & fix footage (VFR / rotation / HDR / log)', category: 'Media',
    keywords: ['vfr', 'variable frame rate', 'rotation', 'hdr', 'hlg', 'log', 'rec709', 'tone map'],
    available: () => Object.values(s().assets).some((a) => a.kind === 'video'),
    run: () => {
      s().setUI({ tab: 'edit' });
      s().toast('Open a media card\'s menu and choose "Check & fix footage"', 'info', 8000);
    },
  });
  for (const f of LOG_FLAVOURS.filter((l) => l.id !== 'none')) {
    add({
      id: `media.loglut.${f.id}`, title: `Generate ${f.label} → Rec.709 LUT`, category: 'Media',
      keywords: ['log', 'lut', 'cube', f.id, f.camera],
      hint: 'Generated on-device from published curves. CC0.',
      run: async () => { await generateLogLut(f.id as Exclude<LogFlavour, 'none'>); },
    });
  }

  // ---- New export targets ----
  for (const fmt of EXPORT_FORMATS) {
    add({
      id: `export.${fmt.id}`, title: `Export as ${fmt.label}`, category: 'Export',
      keywords: ['render', 'export', fmt.id, fmt.codec],
      hint: fmt.patent,
      run: () => {
        s().setExportSettings({ format: fmt.id });
        s().setUI({ tab: 'export' });
      },
    });
  }
}

/** Open a file picker and run a handler on the chosen file. */
function pickFile(accept: string, handle: (file: File) => Promise<void>): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.style.display = 'none';
  document.body.appendChild(input);
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    input.remove();
    if (!f) return;
    void handle(f).catch((e) => useStore.getState().toast(errorMessage(e), 'error', 9000));
  }, { once: true });
  input.click();
}

/** Test seam: allow re-registration after a registry reset. */
export function resetCommandInstall(): void { installed = false; }
