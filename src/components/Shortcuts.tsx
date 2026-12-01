/** Keyboard shortcuts reference. */
import { useStore } from '../state/store';
import { Modal } from './ui';

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['S', 'Split at playhead'],
  ['Shift+S', 'Razor all unlocked tracks at playhead'],
  ['I', 'Trim clip start to playhead'],
  ['O', 'Trim clip end to playhead'],
  [', / .', 'Slip source one frame (Shift = 1s)'],
  ['Alt + , / .', 'Slide clip between its neighbours'],
  ['Q / W', 'Ripple trim start / end to playhead'],
  ['Alt + drag trim handle', 'Roll the cut (neighbour absorbs it)'],
  ['Shift + drag clip', 'Overwrite — drop on top of other clips'],
  ['Drag empty track space', 'Marquee-select clips'],
  ['Ctrl + C / X / V', 'Copy / cut / paste at playhead'],
  ['Ctrl + Shift + V', 'Paste and overwrite'],
  ['J / K / L', 'Shuttle reverse / stop / forward (repeat = faster)'],
  ['G', 'Go to time'],
  ['C', 'Crop tool — drag the box on the preview'],
  ['Alt + M', 'Mask tool — place the mask on the preview'],
  ['B', 'Draw tool — sketch on the preview'],
  ['Click a layer on the preview', 'Select it (Shift adds to the selection)'],
  ['Esc', 'Leave the crop / mask / draw tool'],
  ['Shift + M', 'Add or remove a marker at the playhead'],
  ['[ / ]', 'Previous / next marker'],
  ['Alt + S', 'Solo the selected clip’s track'],
  ['Del / Backspace', 'Delete selected'],
  ['Shift + Del', 'Ripple delete'],
  ['Ctrl + Z', 'Undo'],
  ['Ctrl + Shift + Z', 'Redo'],
  ['Ctrl + D', 'Duplicate'],
  ['Ctrl + A', 'Select all'],
  ['Ctrl + S', 'Save project file'],
  ['Ctrl + E', 'Export tab'],
  ['← / →', 'Step one frame'],
  ['Shift + ← / →', 'Step one second'],
  ['Home / End', 'Jump to start / end'],
  ['+ / -', 'Zoom timeline'],
  ['Ctrl + Wheel', 'Zoom at cursor'],
  ['F', 'Freeze frame'],
  ['R', 'Reverse clip'],
  ['M', 'Mute clip track'],
  ['Esc', 'Deselect / close'],
  ['?', 'This help'],
];

export function Shortcuts() {
  const setUI = useStore((s) => s.setUI);
  return (
    <Modal title="Keyboard shortcuts" onClose={() => setUI({ showShortcuts: false })}
      footer={<button className="btn" onClick={() => setUI({ showShortcuts: false })}>Close</button>}>
      <div className="kbd-grid">
        {SHORTCUTS.map(([k, d]) => (
          <div key={k} className="kbd-row"><span className="muted">{d}</span><kbd>{k}</kbd></div>
        ))}
      </div>
    </Modal>
  );
}
