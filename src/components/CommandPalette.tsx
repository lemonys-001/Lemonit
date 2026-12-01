/**
 * Command palette (Ctrl/Cmd+K). Fuzzy-searches the shared command registry, so
 * anything registered — including plugin commands — is reachable here.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { searchCommands, runCommand, onCommandsChanged } from '../lib/commands';
import { IconSearch } from './Icons';

export function CommandPalette() {
  const show = useStore((s) => s.ui.showPalette);
  const setUI = useStore((s) => s.setUI);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [tick, setTick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Re-rank when a plugin registers or unregisters a command.
  useEffect(() => onCommandsChanged(() => setTick((t) => t + 1)), []);

  const hits = useMemo(() => searchCommands(query, 40), [query, tick, show]);

  useEffect(() => {
    if (show) {
      setQuery('');
      setIndex(0);
      // Focus after the dialog is in the DOM.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [show]);

  useEffect(() => { setIndex(0); }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  if (!show) return null;

  const close = () => setUI({ showPalette: false });
  const run = async (id: string) => {
    close();
    await runCommand(id);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(hits.length - 1, i + 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(0, i - 1)); return; }
    if (e.key === 'Home') { e.preventDefault(); setIndex(0); return; }
    if (e.key === 'End') { e.preventDefault(); setIndex(hits.length - 1); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const hit = hits[index];
      if (hit) void run(hit.command.id);
    }
  };

  let lastCategory = '';
  return (
    <div className="palette-scrim" onClick={close}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKey}
      >
        <div className="palette-search">
          <IconSearch />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="Type a command…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search commands"
            aria-controls="palette-list"
            aria-activedescendant={hits[index] ? `palette-item-${hits[index].command.id}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="palette-esc">Esc</kbd>
        </div>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef} aria-label="Commands">
          {hits.length === 0 && (
            <p className="palette-empty small faint">No command matches “{query}”.</p>
          )}
          {hits.map((h, i) => {
            const header = h.command.category !== lastCategory ? h.command.category : null;
            lastCategory = h.command.category;
            return (
              <div key={h.command.id}>
                {header && <div className="palette-cat">{header}</div>}
                <button
                  id={`palette-item-${h.command.id}`}
                  role="option"
                  aria-selected={i === index}
                  data-active={i === index}
                  className={`palette-item${i === index ? ' active' : ''}`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => void run(h.command.id)}
                >
                  <span className="palette-title">{h.command.title}</span>
                  {h.command.shortcut && <kbd className="palette-key">{h.command.shortcut}</kbd>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot small faint">
          ↑↓ to move · Enter to run · {hits.length} command{hits.length === 1 ? '' : 's'}
        </div>
      </div>
    </div>
  );
}
