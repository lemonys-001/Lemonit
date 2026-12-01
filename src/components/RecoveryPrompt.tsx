/**
 * Shown once after an unexpected exit. The autosave is already on disk; this
 * only asks whether to open it, and never deletes anything without consent.
 */
import { useStore } from '../state/store';
import { clearCrash } from '../lib/dataSafety';
import { loadProject } from '../db';
import { getMediaURL } from '../engine/media';
import { t } from '../lib/i18n';

export function RecoveryPrompt() {
  const crash = useStore((s) => s.crash);
  if (!crash || !crash.recoverable) return null;

  const dismiss = () => {
    void clearCrash();
    useStore.getState().setCrash(null);
  };

  const restore = () => {
    void (async () => {
      const rec = await loadProject(crash.projectId!);
      if (!rec) { dismiss(); return; }
      const s = useStore.getState();
      s.loadProjectData(rec.project, rec.assets);
      for (const a of rec.assets) if (a.kind !== 'lut') void getMediaURL(a.id);
      s.setUI({ screen: 'editor', projectLoaded: true });
      s.toast(`Recovered "${rec.project.name}" from ${crash.minutesAgo} minute${crash.minutesAgo === 1 ? '' : 's'} ago`, 'success', 8000);
      dismiss();
    })();
  };

  return (
    <div className="recovery-banner" role="alertdialog" aria-label={t('recovery.title')}>
      <div>
        <b>{t('recovery.title')}</b>
        <p className="small">
          {t('recovery.body')} "{crash.projectName}" was last saved {crash.minutesAgo} minute{crash.minutesAgo === 1 ? '' : 's'} ago
          {crash.edits > 0 ? ` after ${crash.edits} edit${crash.edits === 1 ? '' : 's'}` : ''}.
        </p>
      </div>
      <div className="row gap">
        <button className="btn sm primary" onClick={restore}>{t('recovery.restore')}</button>
        <button className="btn sm ghost" onClick={dismiss}>{t('recovery.discard')}</button>
      </div>
    </div>
  );
}
