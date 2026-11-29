/** Left dock (desktop) / sheet content (mobile): switches by active tab. */
import { useStore } from '../state/store';
import { MediaPanel } from './panels/MediaPanel';
import { AudioPanel } from './panels/AudioPanel';
import { TextPanel } from './panels/TextPanel';
import { EffectsPanel } from './panels/EffectsPanel';
import { AIPanel } from './panels/AIPanel';
import { ExportPanel } from './panels/ExportPanel';

const TITLES: Record<string, string> = {
  edit: 'Edit', audio: 'Audio', text: 'Text', effects: 'Effects', ai: 'AI Tools', export: 'Export',
};

export function PanelContent() {
  const tab = useStore((s) => s.ui.tab);
  switch (tab) {
    case 'edit': return <MediaPanel />;
    case 'audio': return <AudioPanel />;
    case 'text': return <TextPanel />;
    case 'effects': return <EffectsPanel />;
    case 'ai': return <AIPanel />;
    case 'export': return <ExportPanel />;
    default: return <MediaPanel />;
  }
}

export function Dock() {
  const tab = useStore((s) => s.ui.tab);
  return (
    <div className="dock">
      <div className="dock-head">
        <span className="dock-title">{TITLES[tab]}</span>
      </div>
      <div className="dock-body">
        <PanelContent />
      </div>
    </div>
  );
}
