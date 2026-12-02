/**
 * What's New — bundled release notes shown once per version. No network: the
 * notes ship with the app and the last-seen version is stored on the device.
 */
import { Modal } from './ui';
import { WHATS_NEW, markVersionSeen } from '../lib/whatsNew';
import { APP_VERSION } from '../lib/appUpdate';
import { IconSparkles } from './Icons';

export function WhatsNew({ onClose }: { onClose: () => void }) {
  const entry = WHATS_NEW[APP_VERSION];
  if (!entry) return null;
  const close = () => { markVersionSeen(APP_VERSION); onClose(); };
  return (
    <Modal title={entry.title} onClose={close}
      footer={<button className="btn primary" onClick={close}>Got it</button>}>
      <ul className="whats-new-list">
        {entry.items.map((i) => (
          <li key={i.heading}>
            <IconSparkles style={{ width: 15, height: 15 }} />
            <div><b>{i.heading}</b><div className="small faint">{i.body}</div></div>
          </li>
        ))}
      </ul>
      <p className="small faint">Free and open source · everything stays on your device.</p>
    </Modal>
  );
}
