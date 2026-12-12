/**
 * Customisable keyboard shortcuts.
 *
 * The built-in handler in useKeyboard keeps its defaults; this layer sits in
 * front of it. A combo the user has reassigned runs the mapped command from the
 * registry, and the default binding for that action is suppressed so the old
 * key stops firing. Bindings are stored locally, per device.
 */
import { getCommand, runCommand } from './commands';

export interface Binding {
  action: string;
  /** The built-in keyboard handler already implements this combo. */
  native?: boolean;
  label: string;
  /** Default combo in normalised form, e.g. "Ctrl+S", "Shift+M", "Space". */
  defaultCombo: string;
  group: string;
}

export const BINDINGS: Binding[] = [
  { action: 'play.toggle', label: 'Play / pause', defaultCombo: 'Space', group: 'Playback' },
  { action: 'play.start', label: 'Go to start', defaultCombo: 'Home', group: 'Playback' },
  { action: 'play.end', label: 'Go to end', defaultCombo: 'End', group: 'Playback' },
  { action: 'play.markerNext', label: 'Next marker', defaultCombo: ']', group: 'Playback' },
  { action: 'play.markerPrev', label: 'Previous marker', defaultCombo: '[', group: 'Playback' },
  { action: 'edit.split', label: 'Split at playhead', defaultCombo: 'S', group: 'Editing' },
  { action: 'edit.razorAll', label: 'Razor all tracks', defaultCombo: 'Shift+S', group: 'Editing' },
  { action: 'edit.delete', label: 'Delete selection', defaultCombo: 'Delete', group: 'Editing' },
  { action: 'edit.rippleDelete', label: 'Ripple delete', defaultCombo: 'Shift+Delete', group: 'Editing' },
  { action: 'edit.rippleStart', native: true, label: 'Ripple trim start to playhead', defaultCombo: 'Q', group: 'Editing' },
  { action: 'edit.rippleEnd', native: true, label: 'Ripple trim end to playhead', defaultCombo: 'W', group: 'Editing' },
  { action: 'edit.duplicate', label: 'Duplicate', defaultCombo: 'Ctrl+D', group: 'Editing' },
  { action: 'edit.copy', label: 'Copy', defaultCombo: 'Ctrl+C', group: 'Editing' },
  { action: 'edit.cut', label: 'Cut', defaultCombo: 'Ctrl+X', group: 'Editing' },
  { action: 'edit.paste', label: 'Paste', defaultCombo: 'Ctrl+V', group: 'Editing' },
  { action: 'edit.pasteOverwrite', label: 'Paste and overwrite', defaultCombo: 'Ctrl+Shift+V', group: 'Editing' },
  { action: 'edit.selectAll', label: 'Select all', defaultCombo: 'Ctrl+A', group: 'Editing' },
  { action: 'edit.trimStart', label: 'Trim start to playhead', defaultCombo: 'I', group: 'Editing' },
  { action: 'edit.trimEnd', label: 'Trim end to playhead', defaultCombo: 'O', group: 'Editing' },
  { action: 'edit.reverse', label: 'Reverse clip', defaultCombo: 'R', group: 'Editing' },
  { action: 'edit.detachAudio', label: 'Detach audio', defaultCombo: 'Alt+D', group: 'Editing' },
  { action: 'edit.soloTrack', label: 'Solo track', defaultCombo: 'Alt+S', group: 'Editing' },
  { action: 'edit.marker', label: 'Add marker', defaultCombo: 'Shift+M', group: 'Editing' },
  { action: 'history.undo', label: 'Undo', defaultCombo: 'Ctrl+Z', group: 'History' },
  { action: 'history.redo', label: 'Redo', defaultCombo: 'Ctrl+Y', group: 'History' },
  { action: 'view.home', label: 'Home screen', defaultCombo: 'Shift+H', group: 'View' },
  { action: 'view.theme', label: 'Toggle theme', defaultCombo: 'Shift+T', group: 'View' },
  { action: 'view.cropTool', label: 'Crop tool', defaultCombo: 'C', group: 'View' },
  { action: 'view.maskTool', label: 'Mask tool', defaultCombo: 'Alt+M', group: 'View' },
  { action: 'view.drawTool', label: 'Draw tool', defaultCombo: 'B', group: 'View' },
  { action: 'view.selectTool', label: 'Select tool', defaultCombo: 'Escape', group: 'View' },
  { action: 'project.save', label: 'Download project file', defaultCombo: 'Ctrl+S', group: 'Project' },
  { action: 'project.export', label: 'Open export settings', defaultCombo: 'Ctrl+E', group: 'Project' },
  { action: 'app.palette', label: 'Command palette', defaultCombo: 'Ctrl+K', group: 'App' },
  { action: 'app.settings', label: 'Settings', defaultCombo: 'Ctrl+,', group: 'App' },
  // Keyboard actions that were documented in the help sheet but missing here:
  // Settings lists from this registry, so the two could drift and a user could
  // not rebind (or discover) these keys at all.
  { action: 'play.frameBack', native: true, label: 'Step back one frame', defaultCombo: 'ArrowLeft', group: 'Playback' },
  { action: 'play.frameForward', native: true, label: 'Step forward one frame', defaultCombo: 'ArrowRight', group: 'Playback' },
  { action: 'play.shuttleStop', native: true, label: 'Stop shuttle', defaultCombo: 'K', group: 'Playback' },
  { action: 'play.loop', label: 'Toggle loop playback', defaultCombo: '', group: 'Playback' },
  { action: 'view.guides', label: 'Cycle framing guides', defaultCombo: '', group: 'View' },
  { action: 'view.zoomIn', native: true, label: 'Zoom timeline in', defaultCombo: '+', group: 'View' },
  { action: 'view.zoomOut', native: true, label: 'Zoom timeline out', defaultCombo: '-', group: 'View' },
  { action: 'view.goto', native: true, label: 'Go to timecode', defaultCombo: 'G', group: 'View' },
  { action: 'edit.freezeFrame', native: true, label: 'Freeze frame', defaultCombo: 'F', group: 'Editing' },
  { action: 'edit.slipBack', native: true, label: 'Slip one frame back', defaultCombo: ',', group: 'Editing' },
  { action: 'edit.slipForward', native: true, label: 'Slip one frame forward', defaultCombo: '.', group: 'Editing' },
  { action: 'kf.toggle', native: true, label: 'Keyframe at playhead', defaultCombo: 'D', group: 'Keyframes' },
  { action: 'kf.autoKey', native: true, label: 'Toggle auto-key', defaultCombo: 'Shift+D', group: 'Keyframes' },
  { action: 'kf.next', native: true, label: 'Next keyframe', defaultCombo: 'Alt+]', group: 'Keyframes' },
  { action: 'kf.prev', native: true, label: 'Previous keyframe', defaultCombo: 'Alt+[', group: 'Keyframes' },
];

const KEY = 'lemonit-keymap';

export type Keymap = Record<string, string>;

export function loadKeymap(): Keymap {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as Keymap;
    const valid: Keymap = {};
    for (const b of BINDINGS) {
      if (typeof raw[b.action] === 'string' && raw[b.action]) valid[b.action] = raw[b.action];
    }
    return valid;
  } catch { return {}; }
}

export function saveKeymap(map: Keymap): void {
  localStorage.setItem(KEY, JSON.stringify(map));
}

export function resetKeymap(): void {
  localStorage.removeItem(KEY);
}

export function comboFor(action: string, map = loadKeymap()): string {
  return map[action] ?? BINDINGS.find((b) => b.action === action)?.defaultCombo ?? '';
}

/** Normalise a keyboard event to "Ctrl+Shift+Alt+Key" form. */
export function comboOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let key = e.key;
  if (key === ' ') key = 'Space';
  else if (key === 'Spacebar') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  parts.push(key);
  return parts.join('+');
}

export function normalizeCombo(input: string): string {
  const bits = input.split('+').map((x) => x.trim()).filter(Boolean);
  const mods = ['Ctrl', 'Alt', 'Shift'];
  const chosen = mods.filter((m) => bits.some((b) => b.toLowerCase() === m.toLowerCase()));
  const key = bits.find((b) => !mods.some((m) => m.toLowerCase() === b.toLowerCase())) ?? '';
  const normKey = key.toLowerCase() === 'space' ? 'Space' : key.length === 1 ? key.toUpperCase() : key;
  return [...chosen, normKey].filter(Boolean).join('+');
}

/** Actions whose combo the user changed away from the default. */
export function reassignedDefaults(map = loadKeymap()): Set<string> {
  const out = new Set<string>();
  for (const b of BINDINGS) {
    const combo = map[b.action];
    if (combo && combo !== b.defaultCombo) out.add(b.defaultCombo);
  }
  return out;
}

/**
 * Defaults the user moved away from that the *native* handler would otherwise
 * still fire. Registry-only defaults (defaultCombo '') are not owned natively,
 * so swallowing them would block a key the user just freed up.
 */
export function nativeSuppressedCombo(map = loadKeymap()): Set<string> {
  const out = new Set<string>();
  for (const b of BINDINGS) {
    const combo = map[b.action];
    if (b.native && b.defaultCombo && combo && combo !== b.defaultCombo) out.add(b.defaultCombo);
  }
  return out;
}

/** Conflicts: two actions bound to the same combo. */
export function keymapConflicts(map = loadKeymap()): { combo: string; actions: string[] }[] {
  const byCombo = new Map<string, string[]>();
  for (const b of BINDINGS) {
    const combo = comboFor(b.action, map);
    if (!combo) continue;
    byCombo.set(combo, [...(byCombo.get(combo) ?? []), b.action]);
  }
  return [...byCombo.entries()].filter(([, a]) => a.length > 1).map(([combo, actions]) => ({ combo, actions }));
}

/**
 * Handle a keypress through the custom map. Returns true when it consumed the
 * event, so the built-in handler must not also run.
 */
export function handleCustomKey(e: KeyboardEvent, map = loadKeymap()): boolean {
  const combo = comboOf(e);
  const suppressed = nativeSuppressedCombo(map);
  // A custom binding always wins, including for actions the built-in handler
  // also implements natively (D, arrows, G, …). Those need a registry entry
  // with a default of '' so the binding is the ONLY path and nothing double-runs.
  for (const b of BINDINGS) {
    const bound = map[b.action];
    if (!bound || bound !== combo) continue;
    e.preventDefault();
    void dispatchAction(b.action);
    return true;
  }
  // Only a reassigned *default* the native handler owns must be swallowed. A
  // default of '' is not owned natively, so it must fall through instead.
  if (suppressed.has(combo)) { e.preventDefault(); return true; }
  return false;
}

export async function dispatchAction(action: string): Promise<boolean> {
  if (action === 'app.palette' || action === 'app.settings') {
    const { useStore } = await import('../state/store');
    const s = useStore.getState();
    if (action === 'app.palette') s.setUI({ showPalette: !s.ui.showPalette });
    else s.setUI({ showSettings: !s.ui.showSettings });
    return true;
  }
  if (!getCommand(action)) return false;
  return runCommand(action);
}

/** Group order for the Settings list; anything new appears after these. */
export function bindingGroups(): string[] {
  const preferred = ['Playback', 'Editing', 'Keyframes', 'History', 'View', 'Project', 'App'];
  const present = [...new Set(BINDINGS.map((b) => b.group))];
  return [
    ...preferred.filter((g) => present.includes(g)),
    ...present.filter((g) => !preferred.includes(g)),
  ];
}

/** Human-readable list for the settings UI and the shortcut sheet. */
export function bindingRows(map = loadKeymap()): (Binding & { combo: string; custom: boolean })[] {
  return BINDINGS.map((b) => ({ ...b, combo: comboFor(b.action, map), custom: !!map[b.action] && map[b.action] !== b.defaultCombo }));
}
