/**
 * Validates export filter graphs against the REAL @ffmpeg/core wasm engine.
 * Run via: node scripts/test-wasm.mjs --graphs
 * (esbuild bundles the pure graph-builder TS for Node.)
 */
import { build } from 'esbuild';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export async function runGraphTests({ core, run }) {
  mkdirSync('tmp-test', { recursive: true });
  await build({
    entryPoints: ['src/engine/exportGraph.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: 'tmp-test/graph.mjs',
    logLevel: 'silent',
  });
  const { buildFFmpegGraph } = await import('../tmp-test/graph.mjs');

  const FPS = 15, W = 320, H = 240;
  const mkAsset = (id, kind, dur, w = 320, h = 240) => ({
    id, name: kind === 'image' ? id + '.png' : id + '.mp4', kind, mime: kind === 'image' ? 'image/png' : 'video/mp4', size: 1000, duration: dur,
    width: w, height: h, fps: FPS, hasAudio: true, thumb: null, proxyOf: null, createdAt: 0,
  });
  const mkClip = (id, trackId, assetId, start, duration, extra = {}) => ({
    id, trackId, assetId, name: id, start, duration, in: 0.2,
    speed: 1, reversed: false, x: 0, y: 0, scale: 1, rotation: 0,
    flipH: false, flipV: false, opacity: 1, blend: 'normal',
    crop: { l: 0, t: 0, r: 0, b: 0 },
    color: { exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, gamma: 1, vignette: 0, blur: 0, sharpen: 0, lutId: null, curves: null },
    chroma: { enabled: false, color: '#00ff00', similarity: 0.3, smooth: 0.1 },
    mask: { enabled: false, shape: 'rect', x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0.05, invert: false },
    keyframes: {}, volume: 1, fadeIn: 0, fadeOut: 0, eq: { low: 0, mid: 0, high: 0 },
    text: null, transitionOut: null, colorTag: '#fff', ...extra,
  });

  // Generate source media inside the wasm FS.
  const assets = {
    a1: mkAsset('a1', 'video', 6),
    a2: mkAsset('a2', 'video', 6),
    a3: mkAsset('a3', 'video', 4),
    img: mkAsset('img', 'image', 0, 320, 240),
  };
  for (const [id, dur] of [['a1', 6], ['a2', 6], ['a3', 4]]) {
    const r = run(['-f', 'lavfi', '-i', `testsrc=duration=${dur}:size=320x240:rate=${FPS}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${dur}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-f', 'mp4', `media_${id}.mp4`]);
    if (r.ret !== 0) throw new Error('source gen failed: ' + r.logs.slice(-5).join('\n'));
  }
  {
    const r = run(['-f', 'lavfi', '-i', 'color=c=green:s=320x240:d=1', '-frames:v', '1', '-f', 'image2', 'media_img.png']);
    if (r.ret !== 0) throw new Error('image gen failed');
  }

  const base = {
    width: W, height: H, fps: FPS, rangeStart: 0, format: 'mp4',
    bitrateMbps: 1, quality: 'low', audioMode: 'none',
  };

  let pass = 0, fail = 0;
  const test = (name, project, duration, opts = {}) => {
    const res = buildFFmpegGraph({ ...base, ...opts, project, assets, duration });
    // provide text PNGs / bake frames referenced by the graph
    for (const inp of res.inputs) {
      if (inp.kind === 'text') {
        const r = run(['-f', 'lavfi', '-i', `color=c=white@0.5:s=${W}x${H}:d=1`, '-frames:v', '1', inp.name]);
        if (r.ret !== 0) throw new Error('text png gen failed');
      } else if (inp.kind === 'bake') {
        const dir = inp.name.split('/')[0];
        try { core.FS.mkdir(dir); } catch {}
        const frames = Math.ceil(duration * FPS) + 2;
        const r = run(['-f', 'lavfi', '-i', `testsrc=size=${W}x${H}:rate=${FPS}:duration=${duration + 0.2}`,
          '-vf', 'format=rgba', `${dir}/%05d.png`]);
        if (r.ret !== 0) throw new Error('bake gen failed: ' + r.logs.slice(-5).join('\n'));
      }
    }
    const args = [];
    for (const inp of res.inputs) args.push(...inp.args);
    if (res.gif) {
      // two-pass GIF
      const g = res.gif;
      const p1 = [...args, '-filter_complex',
        res.filterGraph + `;[${g.videoLabel}]fps=${g.fps},scale=${g.width}:-1:flags=lanczos,palettegen=max_colors=128[palout]`,
        '-map', '[palout]', '-y', 'pal.png'];
      const r1 = run(p1);
      if (r1.ret !== 0) { console.log(`  ✗ ${name} (palette pass)\n${r1.logs.slice(-8).join('\n')}`); fail++; return res; }
      const palIdx = res.inputs.length;
      const p2 = [...args, '-i', 'pal.png', '-filter_complex',
        res.filterGraph + `;[${g.videoLabel}]fps=${g.fps},scale=${g.width}:-1:flags=lanczos[gx];[gx][${palIdx}:v]paletteuse=dither=bayer:bayer_scale=4[gifout]`,
        '-map', '[gifout]', '-loop', '0', '-t', String(duration), 'out_test.gif'];
      const r2 = run(p2);
      if (r2.ret === 0) { console.log(`  ✓ ${name} (${core.FS.readFile('out_test.gif').length} bytes)`); pass++; core.FS.unlink('out_test.gif'); }
      else { console.log(`  ✗ ${name} (paletteuse)\n${r2.logs.slice(-8).join('\n')}`); fail++; }
      return res;
    }
    if (res.filterGraph) args.push('-filter_complex', res.filterGraph);
    const outFile = opts.format === 'webm' ? 'out_test.webm' : opts.format === 'mp3' ? 'out_test.mp3' : 'out_test.mp4';
    args.push(...res.outputArgs, outFile);
    const r = run(args);
    if (r.ret === 0) {
      const sz = core.FS.readFile(outFile).length;
      console.log(`  ✓ ${name} (${sz} bytes)`);
      pass++;
      core.FS.unlink(outFile);
    } else {
      console.log(`  ✗ ${name}\n${r.logs.slice(-12).join('\n')}`);
      console.log('GRAPH:\n' + res.filterGraph);
      fail++;
      try { core.FS.unlink(outFile); } catch {}
    }
    return res;
  };

  const proj = (tracks) => ({
    id: 'p', name: 't', version: 1,
    settings: { width: W, height: H, fps: FPS, background: '#000000' },
    tracks, markers: [], createdAt: 0, updatedAt: 0,
  });
  const track = (id, kind, clips) => ({ id, kind, name: kind, muted: false, hidden: false, locked: false, clips });

  console.log('[graphs] running export-graph validation…');

  // 1. simple cut
  test('single clip', proj([track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 2)])]), 2);

  // 2. two clips + crossfade
  test('crossfade', proj([track('t1', 'video', [
    mkClip('c1', 't1', 'a1', 0, 2, { transitionOut: { type: 'crossfade', duration: 0.6 } }),
    mkClip('c2', 't1', 'a2', 2, 2),
  ])]), 4);

  // 3. all transition types
  for (const tt of ['fadeblack', 'fadewhite', 'wipeleft', 'slideleft', 'circleopen', 'zoomin', 'pixelize']) {
    test(`transition ${tt}`, proj([track('t1', 'video', [
      mkClip('c1', 't1', 'a1', 0, 1.5, { transitionOut: { type: tt, duration: 0.5 } }),
      mkClip('c2', 't1', 'a2', 1.5, 1.5),
    ])]), 3);
  }

  // 4. gap + speed + reverse
  test('gap+speed+reverse', proj([track('t1', 'video', [
    mkClip('c1', 't1', 'a1', 0.5, 1.5, { speed: 2 }),
    mkClip('c2', 't1', 'a2', 3, 1, { reversed: true, in: 3 }),
  ])]), 4.5);

  // 5. overlay PiP + chroma + mask + grading
  test('overlay chroma+mask+grade', proj([
    track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 3)]),
    track('t2', 'overlay', [mkClip('c2', 't2', 'a2', 0.5, 2, {
      scale: 0.4, x: 0.2, y: -0.15,
      chroma: { enabled: true, color: '#00ff00', similarity: 0.3, smooth: 0.1 },
      mask: { enabled: true, shape: 'ellipse', x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0.08, invert: false },
      color: { exposure: 0.2, contrast: 0.15, saturation: 0.2, temperature: 0.3, tint: 0.1, gamma: 1.1, vignette: 0.3, blur: 1, sharpen: 0.3, lutId: null, curves: { r: [{x:0,y:0},{x:0.5,y:0.6},{x:1,y:1}], g: [{x:0,y:0},{x:1,y:1}], b: [{x:0,y:0},{x:1,y:1}] } },
    })]),
  ]), 3);

  // 6. keyframed position overlay
  test('keyframed x/y overlay', proj([
    track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 3)]),
    track('t2', 'overlay', [mkClip('c2', 't2', 'a2', 0, 2.5, {
      scale: 0.35, keyframes: { x: [{ t: 0, v: -0.3, ease: 'linear' }, { t: 2, v: 0.3, ease: 'linear' }] },
    })]),
  ]), 3);

  // 7. text overlay
  test('text overlay', proj([
    track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 3)]),
    track('t3', 'text', [mkClip('c3', 't3', null, 0.5, 2, { text: { content: 'Hi', font: 'Inter', size: 0.1, color: '#fff', weight: 700, italic: false, bg: null, stroke: null, strokeWidth: 0.06, align: 'center', shadow: true, letterSpacing: 0, animation: 'fade', animDur: 0.4 } })]),
  ]), 3);

  // 8. blend mode overlay (screen)
  test('blend screen', proj([
    track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 3)]),
    track('t2', 'overlay', [mkClip('c2', 't2', 'a2', 0.5, 1.5, { scale: 0.5, blend: 'screen' })]),
  ]), 3);

  // 9. baked overlay (keyframed scale)
  test('baked keyframed scale', proj([
    track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 2)]),
    track('t2', 'overlay', [mkClip('c2', 't2', 'a2', 0, 1.5, { scale: 0.4, keyframes: { scale: [{ t: 0, v: 0.2, ease: 'linear' }, { t: 1.5, v: 0.6, ease: 'linear' }] } })]),
  ]), 2);

  // 10. image clip + rotation + crop
  test('image rotate+crop', proj([track('t1', 'video', [
    mkClip('c1', 't1', 'img', 0, 2, { rotation: 30, crop: { l: 0.1, t: 0.1, r: 0.1, b: 0.1 } }),
  ])]), 2);

  // 11. overlay transition pair
  test('overlay transition pair', proj([
    track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 4)]),
    track('t2', 'overlay', [
      mkClip('c2', 't2', 'a2', 0.5, 1.5, { scale: 0.4, transitionOut: { type: 'crossfade', duration: 0.5 } }),
      mkClip('c3', 't2', 'a3', 2, 1.5, { scale: 0.4 }),
    ]),
  ]), 4);

  // 12. audio fallback graph
  test('audio fallback', proj([
    track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 2, { fadeIn: 0.3, fadeOut: 0.3, eq: { low: 3, mid: -2, high: 4 } })]),
    track('t4', 'audio', [mkClip('c4', 't4', 'a2', 1, 2, { speed: 1.5 })]),
  ]), 3, { audioMode: 'fallback' });

  // 13. webm + gif + mp3
  test('webm vp8', proj([track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 1.5)])]), 1.5, { format: 'webm' });
  test('gif', proj([track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 1.5)])]), 1.5, { format: 'gif' });
  test('mp3', proj([track('t1', 'video', [mkClip('c1', 't1', 'a1', 0, 1.5)])]), 1.5, { format: 'mp3', audioMode: 'fallback' });

  // 14. range offset
  test('range offset', proj([track('t1', 'video', [
    mkClip('c1', 't1', 'a1', 1, 3),
  ])]), 2, { rangeStart: 1.5 });

  console.log(`[graphs] ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
}
