/** First-run onboarding hints. */
import { useState } from 'react';
import { useStore } from '../state/store';
import { Modal } from './ui';
import { IconLemon, IconUpload, IconScissors, IconWand, IconExport } from './Icons';

const STEPS = [
  { icon: <IconLemon />, title: 'Welcome to Lemonit', body: 'A free video editor that runs entirely in your browser. No account, no uploads, no watermark — your media never leaves this device.' },
  { icon: <IconUpload />, title: 'Import & arrange', body: 'Drop video, audio and images into the Edit tab, then drag them onto the multi-track timeline. Trim, split (S), reorder and snap clips together.' },
  { icon: <IconWand />, title: 'Edit & enhance', body: 'Add text, transitions, filters and color grading. The AI tab adds captions, background removal, noise suppression and more — all on-device.' },
  { icon: <IconExport />, title: 'Export & install', body: 'Export MP4, WebM, GIF or MP3 up to 4K. Install Lemonit as an app from the top bar to use it offline on desktop, Android and iOS.' },
];

export function Onboarding() {
  const setUI = useStore((s) => s.setUI);
  const [step, setStep] = useState(0);
  const finish = () => {
    localStorage.setItem('lemonit-onboarded', '1');
    setUI({ showOnboarding: false });
  };
  const s = STEPS[step];
  return (
    <Modal title={`Getting started (${step + 1} of ${STEPS.length})`} onClose={finish}
      footer={
        <>
          <button className="btn ghost" onClick={finish}>Skip</button>
          {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
          {step < STEPS.length - 1
            ? <button className="btn primary" onClick={() => setStep(step + 1)}>Next</button>
            : <button className="btn primary" onClick={finish}>Start editing</button>}
        </>
      }>
      <div className="onboard-hero">
        {s.icon}
        <h2>{s.title}</h2>
        <p>{s.body}</p>
      </div>
      <div className="onboard-steps">
        {STEPS.map((_, i) => (
          <div key={i} className={`onboard-dot ${i === step ? 'active' : ''}`}
            role="presentation" aria-hidden="true" />
        ))}
      </div>
    </Modal>
  );
}
