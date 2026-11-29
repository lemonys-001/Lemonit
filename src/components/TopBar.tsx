/** Top bar: branding, project name, history, theme, install, export. */
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { IconUndo, IconRedo, IconSun, IconMoon, IconFolder, IconChip, IconKeyboard, IconInstall, IconExport, IconLemon, IconBook } from './Icons';

/** Hosted documentation (opens in a new tab / the system browser on desktop). */
const DOCS_URL = 'https://lemonys-001.github.io/Lemonit/docs/';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

export function TopBar() {
  const project = useStore((s) => s.project);
  const setProjectName = useStore((s) => s.setProjectName);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const theme = useStore((s) => s.ui.theme);
  const toggleTheme = useStore((s) => s.toggleTheme);
  const setUI = useStore((s) => s.setUI);
  const setTab = useStore((s) => s.setTab);
  const autosaveAt = useStore((s) => s.ui.autosaveAt);
  const [installEvt, setInstallEvt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setInstallEvt(e as InstallPromptEvent); };
    const onInstalled = () => { setInstalled(true); setInstallEvt(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (window.matchMedia('(display-mode: standalone)').matches) setInstalled(true);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (installEvt) {
      await installEvt.prompt();
      await installEvt.userChoice;
      setInstallEvt(null);
    } else {
      useStore.getState().toast('Install via your browser menu → "Install app" / "Add to Home Screen"', 'info');
    }
  };

  return (
    <header className="topbar">
      <div className="brand">
        <IconLemon className="logo" />
        <span className="name hide-mobile">Lemonit</span>
      </div>
      <input
        className="project-name"
        value={project.name}
        onChange={(e) => setProjectName(e.target.value)}
        aria-label="Project name"
        spellCheck={false}
      />
      <span className="small faint hide-mobile" title="Autosaved to this device">
        {autosaveAt ? 'Saved' : 'Autosave on'}
      </span>
      <div className="spacer" />
      <div className="group">
        <button className="icon-btn" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)"><IconUndo /></button>
        <button className="icon-btn" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)"><IconRedo /></button>
      </div>
      <div className="divider-v hide-mobile" />
      <div className="group hide-mobile">
        <button className="icon-btn" onClick={() => setUI({ showProjects: true })} title="Projects"><IconFolder /></button>
        <button className="icon-btn" onClick={() => setUI({ showModelManager: true })} title="AI models"><IconChip /></button>
        <button className="icon-btn" onClick={() => setUI({ showShortcuts: true })} title="Shortcuts (?)"><IconKeyboard /></button>
        <button className="icon-btn" onClick={() => window.open(DOCS_URL, '_blank', 'noopener')} title="Documentation"><IconBook /></button>
      </div>
      <button className="icon-btn" onClick={toggleTheme} title="Toggle theme">{theme === 'dark' ? <IconSun /> : <IconMoon />}</button>
      {!installed && (
        <button className="icon-btn hide-mobile" onClick={install} title="Install app"><IconInstall /></button>
      )}
      <button className="btn primary sm" onClick={() => setTab('export')} title="Export (Ctrl+E)">
        <IconExport style={{ width: 15, height: 15 }} /> <span className="hide-mobile">Export</span>
      </button>
    </header>
  );
}
