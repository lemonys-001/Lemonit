/**
 * Go to time (G). Accepts "mm:ss", "mm:ss:ff", "hh:mm:ss:ff", plain seconds
 * ("12.5") or a bare frame count ("90f"), so you can jump exactly where you mean.
 */
import { useState } from 'react';
import { useStore } from '../state/store';
import { Modal } from './ui';
import { formatTime, projectDuration, clamp } from '../lib/utils';
import { parseTimecode } from '../lib/timecode';

export function GotoDialog() {
  const open = useStore((s) => s.ui.showGoto);
  const setUI = useStore((s) => s.setUI);
  const setTime = useStore((s) => s.setTime);
  const setPlaying = useStore((s) => s.setPlaying);
  const fps = useStore((s) => s.project.settings.fps);
  const tracks = useStore((s) => s.project.tracks);
  const time = useStore((s) => s.time);
  const [value, setValue] = useState('');
  if (!open) return null;

  const total = projectDuration(tracks);
  const parsed = parseTimecode(value, fps);
  const valid = parsed !== null && parsed >= 0;
  const close = () => { setUI({ showGoto: false }); setValue(''); };
  const go = () => {
    if (!valid) return;
    setPlaying(false);
    setTime(clamp(parsed!, 0, total));
    close();
  };

  return (
    <Modal
      title="Go to time"
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>Cancel</button>
          <button className="btn primary" onClick={go} disabled={!valid}>Go</button>
        </>
      }
    >
      <label className="panel-label" htmlFor="goto-input">Timecode</label>
      <input
        id="goto-input"
        className="input"
        data-autofocus
        value={value}
        placeholder="e.g. 00:12, 00:12:15, 12.5, 90f" 
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }}
      />
      <p className="small faint" style={{ marginBottom: 0 }}>
        Now {formatTime(time)} · {fps} fps · timeline {formatTime(total)}
        {value && !valid && <b className="goto-bad"> — not a time I understand</b>}
        {valid && <b> → {formatTime(clamp(parsed!, 0, total))}</b>}
      </p>
    </Modal>
  );
}
