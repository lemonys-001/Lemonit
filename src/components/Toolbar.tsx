/** Bottom tab toolbar: Edit / Layers / Audio / Text / Draw / Effects / AI / Export. */
import { useStore } from '../state/store';
import { t as tr } from '../lib/i18n';
import { useLocale } from '../hooks/useLocale';
import type { TabId } from '../types';
import { IconScissors, IconLayers, IconMusic, IconText, IconBrush, IconPalette, IconChip, IconExport } from './Icons';

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'edit', label: 'Edit', icon: <IconScissors /> },
  { id: 'layers', label: 'Layers', icon: <IconLayers /> },
  { id: 'audio', label: 'Audio', icon: <IconMusic /> },
  { id: 'text', label: 'Text', icon: <IconText /> },
  { id: 'draw', label: 'Draw', icon: <IconBrush /> },
  // Palette/chip describe what the tabs do; sparkles+wand said nothing.
  { id: 'effects', label: 'Effects', icon: <IconPalette /> },
  { id: 'ai', label: 'AI', icon: <IconChip /> },
  { id: 'export', label: 'Export', icon: <IconExport /> },
];

export function Toolbar() {
  useLocale(); // re-render when the language changes
  const tab = useStore((s) => s.ui.tab);
  const setTab = useStore((s) => s.setTab);
  return (
    <nav className="toolbar" aria-label="Editor panels">
      {TABS.map((t) => (
        <button key={t.id} className={`tab-btn ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}
          aria-label={tr(`tab.${t.id}`)} aria-current={tab === t.id ? 'true' : undefined}>
          {t.icon}
          <span>{tr(`tab.${t.id}`)}</span>
        </button>
      ))}
    </nav>
  );
}
