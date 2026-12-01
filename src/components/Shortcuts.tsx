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
