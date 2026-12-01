/**
 * Scopes panel: waveform, vectorscope and histogram of the frame the preview is
 * actually showing. Pixels come from Renderer.readFrame() via the player's
 * capture hook, so the scopes measure the graded composite rather than the
 * source media.
 */
import { useEffect, useRef, useState } from 'react';
import { player } from '../engine/player';
import {
  computeWaveform, computeVectorscope, paintDensity, type WaveformChannel,
} from '../lib/scopes';
import { computeHistogram } from '../lib/histogram';
import { Segmented } from './ui';
import { EmptyHint } from './ui';
import { IconWave } from './Icons';

type Mode = 'luma' | 'parade';

const SCOPE_W = 256, SCOPE_H = 128, VEC_SIZE = 160;

export function Scopes() {
  const [mode, setMode] = useState<Mode>('luma');
  const [live, setLive] = useState(false);
  const [stats, setStats] = useState<{ high: number; low: number; sat: number; angle: number; luma: number } | null>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const vecRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    let raf = 0;
    let last = 0;
    let alive = true;

    const drawWave = (canvas: HTMLCanvasElement, rgba: Uint8Array, w: number, h: number, channels: WaveformChannel[], colors: [number, number, number][]) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return { high: 0, low: 0 };
      const img = ctx.createImageData(SCOPE_W, SCOPE_H);
      // Accumulate per CHANNEL, not per pixel: a parade has to keep red, green
      // and blue traces apart, so each one is painted in its own colour and the
      // three are added together. Overlaps read as white, like a real parade.
      const acc = new Float32Array(SCOPE_W * SCOPE_H * 3);
      let high = 0, low = 0;
      channels.forEach((ch, ci) => {
        const wf = computeWaveform(rgba, w, h, ch, SCOPE_W, SCOPE_H);
        high = Math.max(high, wf.clippedHigh); low = Math.max(low, wf.clippedLow);
        const one = new Uint8ClampedArray(SCOPE_W * SCOPE_H * 4);
        paintDensity(wf.data, SCOPE_W, SCOPE_H, one, colors[ci]);
        for (let i = 0; i < SCOPE_W * SCOPE_H; i++) {
          for (let c = 0; c < 3; c++) acc[i * 3 + c] += one[i * 4 + c];
        }
      });
      for (let i = 0; i < SCOPE_W * SCOPE_H; i++) {
        img.data[i * 4] = Math.min(255, acc[i * 3]);
        img.data[i * 4 + 1] = Math.min(255, acc[i * 3 + 1]);
        img.data[i * 4 + 2] = Math.min(255, acc[i * 3 + 2]);
        img.data[i * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      // 0 / 100 IRE guides
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1;
      for (const f of [0.02, 0.5, 0.98]) {
        const y = Math.round(f * SCOPE_H) + 0.5;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SCOPE_W, y); ctx.stroke();
      }
      return { high, low };
    };

    const drawVec = (canvas: HTMLCanvasElement, rgba: Uint8Array) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return { sat: 0, angle: 0 };
      const vs = computeVectorscope(rgba, VEC_SIZE);
      const img = ctx.createImageData(VEC_SIZE, VEC_SIZE);
      paintDensity(vs.data, VEC_SIZE, VEC_SIZE, img.data, [245, 217, 10]);
      ctx.putImageData(img, 0, 0);
      // Graticule: neutral centre and the 75% saturation circle.
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(VEC_SIZE / 2, VEC_SIZE / 2, VEC_SIZE * 0.375, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(VEC_SIZE / 2, 0); ctx.lineTo(VEC_SIZE / 2, VEC_SIZE);
      ctx.moveTo(0, VEC_SIZE / 2); ctx.lineTo(VEC_SIZE, VEC_SIZE / 2);
      ctx.stroke();
      return { sat: vs.meanSaturation, angle: vs.meanAngle };
    };

    const drawHist = (canvas: HTMLCanvasElement, rgba: Uint8Array) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return 0;
      const h = computeHistogram(rgba, 2);
      const W = SCOPE_W, H = 64;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#0b0d10';
      ctx.fillRect(0, 0, W, H);
      const peak = Math.max(1, ...h.luma);
      ctx.fillStyle = 'rgba(245,217,10,0.85)';
      for (let x = 0; x < W; x++) {
        const v = h.luma[x] / peak;
        const bh = Math.max(0, Math.round(v * H));
        ctx.fillRect(x, H - bh, 1, bh);
      }
      return h.meanLuma;
    };

    player.onCapture = (f) => {
      if (!alive) return;
      const wc = waveRef.current, vc = vecRef.current, hc = histRef.current;
      if (!wc || !vc || !hc) return;
      const parade = modeRef.current === 'parade';
      const wres = drawWave(wc, f.data, f.width, f.height,
        parade ? ['r', 'g', 'b'] : ['luma'],
        parade ? [[255, 90, 90], [90, 255, 120], [110, 160, 255]] : [[245, 217, 10]]);
      const vres = drawVec(vc, f.data);
      const meanLuma = drawHist(hc, f.data);
      setStats({ high: wres.high, low: wres.low, sat: vres.sat, angle: vres.angle, luma: meanLuma });
      setLive(true);
    };

    const tick = (t: number) => {
      if (!alive) return;
      // ~6 Hz is plenty for a scope and keeps readPixels off the hot path.
      if (t - last > 160) { last = t; player.requestCapture(); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { alive = false; cancelAnimationFrame(raf); player.onCapture = null; };
  }, []);

  return (
    <div className="scopes">
      <div className="scope-head">
        <Segmented value={mode} onChange={(v) => setMode(v)}
          options={[{ value: 'luma', label: 'Luma' }, { value: 'parade', label: 'RGB parade' }]} />
      </div>
      {!live && (
        <EmptyHint icon={<IconWave />}>
          Scopes read the preview. Add a clip and press play — or just leave the
          playhead on a frame — to see levels.
        </EmptyHint>
      )}
      <div className={live ? '' : 'scope-idle'}>
        <div className="scope-label">Waveform · 0–100 IRE</div>
        <canvas ref={waveRef} width={SCOPE_W} height={SCOPE_H} className="scope-canvas" aria-label="Waveform monitor" />
        <div className="scope-row">
          <div>
            <div className="scope-label">Vectorscope</div>
            <canvas ref={vecRef} width={VEC_SIZE} height={VEC_SIZE} className="scope-canvas vec" aria-label="Vectorscope" />
          </div>
          <div className="scope-readouts">
            {stats && (
              <>
                <div className="scope-stat"><span>Mean luma</span><b>{(stats.luma * 100).toFixed(0)}%</b></div>
                <div className="scope-stat"><span>Saturation</span><b>{(stats.sat * 100).toFixed(0)}%</b></div>
                <div className="scope-stat"><span>Hue angle</span><b>{stats.angle.toFixed(0)}°</b></div>
                <div className={`scope-stat${stats.high > 0.01 ? ' warn' : ''}`}>
                  <span>Clipped high</span><b>{(stats.high * 100).toFixed(1)}%</b>
                </div>
                <div className={`scope-stat${stats.low > 0.05 ? ' warn' : ''}`}>
                  <span>Crushed low</span><b>{(stats.low * 100).toFixed(1)}%</b>
                </div>
              </>
            )}
          </div>
        </div>
        <div className="scope-label">Histogram</div>
        <canvas ref={histRef} width={SCOPE_W} height={64} className="scope-canvas" aria-label="Histogram" />
      </div>
    </div>
  );
}
