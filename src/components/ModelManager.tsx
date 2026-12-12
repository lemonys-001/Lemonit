/** Model manager: download / delete / choose model size, storage usage. */
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { AI_MODELS, getVariant, setVariant, modelCacheUsage, deleteModelCache } from '../ai/models';
import { aiClient } from '../ai/aiClient';
import { storageEstimate, requestPersistence } from '../db';
import { formatBytes, errorMessage } from '../lib/utils';
import { Modal, ProgressBar } from './ui';
import { IconChip, IconDownload, IconTrash, IconCheck } from './Icons';

export function ModelManager() {
  const setUI = useStore((s) => s.setUI);
  const [usage, setUsage] = useState({ entries: 0, bytes: 0 });
  const [disk, setDisk] = useState({ usage: 0, quota: 0 });
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [device, setDevice] = useState('');

  const refresh = async () => {
    setUsage(await modelCacheUsage());
    setDisk(await storageEstimate());
  };
  useEffect(() => {
    void refresh();
    void aiClient.device().then((d) => setDevice(d.webgpu ? 'WebGPU' : 'wasm CPU')).catch(() => setDevice('wasm CPU'));
    void requestPersistence();
  }, []);

  const download = async (modelId: string, kind: string) => {
    const variant = getVariant(modelId);
    setBusy(modelId); setProgress(0);
    try {
      if (kind === 'denoise') {
        setReady((r) => ({ ...r, [modelId]: true }));
      } else {
        await aiClient.load(kind, variant, (p) => setProgress(p));
        setReady((r) => ({ ...r, [modelId]: true }));
      }
      useStore.getState().toast('Model ready — works offline now', 'success');
      await refresh();
    } catch (e) {
      useStore.getState().toast(`Download failed: ${errorMessage(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (modelId: string) => {
    await deleteModelCache(modelId);
    setReady((r) => ({ ...r, [modelId]: false }));
    await refresh();
    useStore.getState().toast('Model removed from cache', 'info');
  };

  return (
    <Modal title="AI Model Manager" onClose={() => setUI({ showModelManager: false })} wide
      footer={<button className="btn" onClick={() => setUI({ showModelManager: false })}>Done</button>}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <span className={`badge-pill ${device === 'WebGPU' ? 'gpu' : 'cpu'}`}><IconChip style={{ width: 12, height: 12, verticalAlign: -2 }} /> {device || '…'}</span>
        <span className="small faint">Models: {formatBytes(usage.bytes)} · App storage: {formatBytes(disk.usage)}{disk.quota ? ` / ${formatBytes(disk.quota)}` : ''}</span>
      </div>
      {disk.quota > 0 && <ProgressBar value={disk.usage / disk.quota} />}
      <p className="small faint" style={{ margin: '8px 0 16px' }}>
        Models download once from Hugging Face and are cached on this device. After that, every AI feature works fully offline. Nothing is uploaded.
      </p>

      {AI_MODELS.map((m) => (
        <div key={m.id} className="model-row">
          <div className="m-info">
            <div className="m-name">{m.label} {ready[m.id] && <IconCheck style={{ width: 14, height: 14, color: 'var(--ok)', verticalAlign: -2 }} />}</div>
            <div className="m-desc">{m.description}</div>
            <select className="input" style={{ maxWidth: 280 }} value={getVariant(m.id)}
              onChange={(e) => { setVariant(m.id, e.target.value); setReady((r) => ({ ...r, [m.id]: false })); }}>
              {m.variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select>
            {busy === m.id && <ProgressBar value={progress} />}
          </div>
          <div className="m-actions">
            {/* RNNoise ships inside the app bundle. Offering "Download" for it
                contradicted the description right above and implied a network
                fetch that never happens; unbundled models still download. */}
            {m.kind === 'denoise' ? (
              <span className="badge-pill"><IconCheck style={{ width: 12, height: 12, verticalAlign: -2 }} /> Built in</span>
            ) : (
              <>
                <button className="btn sm" disabled={busy !== null} onClick={() => void download(m.id, m.kind)}>
                  <IconDownload style={{ width: 14, height: 14 }} /> {ready[m.id] ? 'Reload' : 'Download'}
                </button>
                <button className="icon-btn" disabled={busy !== null} onClick={() => void remove(m.id)} title="Delete from cache"><IconTrash /></button>
              </>
            )}
          </div>
        </div>
      ))}
    </Modal>
  );
}
