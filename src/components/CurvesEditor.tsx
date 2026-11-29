/** RGB curves editor — draggable control points per channel. */
import { useRef, useState, useEffect, useCallback } from 'react';
import type { Clip, CurvePoint } from '../types';
import { useStore } from '../state/store';
import { clamp } from '../lib/utils';

type Channel = 'r' | 'g' | 'b';
const COLORS: Record<Channel, string> = { r: '#ff5c6c', g: '#3ddc84', b: '#5b9dff' };

export function CurvesEditor({ clip }: { clip: Clip }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [channel, setChannel] = useState<Channel>('r');
  const updateClipColor = useStore((s) => s.updateClipColor);
  const dragIdx = useRef<number | null>(null);
  const armed = useRef(false);

  const curves = clip.color.curves ?? {
    r: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
    g: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
    b: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
  };

  const draw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const size = c.width;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    // grid
    ctx.strokeStyle = 'rgba(128,128,128,0.18)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const p = (i / 4) * size;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
    }
    // diagonal reference
    ctx.strokeStyle = 'rgba(128,128,128,0.3)';
    ctx.beginPath(); ctx.moveTo(0, size); ctx.lineTo(size, 0); ctx.stroke();
    // curves
    (['r', 'g', 'b'] as Channel[]).forEach((ch) => {
      const pts = [...curves[ch]].sort((a, b) => a.x - b.x);
      ctx.strokeStyle = ch === channel ? COLORS[ch] : COLORS[ch] + '55';
      ctx.lineWidth = ch === channel ? 2.5 : 1.5;
      ctx.beginPath();
      for (let i = 0; i <= 100; i++) {
        const x = i / 100;
        const y = sampleCurve(pts, x);
        const px = x * size, py = (1 - y) * size;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      // points
      if (ch === channel) {
        ctx.fillStyle = COLORS[ch];
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(p.x * size, (1 - p.y) * size, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
  }, [curves, channel]);

  useEffect(() => { draw(); }, [draw]);

  const toCurve = (e: React.PointerEvent): CurvePoint => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const setPoints = (pts: CurvePoint[]) => {
    if (armed.current) { armed.current = false; useStore.getState().beginHistory(); }
    updateClipColor(clip.id, { curves: { ...curves, [channel]: pts.sort((a, b) => a.x - b.x) } }, false);
  };

  const onDown = (e: React.PointerEvent) => {
    armed.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const p = toCurve(e);
    const pts = [...curves[channel]];
    // find nearby point
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    let nearest = -1, best = 14;
    pts.forEach((pt, i) => {
      const dx = pt.x * rect.width - (e.clientX - rect.left);
      const dy = (1 - pt.y) * rect.height - (e.clientY - rect.top);
      const d = Math.hypot(dx, dy);
      if (d < best) { best = d; nearest = i; }
    });
    if (nearest >= 0) {
      dragIdx.current = nearest;
    } else {
      pts.push(p);
      pts.sort((a, b) => a.x - b.x);
      dragIdx.current = pts.findIndex((pt) => pt === p);
      setPoints(pts);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (dragIdx.current === null) return;
    const p = toCurve(e);
    const pts = [...curves[channel]];
    const i = dragIdx.current;
    // keep endpoints' x fixed
    const isEnd = i === 0 || i === pts.length - 1;
    pts[i] = { x: isEnd ? pts[i].x : p.x, y: p.y };
    if (!isEnd) pts.sort((a, b) => a.x - b.x);
    setPoints(pts);
  };
  const onUp = () => { dragIdx.current = null; };
  const onDouble = (e: React.MouseEvent) => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    const pts = [...curves[channel]];
    let nearest = -1, best = 14;
    pts.forEach((pt, i) => {
      const d = Math.hypot(pt.x * rect.width - (e.clientX - rect.left), (1 - pt.y) * rect.height - (e.clientY - rect.top));
      if (d < best) { best = d; nearest = i; }
    });
    if (nearest > 0 && nearest < pts.length - 1) {
      pts.splice(nearest, 1);
      setPoints(pts);
    }
  };

  return (
    <div>
      <div className="seg" style={{ marginBottom: 6 }}>
        {(['r', 'g', 'b'] as Channel[]).map((ch) => (
          <button key={ch} className={channel === ch ? 'active' : ''} onClick={() => setChannel(ch)} style={channel === ch ? { background: COLORS[ch], color: '#000' } : undefined}>
            {ch.toUpperCase()}
          </button>
        ))}
      </div>
      <canvas
        ref={canvasRef} width={240} height={240} className="curves-canvas"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={onDouble}
      />
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
        <span className="small faint">Click to add · double-click to remove</span>
        <button className="btn sm ghost" onClick={() => updateClipColor(clip.id, { curves: null })}>Reset</button>
      </div>
    </div>
  );
}

function sampleCurve(pts: CurvePoint[], x: number): number {
  if (x <= pts[0].x) return pts[0].y;
  if (x >= pts[pts.length - 1].x) return pts[pts.length - 1].y;
  for (let i = 0; i < pts.length - 1; i++) {
    if (x >= pts[i].x && x <= pts[i + 1].x) {
      const t = (x - pts[i].x) / (pts[i + 1].x - pts[i].x || 1);
      const s = t * t * (3 - 2 * t);
      return pts[i].y + (pts[i + 1].y - pts[i].y) * s;
    }
  }
  return x;
}
