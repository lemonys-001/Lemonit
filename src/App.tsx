/** App shell: layout, resizable panels, theme, mobile sheets, dialogs. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from './state/store';
import { TopBar } from './components/TopBar';
import { Preview } from './components/Preview';
import { Timeline } from './components/Timeline';
import { Toolbar } from './components/Toolbar';
import { Dock, PanelContent } from './components/Dock';
import { Inspector } from './components/Inspector';
import { ContextMenu } from './components/ContextMenu';
import { Toasts } from './components/Toasts';
import { ModelManager } from './components/ModelManager';
import { Onboarding } from './components/Onboarding';
import { Shortcuts } from './components/Shortcuts';
import { Projects } from './components/Projects';
import { MoreMenu } from './components/MoreMenu';
import { GotoDialog } from './components/GotoDialog';
import { CommandPalette } from './components/CommandPalette';
import { SettingsPanel } from './components/SettingsPanel';
import { RecoveryPrompt } from './components/RecoveryPrompt';
import { installCommands } from './lib/commandDefs';
import { loadSavedFonts } from './lib/fonts';
import { installScriptingApi } from './lib/scripting';
import { isNativeApp, APP_VERSION } from './lib/appUpdate';
import { WhatsNew } from './components/WhatsNew';
import { shouldShowWhatsNew, lastSeenVersion } from './lib/whatsNew';
import { ConfirmDialog } from './components/ConfirmDialog';
import { PhotoApp } from './components/photo/PhotoApp';
import { Home } from './components/Home';
import { UpdateBanner } from './components/UpdateBanner';
import { Sheet } from './components/ui';
import { useKeyboard } from './hooks/useKeyboard';
import { useAutosave } from './hooks/useAutosave';
import { useDataSafety } from './hooks/useDataSafety';
import { applyPrefs } from './lib/prefs';
import { initLocale } from './lib/i18n';
import { activateInstalled } from './lib/pluginLoader';
import { loadLastProject, requestPersistence } from './db';
import { importFiles } from './engine/media';
import { addAssetToTimeline } from './lib/actions';
import { clamp } from './lib/utils';
import { IconSliders } from './components/Icons';

const TAB_TITLES: Record<string, string> = {
  edit: 'Edit', layers: 'Layers', audio: 'Audio', text: 'Text', draw: 'Draw', effects: 'Effects', ai: 'AI Tools', export: 'Export',
};

export default function App() {
  const ui = useStore((s) => s.ui);
  const mode = useStore((s) => s.ui.mode);
  const selection = useStore((s) => s.selection);
  const setUI = useStore((s) => s.setUI);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 860);
  const [showInspectorSheet, setShowInspectorSheet] = useState(false);
  const loadedRef = useRef(false);

  useKeyboard();

  // One registry for the palette, the keyboard help and the scripting API.
  useEffect(() => {
    installCommands();
    installScriptingApi();
    // Imported fonts must be registered before any text is rasterised.
    void loadSavedFonts();
    applyPrefs();
    void initLocale();
    // Activate user-installed community plugins (opt-in, local).
    void activateInstalled().then((results) => {
      const failed = results.filter((r) => r.error);
      if (failed.length) useStore.getState().toast(`${failed.length} plugin${failed.length === 1 ? '' : 's'} failed to load — see Settings → Plugins`, 'error', 8000);
    });
  }, []);
  useAutosave();
  useDataSafety();

  // theme
  useEffect(() => {
    document.documentElement.dataset.theme = ui.theme;
  }, [ui.theme]);

  // responsive
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 860);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // The inspector sheet is only meaningful while something is selected; if the
  // selection empties (delete, undo, new project) drop the stale sheet flag so
  // the next selection does not pop it open unasked.
  useEffect(() => {
    if (selection.length === 0) setShowInspectorSheet(false);
  }, [selection.length]);

  // Ask the browser not to evict our IndexedDB media under storage pressure.
  useEffect(() => { void requestPersistence().catch(() => false); }, []);

  // What's New: once per version, after onboarding, in the editor. Bundled
  // notes only — no network. Dismissal records the seen version on-device.
  useEffect(() => {
    if (ui.showOnboarding || ui.screen !== 'editor') return;
    if (shouldShowWhatsNew(lastSeenVersion(), APP_VERSION)) {
      useStore.getState().setUI({ showWhatsNew: true });
    }
  }, [ui.showOnboarding, ui.screen]);

  // load last autosaved project once
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void loadLastProject().then((rec) => {
      if (rec) useStore.getState().loadProjectData(rec.project, rec.assets);
    }).catch(() => undefined).finally(() => {
      // Unblock autosave only after the real project is in place.
      useStore.getState().setUI({ projectLoaded: true });
    });
  }, []);

  // global file drop
  useEffect(() => {
    const onDrop = async (e: DragEvent) => {
      if (e.defaultPrevented) return;
      if (useStore.getState().ui.mode === 'photo') return; // photo editor handles its own drops
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        const { added } = await importFiles(e.dataTransfer.files);
        added.forEach((a) => addAssetToTimeline(a));
      }
    };
    const onDragOver = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragover', onDragOver);
    return () => { window.removeEventListener('drop', onDrop); window.removeEventListener('dragover', onDragOver); };
  }, []);

  // ---- panel resizing ----
  const dockDrag = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const startX = e.clientX, startW = ui.dockWidth;
    const move = (ev: PointerEvent) => setUI({ dockWidth: clamp(startW + (ev.clientX - startX), 220, 460) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const previewDrag = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const center = (e.currentTarget as HTMLElement).parentElement!;
    const rect = center.getBoundingClientRect();
    const move = (ev: PointerEvent) => setUI({ previewSplit: clamp((ev.clientY - rect.top) / rect.height, 0.25, 0.78) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const inspectorVisible = !isMobile && ui.inspectorOpen && selection.length > 0;

  return (
    <div className={`app ${mode === 'photo' ? 'photo-mode' : ''}`}>
      <TopBar />
      {mode === 'photo' && <PhotoApp />}
      {mode === 'video' && (<>
      <div
        className={`main ${isMobile ? 'no-dock' : ''}`}
        style={{
          ['--dock-w' as string]: `${ui.dockWidth}px`,
          ['--inspector-w' as string]: inspectorVisible ? '300px' : '0px',
          ['--preview-h' as string]: `${ui.previewSplit * 100}%`,
        }}
      >
        {!isMobile && <Dock />}
        {!isMobile && <div className="resizer-v" onPointerDown={dockDrag} />}
        <div className="center">
          <Preview />
          <div className="resizer-h" onPointerDown={previewDrag} />
          <Timeline />
        </div>
        {inspectorVisible && <Inspector />}
      </div>
      <Toolbar />

      {/* mobile tab sheet */}
      {isMobile && ui.sheet && ui.sheet !== 'inspector' && ui.sheet !== 'more' && (
        <Sheet title={TAB_TITLES[ui.sheet] ?? 'Tools'} onClose={() => setUI({ sheet: null })}>
          <PanelContent />
        </Sheet>
      )}

      {/* mobile overflow menu: Projects / Models / Shortcuts / Docs / Install */}
      {(isMobile || isNativeApp()) && ui.sheet === 'more' && (
        <Sheet title="More" onClose={() => setUI({ sheet: null })}>
          <MoreMenu />
        </Sheet>
      )}

      {/* mobile inspector access */}
      {isMobile && selection.length > 0 && !ui.sheet && (
        <button className="btn primary" style={{ position: 'fixed', right: 14, bottom: `calc(var(--toolbar-h) + 14px + env(safe-area-inset-bottom))`, zIndex: 60, boxShadow: 'var(--shadow)' }}
          onClick={() => setShowInspectorSheet(true)} aria-label="Adjust selected clip">
          <IconSliders style={{ width: 16, height: 16 }} /> Adjust
        </button>
      )}
      {isMobile && showInspectorSheet && selection.length > 0 && (
        <Sheet title="Clip settings" onClose={() => setShowInspectorSheet(false)}>
          <Inspector />
        </Sheet>
      )}
      </>)}

      {/* Home sits above the editor rather than replacing it, so the preview
          canvas and its GPU context survive the round trip. z-index stays below
          the dialogs (100) so deleting a project can still ask for confirmation. */}
      {ui.screen === 'home' && <Home />}

      <ContextMenu />
      <ConfirmDialog />
      <GotoDialog />
      <CommandPalette />
      <SettingsPanel />
      <RecoveryPrompt />
      <UpdateBanner />
      <Toasts />
      {ui.showModelManager && <ModelManager />}
      {ui.showOnboarding && <Onboarding />}
      {ui.showShortcuts && <Shortcuts />}
      {ui.showProjects && <Projects />}
      {ui.showWhatsNew && !ui.showOnboarding && <WhatsNew onClose={() => useStore.getState().setUI({ showWhatsNew: false })} />}
    </div>
  );
}
