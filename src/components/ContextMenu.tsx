/** Right-click context menu for timeline clips. */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { splitAtPlayhead, reverseSelected, detachAudio, freezeFrameAtPlayhead, trimStartToPlayhead, trimEndToPlayhead, repeatSelected } from '../lib/actions';
import { IconSplit, IconCopy, IconTrash, IconRipple, IconReverse, IconMusic, IconFreeze, IconMerge, IconRotate } from './Icons';

export function ContextMenu() {
  const ctx = useStore((s) => s.ui.contextMenu);
  const setUI = useStore((s) => s.setUI);
  const selection = useStore((s) => s.selection);

  useEffect(() => {
    if (!ctx) return;
    const close = () => setUI({ contextMenu: null });
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);

    // A long-press opens this menu under the finger. Lifting the finger then
    // synthesises mousedown/mouseup/click at that same point, which lands on
    // whichever item is there — often Delete or Ripple delete. Swallow clicks
    // for a moment so opening the menu can never also trigger an item.
    let ghost: ((e: MouseEvent) => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (ctx.viaTouch) {
      ghost = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener('click', ghost, true);
      timer = setTimeout(() => {
        if (ghost) window.removeEventListener('click', ghost, true);
        ghost = null;
      }, 700);
    }
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
      if (ghost) window.removeEventListener('click', ghost, true);
      if (timer) clearTimeout(timer);
    };
  }, [ctx, setUI]);

  if (!ctx) return null;
  const s = useStore.getState();
  const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === ctx.clipId);
  if (!clip) return null;
  const asset = clip.assetId ? s.assets[clip.assetId] : null;
  const x = Math.min(ctx.x, window.innerWidth - 210);
  const y = Math.min(ctx.y, window.innerHeight - 320);

  const item = (label: string, icon: React.ReactNode, fn: () => void, shortcut?: string, danger = false) => (
    <button className={`ctx-item ${danger ? 'danger' : ''}`} onClick={() => { fn(); setUI({ contextMenu: null }); }}>
      {icon} {label} {shortcut && <span className="shortcut">{shortcut}</span>}
    </button>
  );

  return (
    <div className="ctx-menu" style={{ left: x, top: y }} onPointerDown={(e) => e.stopPropagation()}>
      {item('Split at playhead', <IconSplit />, splitAtPlayhead, 'S')}
      {item('Duplicate', <IconCopy />, () => s.duplicateClips([clip.id]), 'Ctrl+D')}
      {item('Repeat ×2', <IconRotate />, () => { s.select([clip.id]); repeatSelected(2); })}
      {item('Repeat ×3', <IconRotate />, () => { s.select([clip.id]); repeatSelected(3); })}
      {item('Trim start to playhead', <IconSplit />, () => trimStartToPlayhead(), 'I')}
      {item('Trim end to playhead', <IconSplit />, () => trimEndToPlayhead(), 'O')}
      {item('Merge with next', <IconMerge />, () => s.mergeClips(selection.length > 1 ? selection : [clip.id]))}
      <div className="ctx-sep" />
      {asset && asset.kind !== 'image' && item('Reverse', <IconReverse />, reverseSelected, 'R')}
      {asset?.kind === 'video' && item('Freeze frame', <IconFreeze />, () => void freezeFrameAtPlayhead(), 'F')}
      {asset?.kind === 'video' && asset.hasAudio && item('Detach audio', <IconMusic />, () => detachAudio(clip.id))}
      <div className="ctx-sep" />
      {item('Delete', <IconTrash />, () => s.removeClips([clip.id]), 'Del', true)}
      {item('Ripple delete', <IconRipple />, () => s.removeClips([clip.id], true), '⇧Del', true)}
    </div>
  );
}
