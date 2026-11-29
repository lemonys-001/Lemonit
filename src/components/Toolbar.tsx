/** Bottom tab toolbar: Edit / Audio / Text / Effects / AI / Export. */
import { useStore } from '../state/store';
import type { TabId } from '../types';
import { IconScissors, IconMusic, IconText, IconSparkles, IconWand, IconExport } from './Icons';

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'edit', label: 'Edit', icon: <IconScissors /> },
  { id: 'audio', label: 'Audio', icon: <IconMusic /> },
  { id: 'text', label: 'Text', icon: <IconText /> },
  { id: 'effects', label: 'Effects', icon: <IconSparkles /> },
  { id: 'ai', label: 'AI', icon: <IconWand /> },
  { id: 'export', label: 'Export', icon: <IconExport /> },
];

export function Toolbar() {
  const tab = useStore((s) => s.ui.tab);
  const setTab = useStore((s) => s.setTab);
  return (
    <nav className="toolbar">
      {TABS.map((t) => (
        <button key={t.id} className={`tab-btn ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
          {t.icon}
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
