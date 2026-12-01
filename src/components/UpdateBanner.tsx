/**
 * Native-only update UI. Auto-checks GitHub Releases on launch and shows a
 * banner when a newer APK is available; also exposes a persistent "check for
 * updates" chip. Renders nothing in the web PWA (which self-updates via SW).
 */
import { useEffect, useState } from 'react';
import { isNativeApp, checkForUpdate, APP_VERSION, type UpdateInfo } from '../lib/appUpdate';
import { useStore } from '../state/store';
import { IconDownload, IconClose, IconInstall } from './Icons';
import { useUpdateChipHidden, setUpdateChipHidden } from '../hooks/useUpdateChip';
import { errorMessage } from '../lib/utils';

export function UpdateBanner() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);
  const native = isNativeApp();
  const chipHidden = useUpdateChipHidden();

  useEffect(() => {
    if (!native) return;
    let alive = true;
    checkForUpdate().then((u) => { if (alive && u) setInfo(u); }).catch(() => undefined);
    return () => { alive = false; };
  }, [native]);

  if (!native) return null;

  const manualCheck = async () => {
    setChecking(true);
    const toast = useStore.getState().toast('Checking for updates…', 'progress', 0.3);
    try {
      const u = await checkForUpdate();
      if (u) {
        setInfo(u); setDismissed(false);
        useStore.getState().updateToast(toast, { text: `Update available: v${u.version}`, kind: 'success', progress: 1 });
      } else {
        useStore.getState().updateToast(toast, { text: `You're on the latest version (v${APP_VERSION})`, kind: 'success', progress: 1 });
      }
    } catch (e) {
      useStore.getState().updateToast(toast, { text: `Couldn't check for updates: ${errorMessage(e)}`, kind: 'error' });
    } finally {
      setChecking(false);
      setTimeout(() => useStore.getState().dismissToast(toast), 3500);
    }
  };

  return (
    <>
      {info && !dismissed && (
        <div className="update-banner">
          <IconInstall style={{ width: 16, height: 16 }} />
          <span className="ub-text">Update available — <b>v{info.version}</b></span>
          {/* Native-only: an external href is handed to the system browser by
              Capacitor, which downloads the APK and offers to install it. */}
          <a className="btn primary sm" href={info.url}>
            <IconDownload style={{ width: 14, height: 14 }} /> Download
          </a>
          <button className="icon-btn" onClick={() => setDismissed(true)} title="Later"><IconClose /></button>
        </div>
      )}
      {!chipHidden && (
        <div className="update-chip-wrap">
          <button className="update-chip" onClick={manualCheck} disabled={checking} title="Check for updates">
            <span className="uc-spin" aria-hidden>⟳</span> {checking ? 'Checking…' : `v${APP_VERSION} · Updates`}
          </button>
          <button
            className="update-chip-hide icon-btn"
            onClick={() => {
              setUpdateChipHidden(true);
              useStore.getState().toast('Update button hidden. Bring it back from More → Show update button.', 'info');
            }}
            title="Hide the update button"
            aria-label="Hide the update button"
          ><IconClose /></button>
        </div>
      )}
    </>
  );
}
