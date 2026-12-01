/**
 * Phase 7 tests: format registry, media probing, auto-fix plans, subtitles,
 * timeline interchange, RAW/PSD byte readers and the Lottie evaluator.
 * Everything here is pure, so CI needs no browser and no FFmpeg.
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
globalThis.window = { innerWidth: 1400, addEventListener() {}, removeEventListener() {} };
globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({ getContext: () => null, style: {} }) };

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/formats.ts', out: 'formats' },
    { in: 'src/lib/mediaInfo.ts', out: 'mediaInfo' },
    { in: 'src/lib/normalize.ts', out: 'normalize' },
    { in: 'src/lib/subtitles.ts', out: 'subtitles' },
    { in: 'src/lib/xml.ts', out: 'xml' },
    { in: 'src/lib/interchange.ts', out: 'interchange' },
    { in: 'src/lib/imageBytes.ts', out: 'imageBytes' },
    { in: 'src/lib/rawImage.ts', out: 'rawImage' },
    { in: 'src/lib/lottie.ts', out: 'lottie' },
  ],
  bundle: true, splitting: true, format: 'esm', platform: 'node',
  outdir: 'tmp-test/fmt', outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const F = await import('../tmp-test/fmt/formats.mjs');
const MI = await import('../tmp-test/fmt/mediaInfo.mjs');
const N = await import('../tmp-test/fmt/normalize.mjs');
const SUB = await import('../tmp-test/fmt/subtitles.mjs');
const X = await import('../tmp-test/fmt/xml.mjs');
const IC = await import('../tmp-test/fmt/interchange.mjs');
const IB = await import('../tmp-test/fmt/imageBytes.mjs');
const RAW = await import('../tmp-test/fmt/rawImage.mjs');
const LOT = await import('../tmp-test/fmt/lottie.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { console.log(`  \u2713 ${n}`); pass++; } else { console.log(`  \u2717 ${n} ${x}`); fail++; } };
const eq = (n, a, b) => ok(n, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const near = (n, a, b, tol = 1e-6) => ok(n, Math.abs(a - b) <= tol, `got ${a}, want ${b} ±${tol}`);

console.log('\n[formats] registry');
{
  ok('every requested video container is listed', ['mp4', 'mov', 'mkv', 'avi', 'webm', 'hevc', 'prores'].every((e) => F.formatFor(`x.${e}`)));
  ok('every requested audio format is listed', ['mp3', 'wav', 'aac', 'flac'].every((e) => F.formatFor(`x.${e}`)?.group === 'audio'));
  ok('every requested image format is listed', ['jpg', 'png', 'webp', 'heic', 'cr2', 'nef', 'arw', 'dng', 'psd', 'svg', 'gif'].every((e) => F.formatFor(`x.${e}`)));
  ok('Lottie is listed', F.formatFor('anim.json')?.path === 'lottie');
  eq('MKV routes through FFmpeg', F.formatFor('a.mkv').path, 'ffmpeg');
  eq('HEIC routes through FFmpeg', F.formatFor('a.heic').path, 'ffmpeg');
  eq('CR2 uses the embedded preview', F.formatFor('a.cr2').path, 'raw-preview');
  eq('PSD reads the composite', F.formatFor('a.psd').path, 'psd');
  eq('SVG is an image', F.formatFor('a.svg').group, 'image');
  eq('classification is case-insensitive', F.classifyFile('CLIP.MOV').ext, 'mov');
  eq('a query string does not break the extension', F.classifyFile('clip.mp4?x=1').ext, 'mp4');
  eq('phones that report octet-stream still classify by extension', F.classifyFile('clip.mkv', 'application/octet-stream').group, 'video');
  eq('an unknown extension with a video MIME still imports', F.classifyFile('clip.weird', 'video/mp4').group, 'video');
  eq('a truly unknown file is refused', F.classifyFile('notes.txt', 'text/plain'), null);
  ok('the accept list includes every media extension', F.IMPORT_ACCEPT.includes('.cr2') && F.IMPORT_ACCEPT.includes('.mkv') && F.IMPORT_ACCEPT.includes('.heic'));
  ok('the accept list excludes project files', !F.IMPORT_ACCEPT.includes('.edl'));
  ok('subtitles have their own accept list', F.SUBTITLE_ACCEPT === '.srt,.vtt,.ass,.ssa', F.SUBTITLE_ACCEPT);
  ok('fonts have their own accept list', F.FONT_ACCEPT.includes('.woff2'));
  ok('the docs table covers every group', F.formatGroups().length === 7);
  ok('every format with a limitation states it', F.FORMATS.filter((f) => ['raw-preview', 'psd', 'lottie'].includes(f.path)).every((f) => !!f.note));
  const ids = F.EXPORT_FORMATS.map((f) => f.id);
  ok('export covers video, audio-only, sequences, GIF, PNG and PDF',
    ['mp4', 'webm', 'gif', 'mp3', 'wav', 'png-sequence', 'jpeg-sequence', 'png', 'pdf'].every((id) => ids.includes(id)));
  ok('open codecs are offered', ids.includes('webm-vp9') && ids.includes('mp4-av1') && ids.includes('ogg') && ids.includes('flac'));
  ok('every export format documents its patent position', F.EXPORT_FORMATS.every((f) => !!f.patent));
  ok('AV1 is honestly marked WebCodecs-only', F.exportFormat('mp4-av1').engines.join() === 'webcodecs');
  ok('the FFmpeg build is documented as GPL', F.FFMPEG_BUILD.license.includes('GPL'));
  ok('the build lists what is absent', F.FFMPEG_BUILD.absent.some((a) => a.includes('libaom')));
  eq('export kind of a sequence is image', F.exportKind('png-sequence'), 'image');
}

console.log('\n[mediaInfo] parsing the FFmpeg banner');
const ROTATED = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'phone.mov':
  Metadata:
    major_brand     : qt
    creation_time   : 2024-05-01T10:00:00.000000Z
  Duration: 00:00:12.34, start: 0.000000, bitrate: 12000 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1920x1080 [SAR 1:1 DAR 16:9], 11900 kb/s, 30 fps, 30 tbr, 600 tbn (default)
    Metadata:
      rotate          : 90
    Side data:
      displaymatrix: rotation of -90.00 degrees
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)`;
const HDR = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'hdr10.mp4':
  Duration: 00:00:05.00, start: 0.000000, bitrate: 50000 kb/s
  Stream #0:0: Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/smpte2084), 3840x2160 [SAR 1:1 DAR 16:9], 50000 kb/s, 59.94 fps, 59.94 tbr, 60k tbn`;
const HLG = `Input #0, matroska,webm, from 'hlg.mkv':
  Duration: 00:00:04.00, start: 0.000000, bitrate: 30000 kb/s
  Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 1920x1080, 30000 kb/s, 25 fps, 25 tbr`;
const VFR = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'screen.mp4':
  Duration: 00:01:00.00, start: 0.000000, bitrate: 2000 kb/s
  Stream #0:0: Video: h264 (High), yuv420p(tv, bt709), 2560x1440, 2000 kb/s, 23.71 fps, 60 tbr, 15360 tbn`;
const ANAMORPHIC = `Input #0, avi, from 'dv.avi':
  Duration: 00:00:03.00, start: 0.000000, bitrate: 25000 kb/s
  Stream #0:0: Video: dvvideo, yuv420p(bt470bg), 720x576 [SAR 16:15 DAR 4:3], 25000 kb/s, 25 fps, 25 tbr`;
{
  const a = MI.parseMediaInfo(ROTATED);
  eq('container', a.container, 'mov,mp4,m4a,3gp,3g2,mj2');
  near('duration', a.duration, 12.34, 1e-9);
  eq('video codec', a.video.codec, 'h264');
  eq('width', a.video.width, 1920);
  eq('height', a.video.height, 1080);
  eq('audio codec', a.audio.codec, 'aac');
  eq('sample rate', a.audio.sampleRate, 48000);
  eq('channels', a.audio.channels, 'stereo');
  eq('rotation is normalised to a positive turn', a.rotation, 90);
  eq('colour is Rec.709', MI.colorKindOf(a), 'sdr709');
  ok('a CFR file is not flagged as VFR', !MI.isVariableFrameRate(a));
  eq('target rate', MI.targetFrameRate(a), 30);

  const h = MI.parseMediaInfo(HDR);
  eq('HDR10 transfer detected', h.video.colorTransfer, 'smpte2084');
  eq('HDR10 primaries detected', h.video.colorPrimaries, 'bt2020');
  eq('10-bit depth detected', MI.bitDepthOf(h.video.pixelFormat), 10);
  eq('colour kind is hdr10', MI.colorKindOf(h), 'hdr10');
  near('59.94 fps preserved', MI.targetFrameRate(h), 59.94, 1e-9);

  const g = MI.parseMediaInfo(HLG);
  eq('HLG detected', MI.colorKindOf(g), 'hlg');
  const v = MI.parseMediaInfo(VFR);
  ok('avg vs base fps mismatch flags VFR', MI.isVariableFrameRate(v));
  eq('VFR conforms to the base rate', MI.targetFrameRate(v), 60);
  const an = MI.parseMediaInfo(ANAMORPHIC);
  eq('SAR read', an.video.sar, '16:15');
  eq('SDR 601 detected', MI.colorKindOf(an), 'sdr601');
  eq('unknown colour when untagged', MI.colorKindOf(MI.parseMediaInfo('Input #0, avi, from \'x\':\n  Stream #0:0: Video: rawvideo, yuv420p, 320x240, 25 fps, 25 tbr')), 'unknown');
  eq('8-bit assumed for plain yuv420p', MI.bitDepthOf('yuv420p'), 8);
  eq('32-bit float recognised', MI.bitDepthOf('gbrpf32le'), 32);
  const s = MI.summarize(h);
  ok('summary is complete', s.width === 3840 && s.bitDepth === 10 && s.color === 'hdr10' && !s.hasAudio);
}

console.log('\n[normalize] auto-fix plans');
{
  const clean = MI.parseMediaInfo(ROTATED.replace(/rotate\s*:\s*90/, 'rotate          : 0').replace(/displaymatrix: rotation of -90.00 degrees/, 'displaymatrix: rotation of -0.00 degrees'));
  const p0 = N.planNormalization(clean);
  ok('a clean file needs no fix', !p0.needed, p0.summary);
  eq('and says so', p0.summary, 'No correction needed');

  const rot = N.planNormalization(MI.parseMediaInfo(ROTATED));
  ok('rotation is a reason', rot.reasons.some((r) => /90°/.test(r)));
  ok('a transpose filter is emitted', rot.vf.includes('transpose=1'));
  ok('autorotate is disabled so it is not applied twice', rot.args.includes('-noautorotate'));
  ok('the rotate tag is cleared', rot.args.includes('rotate=0'));
  eq('270° transposes the other way', N.rotationChain(270).join(), 'transpose=2');
  eq('180° is two transposes', N.rotationChain(180).length, 2);
  eq('0° needs nothing', N.rotationChain(0).length, 0);

  const vfr = N.planNormalization(MI.parseMediaInfo(VFR));
  ok('VFR is a reason', vfr.reasons.some((r) => /Variable frame rate/.test(r)));
  ok('CFR mode is requested', vfr.args.includes('cfr'));
  eq('at the base rate', vfr.args[vfr.args.indexOf('-r') + 1], '60');
  ok('turning the fix off removes it', !N.planNormalization(MI.parseMediaInfo(VFR), { ...N.DEFAULT_NORMALIZE, fixFrameRate: false }).args.includes('cfr'));

  const hdr = N.planNormalization(MI.parseMediaInfo(HDR));
  ok('HDR10 is a reason', hdr.reasons.some((r) => /HDR10/.test(r)));
  ok('the chain goes through linear light', hdr.vf.some((f) => f.includes('transfer=linear')));
  ok('PQ uses 100 nits nominal', hdr.vf.some((f) => f.includes('npl=100')));
  ok('tone mapping is applied', hdr.vf.some((f) => f.startsWith('tonemap=')));
  ok('the result is tagged Rec.709', hdr.vf.some((f) => f.includes('transfer=bt709:matrix=bt709')));
  ok('and converted to 8-bit 4:2:0 for compatibility', hdr.vf.includes('format=yuv420p'));
  const hlg = N.planNormalization(MI.parseMediaInfo(HLG));
  ok('HLG uses 1000 nits nominal', hlg.vf.some((f) => f.includes('npl=1000')));
  ok('HLG is named in the reason', hlg.reasons.some((r) => /HLG/.test(r)));
  ok('the tone-map operator is configurable', N.toneMapChain('hdr10', 'mobius').some((f) => f.includes('tonemap=mobius')));

  const an = N.planNormalization(MI.parseMediaInfo(ANAMORPHIC));
  ok('non-square pixels are corrected', an.vf.some((f) => f.startsWith('scale=iw*16/15')));
  ok('SAR is reset', an.vf.includes('setsar=1'));

  const log = N.planNormalization(MI.parseMediaInfo(ROTATED), { ...N.DEFAULT_NORMALIZE, fixRotation: false, log: 'slog3' });
  ok('log expansion is a reason', log.reasons.some((r) => /S-Log3/.test(r)));
  ok('a 3D LUT is applied', log.vf.some((f) => f.startsWith('lut3d=')));
}

console.log('\n[normalize] log curves and generated LUTs');
{
  near('S-Log3 middle grey decodes to 18%', N.logToLinear('slog3', 420 / 1023), 0.1881, 0.001);
  near('V-Log middle grey decodes to ~18%', N.logToLinear('vlog', 0.42), 0.18, 0.03);
  near('LogC middle grey decodes to ~18%', N.logToLinear('logc', 0.391007), 0.18, 0.01);
  near('Canon Log mid decodes sanely', N.logToLinear('clog', 0.5), 0.784, 0.05);
  ok('S-Log3 is monotonic', [0.1, 0.3, 0.5, 0.7, 0.9].every((v, i, arr) => i === 0 || N.logToLinear('slog3', v) > N.logToLinear('slog3', arr[i - 1])));
  ok('the toe segment is continuous', Math.abs(N.logToLinear('slog3', 0.167) - N.logToLinear('slog3', 0.168)) < 0.01);
  near('no log curve is a pass-through', N.logToLinear('none', 0.42), 0.42);
  near('Rec.709 encode of 18% grey', N.rec709Encode(0.18), 0.4090, 0.001);
  near('Rec.709 has a linear toe', N.rec709Encode(0.01), 0.045, 1e-9);
  ok('the shoulder never exceeds 1', N.shoulder(50) <= 1 && N.shoulder(50) > 0.99);
  near('the shoulder is continuous at the knee', N.shoulder(0.8), 0.8, 1e-9);
  ok('exact curves are labelled exact', !N.logSpec('slog3').approximate && !N.logSpec('vlog').approximate);
  ok('generic curves are labelled approximate', N.logSpec('nlog').approximate && /Generic/.test(N.logSpec('nlog').note));

  const cube = N.logLut('slog3', 17);
  const lines = cube.trim().split('\n');
  const dataLines = lines.filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l));
  eq('a 17-point cube has 17³ entries', dataLines.length, 17 * 17 * 17);
  ok('the size header is right', cube.includes('LUT_3D_SIZE 17'));
  ok('the domain is declared', cube.includes('DOMAIN_MIN 0.0 0.0 0.0') && cube.includes('DOMAIN_MAX 1.0 1.0 1.0'));
  ok('every value is in range', dataLines.every((l) => l.split(' ').every((v) => Number(v) >= 0 && Number(v) <= 1)));
  const mid = dataLines[Math.floor(dataLines.length / 2)].split(' ').map(Number);
  ok('the cube expands mid grey brighter than the code value', mid[0] > 0.35, JSON.stringify(mid));
  ok('an approximate flavour says so in the title', N.logLut('nlog', 5).includes('approximate'));
  ok('a 33-point cube is the default size', N.logLut('slog3').includes('LUT_3D_SIZE 33'));
}

console.log('\n[subtitles] SRT / VTT / ASS');
{
  const srt = `1
00:00:01,000 --> 00:00:03,500
Hello world

2
00:00:04,000 --> 00:00:06,000
<i>Second</i> line
with a break
`;
  const cues = SUB.parseSubtitles(srt, 'srt');
  eq('two cues parsed', cues.length, 2);
  near('first start', cues[0].start, 1);
  near('first end', cues[0].end, 3.5);
  eq('inline tags stripped', cues[1].text, 'Second line\nwith a break');
  eq('SRT round-trips', SUB.parseSubtitles(SUB.toSRT(cues), 'srt').length, 2);
  near('SRT round-trip keeps timing', SUB.parseSubtitles(SUB.toSRT(cues), 'srt')[0].end, 3.5);

  const vtt = `WEBVTT

NOTE this is a comment

intro
00:01.000 --> 00:03.000 align:left
<v Narrator>Welcome</v>

00:00:04.000 --> 00:00:05.000
Second
`;
  const vc = SUB.parseSubtitles(vtt, 'vtt');
  eq('VTT cues parsed, NOTE skipped', vc.length, 2);
  eq('mm:ss.mmm timestamps work', vc[0].start, 1);
  eq('voice span becomes the name', vc[0].name, 'Narrator');
  eq('align setting is kept', vc[0].align, 7);
  eq('voice markup is stripped from the text', vc[0].text, 'Welcome');
  ok('VTT output starts with WEBVTT', SUB.toVTT(vc).startsWith('WEBVTT'));
  eq('VTT round-trips', SUB.parseSubtitles(SUB.toVTT(vc), 'vtt').length, 2);

  const ass = `[Script Info]
Title: test
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Inter,64

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,Bob,0,0,0,,{\\an8}Hello, world
Dialogue: 0,0:00:04.50,0:00:06.25,Default,,0,0,0,,Line one\\NLine two
`;
  const ac = SUB.parseSubtitles(ass, 'ass');
  eq('ASS dialogues parsed', ac.length, 2);
  eq('commas inside the text survive', ac[0].text, 'Hello, world');
  eq('speaker name read', ac[0].name, 'Bob');
  eq('override block stripped, alignment kept', ac[0].align, 8);
  eq('ASS line breaks become newlines', ac[1].text, 'Line one\nLine two');
  near('centisecond timing', ac[1].end, 6.25);
  const out = SUB.toASS(ac, { width: 1080, height: 1920 });
  ok('ASS output carries the resolution', out.includes('PlayResX: 1080') && out.includes('PlayResY: 1920'));
  ok('ASS output keeps alignment', out.includes('{\\an8}'));
  eq('ASS round-trips', SUB.parseSubtitles(out, 'ass').length, 2);

  eq('format detection by extension', SUB.detectSubtitleFormat('a.vtt'), 'vtt');
  eq('format detection by content', SUB.detectSubtitleFormat('a.txt', 'WEBVTT\n\n'), 'vtt');
  eq('ASS detected by content', SUB.detectSubtitleFormat('a.txt', '[Script Info]\n'), 'ass');
  eq('CRLF and BOM are tolerated', SUB.parseSubtitles('\ufeff' + srt.replace(/\n/g, '\r\n'), 'srt').length, 2);
  eq('a missing blank line between cues still parses', SUB.parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:03,000 --> 00:00:04,000\nB\n', 'srt').length, 2);
  eq('a zero-length cue is dropped', SUB.parseSubtitles('1\n00:00:01,000 --> 00:00:01,000\nA\n', 'srt').length, 0);
  eq('timestamps never roll over to :60', SUB.srtTimestamp(1.9999), '00:00:02,000');
  eq('ASS centiseconds never roll over', SUB.assTimestamp(1.999), '0:00:02.00');
  const norm = SUB.normalizeCues([{ start: 0, end: 5, text: 'a' }, { start: 3, end: 8, text: 'b' }], 6);
  ok('overlaps are trimmed', norm[0].end <= norm[1].start);
  ok('cues are clamped to the timeline', norm[1].end <= 6);
  eq('serialize dispatches on format', SUB.serializeSubtitles(cues, 'vtt').startsWith('WEBVTT'), true);
}

console.log('\n[xml] the tiny parser');
{
  const doc = X.parseXml(`<?xml version="1.0"?><!DOCTYPE xmeml><!-- hi --><root a="1" b="x>y"><child>text &amp; more</child><empty/><cdata><![CDATA[raw <b>]]></cdata></root>`);
  const root = X.child(doc, 'root');
  eq('attributes parsed', root.attrs.a, '1');
  eq('a > inside an attribute does not end the tag', root.attrs.b, 'x>y');
  eq('entities decoded', X.child(root, 'child').text, 'text & more');
  eq('self-closing tags parsed', X.child(root, 'empty').children.length, 0);
  eq('CDATA kept verbatim', X.child(root, 'cdata').text, 'raw <b>');
  const round = X.parseXml(X.xmlDocument(root));
  eq('round-trip keeps structure', X.child(round, 'root').children.length, 3);
  eq('round-trip keeps escaped text', X.child(X.child(round, 'root'), 'child').text, 'text & more');
  ok('findAll searches deeply', X.findAll(doc, 'child').length === 1);
  ok('the parser never fetches external entities', !X.decodeEntities('&xxe;').includes('file:'));
  eq('unknown entities are left alone', X.decodeEntities('&xxe;'), '&xxe;');
  eq('numeric entities decode', X.decodeEntities('&#65;&#x42;'), 'AB');
}

console.log('\n[interchange] timecode');
{
  eq('non-drop 1 hour at 25fps', IC.framesToTimecode(25 * 3600, 25), '01:00:00:00');
  eq('timecode round-trips', IC.timecodeToFrames('01:02:03:04', 25), 25 * 3723 + 4);
  eq('drop-frame 10 minutes at 29.97', IC.framesToTimecode(17982, 29.97, true), '00:10:00;00');
  eq('drop-frame round-trips at 10 min', IC.timecodeToFrames('00:10:00;00', 29.97), 17982);
  eq('drop-frame round-trips at 1 hour', IC.timecodeToFrames(IC.framesToTimecode(107892, 29.97, true), 29.97), 107892);
  eq('drop-frame minute boundary skips 00 and 01', IC.framesToTimecode(1800, 29.97, true), '00:01:00;02');
  near('rational seconds match the NTSC frame duration', IC.parseRational(IC.rational(1 / 29.97, 29.97), 29.97), 1001 / 30000, 1e-12);
  eq('NTSC frame duration is written as an exact fraction', IC.rational(1 / 29.97, 29.97), '1001/30000s');
  eq('zero is written as 0s', IC.rational(0, 30), '0s');
  near('rational parses plain seconds', IC.parseRational('2.5s', 30), 2.5);
}

console.log('\n[interchange] project round-trips');
{
  // Build the fixture through buildProjectFromTimeline instead of importing defaults.
  const parsed = {
    name: 'Round trip', fps: 25, width: 1920, height: 1080, duration: 12, markers: [2.5],
    source: 'test', warnings: [],
    tracks: [
      { kind: 'video', name: 'V1', clips: [
        { name: 'A', file: 'a.mp4', start: 0, in: 1, duration: 4, kind: 'video' },
        { name: 'B', file: 'b.mp4', start: 4, in: 0, duration: 3, kind: 'video', speed: 2 },
      ] },
      { kind: 'audio', name: 'A1', clips: [
        { name: 'Music', file: 'music.wav', start: 0, in: 0, duration: 7, kind: 'audio', volume: 0.5 },
      ] },
    ],
  };
  const assets = {
    a1: { id: 'a1', name: 'a.mp4', kind: 'video', mime: 'video/mp4', size: 1, duration: 10, width: 1920, height: 1080, fps: 25, hasAudio: true, thumb: null, proxyOf: null, createdAt: 0 },
    a2: { id: 'a2', name: 'b.mp4', kind: 'video', mime: 'video/mp4', size: 1, duration: 10, width: 1920, height: 1080, fps: 25, hasAudio: true, thumb: null, proxyOf: null, createdAt: 0 },
    a3: { id: 'a3', name: 'music.wav', kind: 'audio', mime: 'audio/wav', size: 1, duration: 20, width: 0, height: 0, fps: 0, hasAudio: true, thumb: null, proxyOf: null, createdAt: 0 },
  };
  const built = IC.buildProjectFromTimeline(parsed, assets);
  eq('a project is built', built.project.tracks.length, 2);
  eq('media is matched by name', built.project.tracks[0].clips[0].assetId, 'a1');
  eq('nothing is unmatched', built.unmatched.length, 0);
  eq('speed survives', built.project.tracks[0].clips[1].speed, 2);
  eq('volume survives', built.project.tracks[1].clips[0].volume, 0.5);
  eq('settings survive', built.project.settings.fps, 25);

  const xmeml = IC.toFCP7XML(built.project, assets);
  ok('xmeml has a DOCTYPE', xmeml.includes('<!DOCTYPE xmeml>'));
  const back = IC.fromFCP7XML(xmeml);
  eq('xmeml round-trip: name', back.name, 'Round trip');
  eq('xmeml round-trip: fps', back.fps, 25);
  eq('xmeml round-trip: width', back.width, 1920);
  eq('xmeml round-trip: track count', back.tracks.length, 2);
  const v1 = back.tracks.find((t) => t.kind === 'video');
  eq('xmeml round-trip: clip count', v1.clips.length, 2);
  near('xmeml round-trip: in point', v1.clips[0].in, 1, 1e-6);
  near('xmeml round-trip: start', v1.clips[1].start, 4, 1e-6);
  near('xmeml round-trip: duration', v1.clips[0].duration, 4, 1e-6);
  eq('xmeml round-trip: file name', v1.clips[0].file, 'a.mp4');
  near('xmeml round-trip: speed', v1.clips[1].speed, 2, 1e-6);
  near('xmeml round-trip: marker (frame-quantised)', back.markers[0], 2.5, 1 / 25);
  const a1 = back.tracks.find((t) => t.kind === 'audio');
  near('xmeml round-trip: volume', a1.clips[0].volume, 0.5, 1e-6);

  const edl = IC.toEDL(built.project, assets);
  ok('EDL has a title and FCM', edl.includes('TITLE: Round trip') && edl.includes('FCM: NON-DROP FRAME'));
  ok('EDL has numbered events', /^001\s/m.test(edl));
  ok('EDL names the source clip', edl.includes('* FROM CLIP NAME: a.mp4'));
  const edlBack = IC.fromEDL(edl, 25);
  eq('EDL round-trip: video clips', edlBack.tracks.find((t) => t.kind === 'video').clips.length, 2);
  near('EDL round-trip: start', edlBack.tracks[0].clips[1].start, 4, 1e-6);
  near('EDL round-trip: in', edlBack.tracks[0].clips[0].in, 1, 1e-6);
  ok('EDL warns about reel matching', edlBack.warnings.some((w) => /reel/i.test(w)));
  const dfEdl = IC.toEDL({ ...built.project, settings: { ...built.project.settings, fps: 29.97 } }, assets, { dropFrame: true });
  ok('drop-frame EDL declares DF', dfEdl.includes('DROP FRAME') && !dfEdl.includes('NON-DROP'));
  ok('drop-frame EDL uses semicolons', /;\d\d/.test(dfEdl));

  const fcpxml = IC.toFCPXML(built.project, assets);
  ok('FCPXML declares a version', fcpxml.includes('<fcpxml version="1.10">'));
  ok('FCPXML has resources', fcpxml.includes('<resources>'));
  const fBack = IC.fromFCPXML(fcpxml);
  eq('FCPXML round-trip: name', fBack.name, 'Round trip');
  near('FCPXML round-trip: fps', fBack.fps, 25, 0.01);
  eq('FCPXML round-trip: width', fBack.width, 1920);
  const fv = fBack.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'video');
  eq('FCPXML round-trip: video clips', fv.length, 2);
  near('FCPXML round-trip: first start', fv[0].start, 0, 1e-6);
  near('FCPXML round-trip: second start', fv[1].start, 4, 1e-6);
  near('FCPXML round-trip: in point', fv[0].in, 1, 1e-6);
  near('FCPXML round-trip: duration', fv[0].duration, 4, 1e-6);
  near('FCPXML round-trip: speed', fv[1].speed, 2, 1e-6);
  const fa = fBack.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'audio');
  eq('FCPXML round-trip: audio clip', fa.length, 1);
  near('FCPXML round-trip: volume', fa[0].volume, 0.5, 0.02);
}

console.log('\n[interchange] CapCut, VN and detection');
{
  const capcut = {
    name: 'My CapCut draft', fps: 30, duration: 8_000_000,
    canvas_config: { width: 1080, height: 1920 },
    materials: {
      videos: [{ id: 'v1', path: '/storage/DCIM/clip.mp4', material_name: 'clip.mp4', duration: 10_000_000 }],
      audios: [{ id: 'au1', path: '/storage/music.mp3', material_name: 'music.mp3' }],
      texts: [{ id: 't1', content: '{"text":"Hello CapCut"}' }],
    },
    tracks: [
      { type: 'video', segments: [
        { material_id: 'v1', target_timerange: { start: 0, duration: 4_000_000 }, source_timerange: { start: 1_000_000, duration: 4_000_000 }, speed: 1, volume: 1 },
        { material_id: 'v1', target_timerange: { start: 4_000_000, duration: 2_000_000 }, source_timerange: { start: 5_000_000, duration: 4_000_000 }, speed: 2 },
      ] },
      { type: 'audio', segments: [{ material_id: 'au1', target_timerange: { start: 0, duration: 6_000_000 }, volume: 0.6 }] },
      { type: 'text', segments: [{ material_id: 't1', target_timerange: { start: 1_000_000, duration: 2_000_000 } }] },
    ],
  };
  ok('a CapCut draft is recognised', IC.isCapCutDraft(capcut));
  const cc = IC.fromCapCut(capcut);
  eq('CapCut canvas size read', cc.width, 1080);
  eq('CapCut portrait height read', cc.height, 1920);
  eq('CapCut tracks read', cc.tracks.length, 3);
  near('microseconds become seconds', cc.tracks[0].clips[0].duration, 4);
  near('source in-point becomes seconds', cc.tracks[0].clips[0].in, 1);
  near('speed read', cc.tracks[0].clips[1].speed, 2);
  near('audio volume read', cc.tracks[1].clips[0].volume, 0.6);
  eq('rich-text JSON is unwrapped', cc.tracks[2].clips[0].text, 'Hello CapCut');
  eq('text clips are typed as text', cc.tracks[2].clips[0].kind, 'text');
  ok('CapCut limitations are reported', cc.warnings.some((w) => /effects/i.test(w)) && cc.warnings.some((w) => /paths/i.test(w)));
  ok('a non-CapCut object is refused', !IC.isCapCutDraft({ hello: 1 }));
  let threw = false; try { IC.fromCapCut({ hello: 1 }); } catch { threw = true; }
  ok('importing a non-draft throws a clear error', threw);

  const vn = { app: 'VN', name: 'VN project', fps: 25, resolution: { width: 1280, height: 720 },
    timeline: { tracks: [
      { type: 'video', clips: [{ path: 'a.mp4', start: 0, duration: 3000, trimStart: 1000 }, { path: 'b.mp4', start: 3000, duration: 2000 }] },
      { type: 'audio', clips: [{ path: 'm.mp3', start: 0, duration: 5000, volume: 0.8 }] },
    ] } };
  ok('a VN project is recognised', IC.isVNDraft(vn));
  const vnp = IC.fromVN(vn);
  eq('VN resolution read', vnp.width, 1280);
  eq('VN tracks read', vnp.tracks.length, 2);
  ok('millisecond times are detected and scaled', vnp.tracks[0].clips[1].start === 3, String(vnp.tracks[0].clips[1].start));
  near('VN in-point read', vnp.tracks[0].clips[0].in, 1);
  ok('the ms assumption is reported', vnp.warnings.some((w) => /millisecond/.test(w)));
  let vnThrew = false; try { IC.fromVN({ tracks: [] }); } catch { vnThrew = true; }
  ok('an empty VN timeline throws', vnThrew);

  eq('detect FCPXML', IC.detectInterchange('a.xml', '<fcpxml version="1.9"></fcpxml>'), 'fcpxml');
  eq('detect xmeml', IC.detectInterchange('a.xml', '<xmeml version="5"></xmeml>'), 'xmeml');
  eq('detect EDL', IC.detectInterchange('a.edl', 'TITLE: X\nFCM: NON-DROP FRAME'), 'edl');
  eq('detect CapCut', IC.detectInterchange('draft_content.json', JSON.stringify(capcut)), 'capcut');
  eq('detect VN', IC.detectInterchange('project.json', JSON.stringify(vn)), 'vn');
  eq('detect Lemonit', IC.detectInterchange('p.lemonit', JSON.stringify({ version: 1, settings: {}, tracks: [] })), 'lemonit');
  eq('unknown content is refused', IC.detectInterchange('a.txt', 'hello'), null);
  ok('parseInterchange dispatches', IC.parseInterchange('a.edl', 'TITLE: X\nFCM: NON-DROP FRAME\n\n001  AX       V     C        00:00:00:00 00:00:02:00 00:00:00:00 00:00:02:00\n* FROM CLIP NAME: a.mp4\n', 25).tracks.length === 1);
  let unknownThrew = false; try { IC.parseInterchange('a.bin', 'nonsense'); } catch (e) { unknownThrew = /Supported:/.test(String(e.message)); }
  ok('an unknown file lists what is supported', unknownThrew);
}

console.log('\n[interchange] relinking foreign file names');
{
  const assets = { x: { id: 'x', name: 'DJI_0123.MP4', kind: 'video' } };
  eq('exact name matches', IC.matchAssetName('DJI_0123.MP4', assets)?.id, 'x');
  eq('a full path matches by base name', IC.matchAssetName('/Users/me/Movies/DJI_0123.MP4', assets)?.id, 'x');
  eq('a Windows path matches too', IC.matchAssetName('C:\\clips\\DJI_0123.MP4', assets)?.id, 'x');
  eq('a URL-encoded path matches', IC.matchAssetName('file:///clips/DJI_0123%2EMP4', assets)?.id, 'x');
  eq('an EDL reel name matches by prefix', IC.matchAssetName('DJI0123', assets)?.id, 'x');
  eq('a different extension still matches by stem', IC.matchAssetName('DJI_0123.mov', assets)?.id, 'x');
  eq('an unrelated name does not match', IC.matchAssetName('other.mp4', assets), null);
  const built = IC.buildProjectFromTimeline({
    name: 'x', fps: 30, width: 100, height: 100, duration: 1, markers: [], source: 't', warnings: [],
    tracks: [{ kind: 'video', name: 'V1', clips: [{ name: 'missing', file: 'gone.mp4', start: 0, in: 0, duration: 1, kind: 'video' }] }],
  }, {});
  eq('unmatched media is reported', built.unmatched.length, 1);
  ok('the clip is kept as a placeholder', built.project.tracks[0].clips.length === 1 && built.project.tracks[0].clips[0].assetId === null);
  ok('the warning tells the user to relink', built.warnings.some((w) => /Relink/.test(w)));
}

// ---- synthetic binary fixtures -------------------------------------------
function jpegBytes(w, h) {
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, 0x03,
    1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...sof, 0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0, 0x3f, 0, 0xff, 0xd9]);
}
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function pngBytes(w, h) {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w); v.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = new Uint8Array(h * (1 + w * 4));
  const idat = new Uint8Array(deflateSync(Buffer.from(raw)));
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

console.log('\n[imageBytes] headers, provenance chunks, RLE');
{
  const j = jpegBytes(1600, 1200);
  eq('JPEG width read', IB.jpegInfo(j).width, 1600);
  eq('JPEG height read', IB.jpegInfo(j).height, 1200);
  eq('JPEG components read', IB.jpegInfo(j).components, 3);
  eq('a non-JPEG is refused', IB.jpegInfo(new Uint8Array([1, 2, 3, 4])), null);
  const p = pngBytes(64, 48);
  eq('PNG width read', IB.pngInfo(p).width, 64);
  eq('PNG colour type read', IB.pngInfo(p).colorType, 6);
  const labelled = IB.pngWithText(p, 'Lemonit', 'ai-generated: true');
  eq('the PNG grows by the chunk', labelled.length, p.length + 12 + 'Lemonit'.length + 1 + 'ai-generated: true'.length);
  eq('the text reads back', IB.pngTexts(labelled).Lemonit, 'ai-generated: true');
  eq('dimensions are unchanged', IB.pngInfo(labelled).width, 64);
  const view = new DataView(labelled.buffer, labelled.byteOffset);
  const len = view.getUint32(33);
  const crcAt = 33 + 8 + len;
  eq('the inserted chunk CRC is valid', view.getUint32(crcAt), IB.crc32(labelled.subarray(37, 41 + len)));
  eq('the IDAT still follows', String.fromCharCode(...labelled.subarray(crcAt + 8, crcAt + 12)), 'IDAT');
  const jc = IB.jpegWithComment(j, 'lemonit:ai');
  eq('the JPEG comment reads back', IB.jpegComments(jc)[0], 'lemonit:ai');
  eq('the JPEG still decodes', IB.jpegInfo(jc).width, 1600);
  eq('labelling a non-PNG is a no-op', IB.pngWithText(j, 'a', 'b').length, j.length);
  const packed = new Uint8Array([2, 10, 20, 30, 0xfd, 99, 128, 0, 7]);
  const unpacked = IB.unpackBits(packed, 8);
  eq('PackBits literal run', unpacked[0], 10);
  eq('PackBits repeat run', unpacked[3], 99);
  eq('PackBits repeat length', unpacked[6], 99);
  eq('PackBits no-op byte skipped', unpacked[7], 7);
}

console.log('\n[rawImage] embedded previews');
{
  const preview = jpegBytes(1600, 1200);
  const thumb = jpegBytes(160, 120);
  // A TIFF-shaped container: II*\0 + IFD0 with a JPEGInterchangeFormat pair.
  const header = 8;
  const ifdCount = 3;
  const ifdSize = 2 + ifdCount * 12 + 4;
  const thumbAt = header + ifdSize;
  const previewAt = thumbAt + thumb.length;
  const total = previewAt + preview.length;
  const tiff = new Uint8Array(total);
  const dv = new DataView(tiff.buffer);
  tiff[0] = 0x49; tiff[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, header, true);
  dv.setUint16(header, ifdCount, true);
  const entry = (i, tag, type, count, value) => { const p = header + 2 + i * 12; dv.setUint16(p, tag, true); dv.setUint16(p + 2, type, true); dv.setUint32(p + 4, count, true); dv.setUint32(p + 8, value, true); };
  entry(0, 0x0100, 3, 1, 1600);
  entry(1, 0x0201, 4, 1, previewAt);
  entry(2, 0x0202, 4, 1, preview.length);
  tiff.set(thumb, thumbAt);
  tiff.set(preview, previewAt);
  const got = RAW.extractRawPreview(tiff, 'dng');
  ok('a DNG preview is found', !!got);
  eq('the tagged preview is used', got.source, 'tiff-tag');
  eq('the full-size preview wins over the thumbnail', got.width, 1600);
  eq('the maker is named', got.maker, 'Adobe DNG');
  eq('the extracted bytes are a JPEG', IB.jpegInfo(got.jpeg).width, 1600);

  // A CR2-like blob with no usable tags: the scanner must still find the JPEG.
  const blob = new Uint8Array(64 + preview.length + thumb.length);
  blob.set([0x49, 0x49, 0x2a, 0], 0);
  blob.set(preview, 40);
  blob.set(thumb, 40 + preview.length);
  const scanned = RAW.extractRawPreview(blob, 'cr2');
  eq('the scanner finds the largest JPEG', scanned.width, 1600);
  eq('and reports it came from a scan', scanned.source, 'scan');
  eq('Canon is named', scanned.maker, 'Canon');
  eq('a file with no JPEG returns null', RAW.extractRawPreview(new Uint8Array(200), 'nef'), null);
  eq('tiny JPEGs are ignored as thumbnails', RAW.extractRawPreview(jpegBytes(16, 16), 'arw'), null);
  eq('unknown makers still get a label', RAW.rawMaker('xyz'), 'Camera RAW');
}

console.log('\n[rawImage] PSD composites');
{
  function psd({ w = 4, h = 3, channels = 3, depth = 8, mode = 3, compression = 0, planes }) {
    const header = 26;
    const body = planes.map((p) => Uint8Array.from(p));
    let rleTable = new Uint8Array(0);
    let payload;
    if (compression === 1) {
      // One RLE row per scanline: a single literal run of the row.
      const rows = [];
      const counts = [];
      for (const plane of body) {
        for (let y = 0; y < h; y++) {
          const row = plane.subarray(y * w * (depth / 8), (y + 1) * w * (depth / 8));
          const packed = new Uint8Array(row.length + 1);
          packed[0] = row.length - 1;
          packed.set(row, 1);
          rows.push(packed);
          counts.push(packed.length);
        }
      }
      rleTable = new Uint8Array(counts.length * 2);
      const tv = new DataView(rleTable.buffer);
      counts.forEach((c, i) => tv.setUint16(i * 2, c));
      const totalRows = rows.reduce((n, r) => n + r.length, 0);
      payload = new Uint8Array(totalRows);
      let o = 0; for (const r of rows) { payload.set(r, o); o += r.length; }
    } else {
      payload = new Uint8Array(body.reduce((n, b) => n + b.length, 0));
      let o = 0; for (const b of body) { payload.set(b, o); o += b.length; }
    }
    const out = new Uint8Array(header + 12 + 2 + rleTable.length + payload.length);
    const dv = new DataView(out.buffer);
    out.set([0x38, 0x42, 0x50, 0x53], 0);
    dv.setUint16(4, 1); dv.setUint16(12, channels); dv.setUint32(14, h); dv.setUint32(18, w);
    dv.setUint16(22, depth); dv.setUint16(24, mode);
    dv.setUint32(26, 0); dv.setUint32(30, 0); dv.setUint32(34, 0);
    dv.setUint16(38, compression);
    out.set(rleTable, 40);
    out.set(payload, 40 + rleTable.length);
    return out;
  }
  const w = 4, h = 3, n = w * h;
  const r = Array.from({ length: n }, (_, i) => i * 20);
  const g = Array.from({ length: n }, () => 128);
  const b = Array.from({ length: n }, () => 255);
  const raw = psd({ planes: [r, g, b] });
  ok('the signature is detected', RAW.isPsd(raw));
  const img = RAW.readPsdComposite(raw);
  eq('width', img.width, 4);
  eq('height', img.height, 3);
  eq('channels', img.channels, 3);
  eq('first pixel red', img.rgba[0], 0);
  eq('second pixel red', img.rgba[4], 20);
  eq('green channel', img.rgba[1], 128);
  eq('blue channel', img.rgba[2], 255);
  eq('opaque without an alpha channel', img.rgba[3], 255);
  const rle = RAW.readPsdComposite(psd({ planes: [r, g, b], compression: 1 }));
  ok('RLE and raw composites agree', rle.rgba.every((v, i) => v === img.rgba[i]));
  const alpha = RAW.readPsdComposite(psd({ channels: 4, planes: [r, g, b, Array.from({ length: n }, () => 128)] }));
  eq('an alpha channel is honoured', alpha.rgba[3], 128);
  const gray = RAW.readPsdComposite(psd({ channels: 1, mode: 1, planes: [r] }));
  ok('grayscale becomes RGB', gray.rgba[0] === gray.rgba[1] && gray.rgba[1] === gray.rgba[2]);
  const cmyk = RAW.readPsdComposite(psd({ channels: 4, mode: 4, planes: [
    Array.from({ length: n }, () => 255), Array.from({ length: n }, () => 255),
    Array.from({ length: n }, () => 255), Array.from({ length: n }, () => 0)] }));
  eq('CMYK with full ink is black', cmyk.rgba[0], 0);
  const sixteen = RAW.readPsdComposite(psd({ depth: 16, planes: [
    Array.from({ length: n * 2 }, (_, i) => (i % 2 === 0 ? 200 : 0)),
    Array.from({ length: n * 2 }, () => 0), Array.from({ length: n * 2 }, () => 0)] }));
  eq('16-bit takes the high byte', sixteen.rgba[0], 200);
  const cases = [
    ['a non-PSD', new Uint8Array(40), /8BPS/],
    ['a PSB', (() => { const p = psd({ planes: [r, g, b] }); new DataView(p.buffer).setUint16(4, 2); return p; })(), /PSB/],
    ['a zip composite', (() => { const p = psd({ planes: [r, g, b] }); new DataView(p.buffer).setUint16(38, 2); return p; })(), /ZIP/],
    ['a truncated file', psd({ planes: [r, g, b] }).subarray(0, 45), /Truncated|no composite/],
  ];
  for (const [label, bytes, re] of cases) {
    let msg = '';
    try { RAW.readPsdComposite(bytes); } catch (e) { msg = String(e.message); }
    ok(`${label} fails with a helpful message`, re.test(msg), msg);
  }
}

console.log('\n[lottie] evaluation');
{
  const doc = {
    v: '5.7.4', fr: 30, ip: 0, op: 60, w: 200, h: 100, nm: 'Test',
    layers: [
      { ty: 4, ind: 1, ip: 0, op: 60, ks: {
        o: { a: 1, k: [{ t: 0, s: [0] }, { t: 30, s: [100] }] },
        p: { a: 1, k: [{ t: 0, s: [0, 0, 0] }, { t: 60, s: [100, 50, 0] }] },
        a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] }, r: { a: 0, k: 0 },
      }, shapes: [
        { ty: 'gr', it: [
          { ty: 'rc', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [40, 20] }, r: { a: 0, k: 0 } },
          { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
          { ty: 'tr', p: { a: 0, k: [10, 5] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
        ] },
      ] },
    ],
  };
  ok('a Lottie document is recognised', LOT.isLottie(doc));
  ok('a plain JSON object is not', !LOT.isLottie({ a: 1 }));
  const meta = LOT.lottieMeta(doc);
  eq('metadata width', meta.width, 200);
  near('metadata duration', meta.duration, 2);
  eq('metadata fps', meta.fps, 30);
  const f0 = LOT.evaluateLottie(doc, 0);
  eq('a fully transparent layer paints nothing', f0.ops.length, 0);
  const fMid = LOT.evaluateLottie(doc, 0.5);
  eq('one paint op once it fades in', fMid.ops.length, 1);
  eq('it is a fill', fMid.ops[0].kind, 'fill');
  eq('colour converted', fMid.ops[0].color, 'rgb(255, 0, 0)');
  const f1 = LOT.evaluateLottie(doc, 1);
  ok('opacity animates', fMid.ops[0].opacity > 0.2 && fMid.ops[0].opacity < 0.8, String(fMid.ops[0].opacity));
  near('opacity reaches full at the last key', f1.ops[0].opacity, 1, 1e-6);
  near('position animates', f1.ops[0].matrix[4], 100 * (30 / 60) + 10, 3);
  const rect = fMid.ops[0].paths[0];
  eq('a rectangle has 4 edges', rect.segments.length, 4);
  ok('it is closed', rect.closed);
  eq('the rect is centred on its position', rect.start[0], -20);
  near('loop wraps at the end', LOT.evaluateLottie(doc, 2.5).ops[0].matrix[4], LOT.evaluateLottie(doc, 0.5).ops[0].matrix[4], 1e-6);
  near('no-loop clamps at the end', LOT.evaluateLottie(doc, 5, false).ops[0].matrix[4], 110, 1e-6);

  const held = { a: 1, k: [{ t: 0, s: [0], h: 1 }, { t: 30, s: [100] }] };
  eq('hold keyframes do not interpolate', LOT.propAt(held, 15, [0])[0], 0);
  eq('and jump at the next key', LOT.propAt(held, 30, [0])[0], 100);
  eq('static props read through', LOT.propAt({ a: 0, k: [7, 8] }, 0, [0])[1], 8);
  eq('a scalar static prop becomes an array', LOT.propAt({ a: 0, k: 42 }, 0, [0])[0], 42);
  eq('missing props fall back', LOT.propAt(undefined, 0, [5])[0], 5);
  near('bezier easing is monotonic at the ends', LOT.cubicBezierEase(0.33, 0, 0.67, 1, 0), 0);
  near('bezier easing reaches 1', LOT.cubicBezierEase(0.33, 0, 0.67, 1, 1), 1);
  ok('ease-in-out is slower than linear at the start', LOT.cubicBezierEase(0.42, 0, 0.58, 1, 0.25) < 0.25);

  const shapes = { fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [{ ty: 4, ip: 0, op: 30, ks: {}, shapes: [
    { ty: 'el', p: { a: 0, k: [50, 50] }, s: { a: 0, k: [20, 10] } },
    { ty: 'sr', sy: 1, p: { a: 0, k: [10, 10] }, pt: { a: 0, k: [5] }, or: { a: 0, k: [8] }, ir: { a: 0, k: [4] }, r: { a: 0, k: [0] }, os: { a: 0, k: [0] }, is: { a: 0, k: [0] } },
    { ty: 'st', c: { a: 0, k: [0, 0, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 3 }, lc: 2, lj: 2 },
  ] }] };
  const sf = LOT.evaluateLottie(shapes, 0);
  eq('ellipse and star both paint', sf.ops[0].paths.length, 2);
  eq('stroke width read', sf.ops[0].width, 3);
  eq('round cap read', sf.ops[0].cap, 'round');
  eq('an ellipse is 4 curves', sf.ops[0].paths[0].segments.filter((s) => s.curve).length, 4);
  eq('a 5-point star has 10 edges', sf.ops[0].paths[1].segments.length, 10);

  const unsupported = { fr: 30, ip: 0, op: 30, w: 10, h: 10, layers: [
    { ty: 0, refId: 'c1', ip: 0, op: 30, ks: {} },
    { ty: 2, refId: 'img', ip: 0, op: 30, ks: {} },
    { ty: 4, ip: 0, op: 30, ks: {}, shapes: [{ ty: 'tm' }, { ty: 'gf' }, { ty: 'fl', c: { a: 0, k: [1, 1, 1] }, o: { a: 0, k: 100 } }] },
  ] };
  const uf = LOT.evaluateLottie(unsupported, 0);
  ok('precomps are reported as skipped', uf.skipped.includes('precomp layers'));
  ok('image layers are reported', uf.skipped.includes('image layers'));
  ok('trim paths are reported', uf.skipped.includes('trim paths'));
  ok('gradients are reported', uf.skipped.includes('gradient fills/strokes'));

  const solid = { fr: 30, ip: 0, op: 30, w: 50, h: 50, layers: [{ ty: 1, sc: '#00ff00', sw: 50, sh: 50, ip: 0, op: 30, ks: { o: { a: 0, k: 50 } } }] };
  const so = LOT.evaluateLottie(solid, 0).ops[0];
  eq('a solid layer paints its colour', so.color, 'rgb(0, 255, 0)');
  near('layer opacity applies', so.opacity, 0.5, 1e-6);
  const invisible = { ...solid, layers: [{ ...solid.layers[0], ip: 10, op: 20 }] };
  eq('a layer outside its in/out range does not paint', LOT.evaluateLottie(invisible, 0).ops.length, 0);
  const parented = { fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [
    { ty: 3, ind: 1, ip: 0, op: 30, ks: { p: { a: 0, k: [20, 0, 0] } } },
    { ty: 1, ind: 2, parent: 1, sc: '#ffffff', sw: 10, sh: 10, ip: 0, op: 30, ks: { p: { a: 0, k: [5, 0, 0] } } },
  ] };
  near('a parented layer inherits the parent transform', LOT.evaluateLottie(parented, 0).ops[0].matrix[4], 25, 1e-6);
  const m = LOT.multiply([2, 0, 0, 2, 10, 20], [1, 0, 0, 1, 3, 4]);
  ok('matrix multiply composes scale then translate', m[0] === 2 && m[4] === 16 && m[5] === 28, JSON.stringify(m));
  const pt = LOT.applyMatrix(m, 1, 1);
  ok('applyMatrix transforms a point', pt[0] === 18 && pt[1] === 30, JSON.stringify(pt));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
