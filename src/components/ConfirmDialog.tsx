/**
 * The one confirmation dialog for every destructive action (delete project,
 * new project, remove track, remove media). Reuses Modal so it inherits the
 * focus trap, Escape handling and aria wiring.
 */
import { useStore } from '../state/store';
import { Modal } from './ui';

export function ConfirmDialog() {
  const confirm = useStore((s) => s.confirm);
  const close = useStore((s) => s.closeConfirm);
  if (!confirm) return null;
  const run = () => {
    // Close first so the callback can open another dialog (e.g. Projects).
    close();
    confirm.onConfirm();
  };
  return (
    <Modal
      title={confirm.title}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close} data-autofocus>Cancel</button>
          <button className={`btn ${confirm.danger ? 'danger' : 'primary'}`} onClick={run}>
            {confirm.confirmLabel ?? 'Confirm'}
          </button>
        </>
      }
    >
      <p style={{ margin: 0 }}>{confirm.body}</p>
    </Modal>
  );
}
