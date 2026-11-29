/** Top bar: branding, project name, history, theme, install, export. */
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { usePhotoStore } from '../state/photoStore';
import { isNativeApp } from '../lib/appUpdate';
import { IconUndo, IconRedo, IconSun, IconMoon, IconFolder, IconChip, IconKeyboard, IconInstall, IconExport, IconLemon, IconBook, IconVideo, IconPhoto } from './Icons';

/**
 * Documentation. The native APK bundles the docs so they open offline from the
 * app package; on web/desktop we use the hosted copy.
 */
const DOCS_URL = isNativeApp() ? 'docs/index.html' : 'https://lemonys-001.github.io/Lemonit/docs/';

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
  const mode = useStore((s) => s.ui.mode);
  const setMode = useStore((s) => s.setMode);
  const photoCanUndo = usePhotoStore((s) => s.past.length > 0);
  const photoCanRedo = usePhotoStore((s) => s.future.length > 0);
  const autosaveAt = useStore((s) => s.ui.autosaveAt);
  const effCanUndo = mode === 'photo' ? photoCanUndo : canUndo;
  const effCanRedo = mode === 'photo' ? photoCanRedo : canRedo;
  const doUndo = () => (mode === 'photo' ? usePhotoStore.getState().undo() : undo());
  const doRedo = () => (mode === 'photo' ? usePhotoStore.getState().redo() : redo());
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

  /**
   * Open the docs. In the APK they are bundled, so navigate the WebView to the
   * local copy (works offline; the back button returns to the editor, which
   * restores the project from autosave). On web/desktop open the hosted docs.
   */
  const openDocs = () => {
    if (isNativeApp()) window.location.assign(DOCS_URL);
    else window.open(DOCS_URL, '_blank', 'noopener');
  };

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
      <div className="mode-switch" role="tablist" aria-label="Editor mode">
        <button className={mode === 'video' ? 'active' : ''} onClick={() => setMode('video')} title="Video editor" role="tab" aria-selected={mode === 'video'}>
          <IconVideo style={{ width: 16, height: 16 }} /><span className="hide-mobile">Video</span>
        </button>
        <button className={mode === 'photo' ? 'active' : ''} onClick={() => setMode('photo')} title="Photo editor" role="tab" aria-selected={mode === 'photo'}>
          <IconPhoto style={{ width: 16, height: 16 }} /><span className="hide-mobile">Photo</span>
        </button>
      </div>
      {mode === 'video' ? (
        <input
          className="project-name"
          value={project.name}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Project name"
          spellCheck={false}
        />
      ) : (
        <span className="project-name-static small faint hide-mobile">Photo editor</span>
      )}
      {mode === 'video' && (
        <span className="small faint hide-mobile" title="Autosaved to this device">
          {autosaveAt ? 'Saved' : 'Autosave on'}
        </span>
      )}
      <div className="spacer" />
      <div className="group">
        <button className="icon-btn" onClick={doUndo} disabled={!effCanUndo} title="Undo (Ctrl+Z)"><IconUndo /></button>
        <button className="icon-btn" onClick={doRedo} disabled={!effCanRedo} title="Redo (Ctrl+Shift+Z)"><IconRedo /></button>
      </div>
      <div className="divider-v hide-mobile" />
      <div className="group hide-mobile">
        <button className="icon-btn" onClick={() => setUI({ showProjects: true })} title="Projects"><IconFolder /></button>
        <button className="icon-btn" onClick={() => setUI({ showModelManager: true })} title="AI models"><IconChip /></button>
        <button className="icon-btn" onClick={() => setUI({ showShortcuts: true })} title="Shortcuts (?)"><IconKeyboard /></button>
        <button className="icon-btn" onClick={openDocs} title="Documentation"><IconBook /></button>
      </div>
      <button className="icon-btn" onClick={toggleTheme} title="Toggle theme">{theme === 'dark' ? <IconSun /> : <IconMoon />}</button>
      {!installed && (
        <button className="icon-btn hide-mobile" onClick={install} title="Install app"><IconInstall /></button>
      )}
      <button className="btn primary sm" onClick={() => (mode === 'photo' ? usePhotoStore.getState().setTool('export') : setTab('export'))} title="Export (Ctrl+E)">
        <IconExport style={{ width: 15, height: 15 }} /> <span className="hide-mobile">Export</span>
      </button>
    </header>
  );
}
