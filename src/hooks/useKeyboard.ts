/** Global keyboard shortcuts (desktop). */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { usePhotoStore } from '../state/photoStore';
import { splitAtPlayhead, freezeFrameAtPlayhead, reverseSelected, selectAll,
  trimStartToPlayhead, trimEndToPlayhead, razorAllTracks, slipSelected,
  rippleTrimToPlayhead, slideSelected, copySelected, pasteAtPlayhead,
  gotoMarker, addMarkerAtPlayhead, soloSelectedTrack } from '../lib/actions';
import { projectDuration, downloadBlob, clamp } from '../lib/utils';
import { handleCustomKey, loadKeymap } from '../lib/keymap';
import { toggleTransformKeyframe, gotoKeyframe } from '../lib/transformActions';

/** Elements that own their own Space/Enter/Arrow behaviour. */
const INTERACTIVE = 'button, a[href], summary, [role="button"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"], [role="slider"]';

export function useKeyboard() {
  useEffect(() => {
    // J/K/L shuttle multiplier; reset whenever the effect re-runs.
    let shuttle = 0;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) return;
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;

      // A dialog owns the keyboard while it is open: its own handler does
      // Escape/Tab, and shortcuts must not fire at the project behind it.
      if (s.confirm || s.ui.showProjects || s.ui.showOnboarding || s.ui.showShortcuts || s.ui.showModelManager || s.ui.showGoto || s.ui.showSettings || s.ui.showPalette || s.ui.sheet || s.ui.screen === 'home') return;

      // User-rebound shortcuts run first, and a reassigned default stops firing.
      if (handleCustomKey(e, loadKeymap())) return;

      // Never steal activation keys from a focused control — Space on a
      // button must press that button, not toggle playback.
      const onControl = !!target.closest?.(INTERACTIVE);
      if (onControl && (e.key === ' ' || e.key === 'Enter' || e.key === 'Spacebar')) return;
      // Arrows/Home/End belong to sliders, listboxes and details summaries.
      if (onControl && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;

      // Photo mode has its own history + a much smaller shortcut surface.
      if (s.ui.mode === 'photo') {
        const p = usePhotoStore.getState();
        if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) p.redo(); else p.undo(); return; }
        if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); p.redo(); return; }
        if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); p.setTool('export'); return; }
        if (e.key === 'Escape') { p.setCompare(false); return; }
        if (e.key === '[') { e.preventDefault(); p.rotate(-1); return; }
        if (e.key === ']') { e.preventDefault(); p.rotate(1); return; }
        return;
      }

      const fps = s.project.settings.fps;

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo(); else s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo(); return; }
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); s.setUI({ showPalette: !s.ui.showPalette }); return; }
      if (mod && e.key === ',') { e.preventDefault(); s.setUI({ showSettings: !s.ui.showSettings }); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void import('../engine/projectIO').then((m) => m.exportProjectFile(true).then((b) => downloadBlob(b, `${s.project.name}.lemonit`))); return; }
      if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); s.setTab('export'); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); if (s.selection.length) s.duplicateClips(s.selection); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
      if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); copySelected(false); return; }
      if (mod && e.key.toLowerCase() === 'x') { e.preventDefault(); copySelected(true); return; }
      if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteAtPlayhead(e.shiftKey); return; }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          if (!s.playing && s.time >= projectDuration(s.project.tracks) - 0.01) s.setTime(0);
          s.setPlaying(!s.playing);
          break;
        case 's': case 'S':
          if (mod) break;
          e.preventDefault();
          if (e.altKey) soloSelectedTrack();
          else if (e.shiftKey) razorAllTracks();
          else splitAtPlayhead();
          break;
        // Traditional NLE trim keys: I/O trim to playhead, Shift+S razors
        // every unlocked track, and ,/. slip the source by one frame.
        case 'i': case 'I':
          if (!mod) { e.preventDefault(); trimStartToPlayhead(); }
          break;
        case 'o': case 'O':
          if (!mod) { e.preventDefault(); trimEndToPlayhead(); }
          break;
        case 'Delete': case 'Backspace':
          if (s.selection.length) { e.preventDefault(); s.removeClips(s.selection, e.shiftKey); }
          break;
        case 'ArrowLeft':
          e.preventDefault();
          s.setPlaying(false);
          s.setTime(Math.max(0, s.time - (e.shiftKey ? 1 : 1 / fps)));
          break;
        case 'ArrowRight':
          e.preventDefault();
          s.setPlaying(false);
          s.setTime(s.time + (e.shiftKey ? 1 : 1 / fps));
          break;
        case 'Home': e.preventDefault(); s.setTime(0); break;
        case 'End': e.preventDefault(); s.setTime(projectDuration(s.project.tracks)); break;
        case '+': case '=': s.setZoom(s.zoom * 1.25); break;
        case '-': case '_': s.setZoom(s.zoom / 1.25); break;
        case 'f': case 'F': void freezeFrameAtPlayhead(); break;
        case 'r': case 'R': if (!mod) reverseSelected(); break;
        case 'm': case 'M': {
          if (e.shiftKey) { e.preventDefault(); addMarkerAtPlayhead(); break; }
          // Alt+M places the mask on the canvas; plain M still mutes the track.
          if (e.altKey && !mod) {
            e.preventDefault();
            if (s.selection.length) s.setUI({ stageTool: s.ui.stageTool === 'mask' ? 'select' : 'mask' });
            break;
          }
          const sel = s.selection[0];
          if (sel) { const tr = s.project.tracks.find((t) => t.clips.some((c) => c.id === sel)); if (tr) s.toggleTrack(tr.id, 'muted'); }
          break;
        }
        // Slip: move the source window without moving the clip on the timeline.
        case ',': if (!mod) { e.preventDefault(); if (e.altKey) slideSelected(-(e.shiftKey ? 1 : 1 / fps)); else slipSelected(-(e.shiftKey ? 1 : 1 / fps)); } break;
        case '.': if (!mod) { e.preventDefault(); if (e.altKey) slideSelected(e.shiftKey ? 1 : 1 / fps); else slipSelected(e.shiftKey ? 1 : 1 / fps); } break;
        // J/K/L shuttle. Repeat J or L to step the speed up; K stops.
        case 'j': case 'J': case 'k': case 'K': case 'l': case 'L': {
          if (mod || e.altKey) break;
          e.preventDefault();
          const key = e.key.toLowerCase();
          if (key === 'k') { s.setPlaying(false); shuttle = 0; break; }
          const dir = key === 'l' ? 1 : -1;
          shuttle = shuttle === 0 || Math.sign(shuttle) !== dir ? dir : clamp(shuttle + dir, -8, 8);
          s.setShuttle(shuttle);
          break;
        }
        case 'g': case 'G': if (!mod) { e.preventDefault(); s.setUI({ showGoto: true }); } break;
        // Canvas tools. Toggle so the same key both enters and leaves the mode.
        case 'c': case 'C':
          if (!mod && !e.altKey && s.selection.length) { e.preventDefault(); s.setUI({ stageTool: s.ui.stageTool === 'crop' ? 'select' : 'crop' }); }
          break;
        case 'b': case 'B':
          if (!mod && !e.altKey) { e.preventDefault(); s.setUI({ tab: 'draw', stageTool: s.ui.stageTool === 'draw' ? 'select' : 'draw' }); }
          break;
        case 'q': case 'Q': if (!mod) { e.preventDefault(); rippleTrimToPlayhead('start'); } break;
        case 'w': case 'W': if (!mod) { e.preventDefault(); rippleTrimToPlayhead('end'); } break;
        // Keyframes: D toggles the transform diamond at the playhead, Shift+D
        // toggles auto-key, Alt+[ / Alt+] jump between the clip's keys.
        case 'd': case 'D':
          if (mod) break; // Ctrl+D duplicates, handled above
          e.preventDefault();
          if (e.shiftKey) s.setUI({ autoKey: !s.ui.autoKey });
          else toggleTransformKeyframe();
          break;
        // Markers: Shift+M toggles one at the playhead, [ / ] jump between them.
        case '[': if (!mod) { e.preventDefault(); if (e.altKey) gotoKeyframe(-1); else gotoMarker(-1); } break;
        case ']': if (!mod) { e.preventDefault(); if (e.altKey) gotoKeyframe(1); else gotoMarker(1); } break;
        case '?': s.setUI({ showShortcuts: true }); break;
        case 'Escape':
          s.select([]);
          s.setUI({ contextMenu: null, sheet: null, pickMode: null, stageTool: 'select' });
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

