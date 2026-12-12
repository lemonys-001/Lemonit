/** Top bar: branding, project name, history, theme, install, export. */
import { useStore } from '../state/store';
import { usePhotoStore } from '../state/photoStore';
import { isNativeApp } from '../lib/appUpdate';
import { promptInstall, useInstallPrompt } from '../hooks/useInstallPrompt';
import { IconUndo, IconRedo, IconSun, IconMoon, IconFolder, IconChip, IconKeyboard, IconInstall, IconExport, IconLemon, IconBook, IconVideo, IconPhoto, IconGrid, IconHome, IconSettings } from './Icons';
import { AspectPill } from './AspectPill';

/**
 * Documentation. The native APK bundles the docs so they open offline from the
 * app package; on web/desktop we use the hosted copy.
 */
const DOCS_URL = isNativeApp() ? 'docs/index.html' : 'https://lemonys-001.github.io/Lemonit/docs/';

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
  const skillLevel = useStore((s) => s.ui.skillLevel);
  const photoCanUndo = usePhotoStore((s) => s.past.length > 0);
  const photoCanRedo = usePhotoStore((s) => s.future.length > 0);
  const autosaveAt = useStore((s) => s.ui.autosaveAt);
  const autosaveFailed = useStore((s) => s.ui.autosaveFailed);
  const effCanUndo = mode === 'photo' ? photoCanUndo : canUndo;
  const effCanRedo = mode === 'photo' ? photoCanRedo : canRedo;
  const doUndo = () => (mode === 'photo' ? usePhotoStore.getState().undo() : undo());
  const doRedo = () => (mode === 'photo' ? usePhotoStore.getState().redo() : redo());
  const { installed } = useInstallPrompt();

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
    if (!(await promptInstall())) {
      useStore.getState().toast('Install via your browser menu → "Install app" / "Add to Home Screen"', 'info');
    }
  };

  return (
    <header className="topbar">
      {mode === 'video' && <AspectPill />}
      <div className="brand">
        <IconLemon className="logo" />
        <span className="name hide-mobile">Lemonit</span>
      </div>
      <div className="mode-switch" role="tablist" aria-label="Editor mode">
        <button className={mode === 'video' ? 'active' : ''} onClick={() => setMode('video')} title="Video editor" aria-label="Video editor" role="tab" aria-selected={mode === 'video'}>
          <IconVideo style={{ width: 16, height: 16 }} /><span className="hide-mobile">Video</span>
        </button>
        <button className={mode === 'photo' ? 'active' : ''} onClick={() => setMode('photo')} title="Photo editor" aria-label="Photo editor" role="tab" aria-selected={mode === 'photo'}>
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
        <span className={`small hide-mobile ${autosaveFailed ? 'autosave-failed' : 'faint'}`}
          role={autosaveFailed ? 'status' : undefined}
          title={autosaveFailed ? 'Autosave failed — export a .lemonit file to keep your work' : 'Autosaved to this device'}>
          {autosaveFailed ? 'Not saved' : autosaveAt ? 'Saved' : 'Autosave on'}
        </span>
      )}
      <div className="spacer" />
      {mode === 'video' && (
        <div className="skill-switch hide-mobile" role="group" aria-label="Editor complexity">
          {/* "Beginner / Pro" read like a paid tier. They are a density
              choice — which controls are visible — so say that instead. Both
              are free; nothing is gated. */}
          <button className={skillLevel === 'beginner' ? 'active' : ''} onClick={() => setUI({ skillLevel: 'beginner' })}
            aria-pressed={skillLevel === 'beginner'} title="Simple — the everyday controls. Free, like every other feature.">Simple</button>
          <button className={skillLevel === 'pro' ? 'active' : ''} onClick={() => setUI({ skillLevel: 'pro' })}
            aria-pressed={skillLevel === 'pro'} title="Advanced — shows perspective, masks, chroma key and keyframes. Free, not a paid tier.">Advanced</button>
        </div>
      )}
      <div className="group">
        <button className="icon-btn" onClick={doUndo} disabled={!effCanUndo} title="Undo (Ctrl+Z)" aria-label="Undo"><IconUndo /></button>
        <button className="icon-btn" onClick={doRedo} disabled={!effCanRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><IconRedo /></button>
      </div>
      <div className="divider-v hide-mobile" />
      <div className="group hide-mobile">
        <button className="icon-btn" onClick={() => setUI({ screen: 'home' })} title="Home" aria-label="Home"><IconHome /></button>
        <button className="icon-btn" onClick={() => setUI({ showProjects: true })} title="Projects" aria-label="Projects"><IconFolder /></button>
        <button className="icon-btn" onClick={() => setUI({ showModelManager: true })} title="AI models" aria-label="AI models"><IconChip /></button>
        <button className="icon-btn" onClick={() => setUI({ showShortcuts: true })} title="Shortcuts (?)" aria-label="Keyboard shortcuts"><IconKeyboard /></button>
        {/* Settings lives in the More sheet below 860px; above it, this gear is
            the pointer entry point (Ctrl+, always works). */}
        <button className="icon-btn" onClick={() => setUI({ showSettings: true })} title="Settings (Ctrl+,)" aria-label="Settings"><IconSettings /></button>
        <button className="icon-btn" onClick={openDocs} title="Documentation" aria-label="Documentation"><IconBook /></button>
      </div>
      <button className="icon-btn hide-mobile" onClick={toggleTheme} title="Toggle theme"
        aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} aria-pressed={theme === 'light'}>
        {theme === 'dark' ? <IconSun /> : <IconMoon />}
      </button>
      {!installed && (
        <button className="icon-btn hide-mobile" onClick={install} title="Install app" aria-label="Install app"><IconInstall /></button>
      )}
      {/* Below 860px the group above is hidden; this keeps those actions reachable.
          Native builds always get it, even on a wide tablet, because it also holds
          the only way back to a hidden update chip. */}
      <button className={`icon-btn ${isNativeApp() ? '' : 'show-mobile'}`} onClick={() => setUI({ sheet: 'more' })}
        title="More" aria-label="More actions" aria-haspopup="menu"><IconGrid /></button>
      <button className="btn primary sm" onClick={() => (mode === 'photo' ? usePhotoStore.getState().setTool('export') : setTab('export'))} title="Export (Ctrl+E)" aria-label="Export">
        <IconExport style={{ width: 15, height: 15 }} /> <span className="hide-mobile">Export</span>
      </button>
    </header>
  );
}
