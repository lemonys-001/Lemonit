/**
 * Mobile overflow menu. The top bar hides Projects / AI models / Shortcuts /
 * Docs / Install below 860px to fit the mode switch and Export, which left
 * those features unreachable on a phone. This menu restores them.
 */
import { useStore } from '../state/store';
import { isNativeApp } from '../lib/appUpdate';
import { promptInstall, useInstallPrompt } from '../hooks/useInstallPrompt';
import { IconFolder, IconChip, IconKeyboard, IconBook, IconInstall, IconSun, IconMoon, IconDownload } from './Icons';
import { useUpdateChipToggle } from '../hooks/useUpdateChip';

const DOCS_URL = isNativeApp() ? 'docs/index.html' : 'https://lemonys-001.github.io/Lemonit/docs/';

export function MoreMenu() {
  const setUI = useStore((s) => s.setUI);
  const mode = useStore((s) => s.ui.mode);
  const project = useStore((s) => s.project);
  const setProjectName = useStore((s) => s.setProjectName);
  const theme = useStore((s) => s.ui.theme);
  const toggleTheme = useStore((s) => s.toggleTheme);
  const skillLevel = useStore((s) => s.ui.skillLevel);
  const { canInstall, installed } = useInstallPrompt();
  const [chipHidden, toggleChip] = useUpdateChipToggle();
  const close = () => setUI({ sheet: null });

  const openDocs = () => {
    close();
    if (isNativeApp()) window.location.assign(DOCS_URL);
    else window.open(DOCS_URL, '_blank', 'noopener');
  };

  const install = async () => {
    close();
    if (!(await promptInstall())) {
      useStore.getState().toast('Install via your browser menu → "Install app" / "Add to Home Screen"', 'info');
    }
  };

  const go = (patch: Parameters<typeof setUI>[0]) => {
    // Close the sheet first so the dialog is not stacked behind it.
    setUI({ sheet: null, ...patch });
  };

  return (
    <div role="menu" aria-label="More actions">
      {mode === 'video' && (
        /* The top bar hides the name field below 860px, so renaming lives here. */
        <div className="field" style={{ padding: '4px 10px 8px' }}>
          <label htmlFor="more-project-name">Project name</label>
          <input id="more-project-name" className="input" value={project.name}
            onChange={(e) => setProjectName(e.target.value)} spellCheck={false} />
        </div>
      )}
      {mode === 'video' && (
        <div className="field" style={{ padding: '4px 10px 8px' }}>
          <label id="more-skill-label">Editor mode</label>
          <div className="seg" role="group" aria-labelledby="more-skill-label">
            <button className={skillLevel === 'beginner' ? 'active' : ''} aria-pressed={skillLevel === 'beginner'}
              onClick={() => setUI({ skillLevel: 'beginner' })}>Beginner</button>
            <button className={skillLevel === 'pro' ? 'active' : ''} aria-pressed={skillLevel === 'pro'}
              onClick={() => setUI({ skillLevel: 'pro' })}>Pro</button>
          </div>
        </div>
      )}
      <button className="ctx-item" role="menuitem" onClick={() => go({ showProjects: true })}>
        <IconFolder /> Projects
      </button>
      <button className="ctx-item" role="menuitem" onClick={() => go({ showModelManager: true })}>
        <IconChip /> AI models
      </button>
      <button className="ctx-item" role="menuitem" onClick={() => go({ showShortcuts: true })}>
        <IconKeyboard /> Keyboard shortcuts
      </button>
      <button className="ctx-item" role="menuitem" onClick={() => go({ showSettings: true })}>
        <IconChip /> Settings, storage & privacy
      </button>
      <button className="ctx-item" role="menuitem" onClick={openDocs}>
        <IconBook /> Documentation
      </button>
      <div className="ctx-sep" />
      <button className="ctx-item" role="menuitem" onClick={() => { toggleTheme(); close(); }}
        aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
        {theme === 'dark' ? <IconSun /> : <IconMoon />} {theme === 'dark' ? 'Light theme' : 'Dark theme'}
      </button>
      {!installed && (
        <button className="ctx-item" role="menuitem" onClick={() => void install()}>
          <IconInstall /> Install app{canInstall ? '' : ' (browser menu)'}
        </button>
      )}
      {isNativeApp() && (
        /* The update chip can be hidden; this is the way back. */
        <button className="ctx-item" role="menuitem" onClick={() => { toggleChip(); close(); }}>
          <IconDownload /> {chipHidden ? 'Show update button' : 'Hide update button'}
        </button>
      )}
    </div>
  );
}
