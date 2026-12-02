/**
 * Built-in sample projects. They are generated entirely from text and canvas
 * background — no media files — so they open instantly, work offline, and carry
 * no third-party rights (CC0). They give a new user something real to explore
 * and export instead of an empty timeline.
 */
import { makeProject, makeTrack, makeClip, defaultText } from './defaults';
import type { Project, Asset, Clip, Keyframe } from '../types';

export interface SampleMeta { id: string; name: string; description: string; shape: string; seconds: number }

export const SAMPLES: SampleMeta[] = [
  { id: 'title-lowerthird', name: 'Title & lower third', description: 'A title card, a name lower third and an outro — text styling and fades.', shape: '16:9', seconds: 12 },
  { id: 'social-reel', name: 'Social reel (9:16)', description: 'A vertical three-slide reel with animated captions.', shape: '9:16', seconds: 9 },
  { id: 'countdown', name: 'Countdown intro', description: 'A 5-4-3-2-1 countdown into a title.', shape: '16:9', seconds: 7 },
];

const kf = (v: number, t = 0): Keyframe => ({ t, v, ease: 'linear' });
const fade = (dur: number): Partial<Record<'opacity', Keyframe[]>> => ({
  opacity: [kf(0, 0), kf(1, Math.min(0.4, dur / 3)), kf(1, dur - Math.min(0.4, dur / 3)), kf(0, dur)],
});

function textClip(trackId: string, content: string, start: number, duration: number, opts: {
  size?: number; color?: string; y?: number; x?: number; weight?: number; stroke?: string; align?: 'left' | 'center' | 'right'; bg?: string | null;
} = {}): Clip {
  return makeClip(trackId, {
    name: content.slice(0, 24),
    start, duration,
    text: defaultText({
      content, size: opts.size ?? 0.09, color: opts.color ?? '#ffffff', weight: opts.weight ?? 700,
      stroke: opts.stroke ?? '#000000', strokeWidth: 0.06, align: opts.align ?? 'center',
      shadow: true, animation: 'fade', animDur: 0.4, bg: opts.bg ?? null,
    }),
    keyframes: {
      ...fade(duration),
      // clip.x/y are offsets from centre (0 = centred), matching the inspector
      // sliders and the renderer's `cx = x*2` clip-space mapping.
      x: [kf(opts.x ?? 0)],
      y: [kf(opts.y ?? 0)],
    },
    colorTag: '#ffb84d',
  });
}

export function buildSample(id: string): { project: Project; assets: Asset[] } | null {
  if (id === 'title-lowerthird') {
    const p = makeProject('Sample — Title & lower third');
    p.settings.background = '#101418';
    const text = p.tracks.find((t) => t.kind === 'text')!;
    text.clips.push(
      textClip(text.id, 'My Video Title', 0, 4, { size: 0.12, color: '#ffe23d', weight: 800 }),
      textClip(text.id, 'A short subtitle goes here', 4, 3, { size: 0.05, color: '#cfd8dc', y: 0.12 }),
      textClip(text.id, 'Your Name', 7, 4, { size: 0.05, align: 'left', x: -0.32, y: 0.34, bg: '#000000' }),
      textClip(text.id, 'Thanks for watching!', 11, 1.5, { size: 0.08, color: '#ffe23d' }),
    );
    return { project: p, assets: [] };
  }
  if (id === 'social-reel') {
    const p = makeProject('Sample — Social reel');
    p.settings.width = 1080; p.settings.height = 1920; p.settings.background = '#1a1030';
    const text = p.tracks.find((t) => t.kind === 'text')!;
    text.clips.push(
      textClip(text.id, '3 tips for better videos', 0, 3, { size: 0.07, color: '#ffffff', weight: 800, y: -0.12 }),
      textClip(text.id, '1. Good light', 3, 3, { size: 0.06, color: '#ffe23d', y: -0.05 }),
      textClip(text.id, '2. Clear audio', 6, 3, { size: 0.06, color: '#7ce0c3', y: -0.05 }),
      textClip(text.id, 'Follow for more', 6.5, 2.5, { size: 0.04, color: '#cfd8dc', y: 0.3 }),
    );
    return { project: p, assets: [] };
  }
  if (id === 'countdown') {
    const p = makeProject('Sample — Countdown intro');
    p.settings.background = '#000000';
    const text = p.tracks.find((t) => t.kind === 'text')!;
    const nums = ['5', '4', '3', '2', '1'];
    nums.forEach((n, i) => {
      text.clips.push(textClip(text.id, n, i, 1, { size: 0.3, color: '#ffe23d', weight: 800 }));
    });
    text.clips.push(textClip(text.id, 'Let’s go!', 5, 2, { size: 0.12, color: '#ffffff', weight: 800 }));
    return { project: p, assets: [] };
  }
  return null;
}
