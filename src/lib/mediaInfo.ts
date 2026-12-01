/**
 * Read the technical facts about a media file out of FFmpeg's `-i` banner.
 *
 * The wasm core is built with `--disable-programs`, so there is no ffprobe; the
 * demuxer banner is the probe. Everything here is a pure string parser, which
 * means the tricky cases (rotation side data, 10-bit HDR tags, variable frame
 * rate) are unit-tested instead of guessed at runtime.
 */

export interface MediaStreamInfo {
  index: number;
  type: 'video' | 'audio' | 'other';
  codec: string;
  profile?: string;
  pixelFormat?: string;
  width?: number;
  height?: number;
  /** Average frame rate FFmpeg reports ("… fps"). */
  fps?: number;
  /** Real base frame rate FFmpeg reports ("… tbr"). */
  tbr?: number;
  bitrateKbps?: number;
  sampleRate?: number;
  channels?: string;
  colorRange?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  colorMatrix?: string;
  bitDepth?: number;
  rotation?: number;
  sar?: string;
  dar?: string;
}

export interface MediaInfo {
  container: string;
  duration: number;
  bitrateKbps?: number;
  streams: MediaStreamInfo[];
  video?: MediaStreamInfo;
  audio?: MediaStreamInfo;
  /** Rotation from `rotate` metadata or a displaymatrix side-data line. */
  rotation: number;
  /** FFmpeg's own warning that the file is variable frame rate. */
  vfrHint: boolean;
  raw: string;
}

export type ColorKind = 'sdr709' | 'sdr601' | 'bt2020' | 'hdr10' | 'hlg' | 'log' | 'unknown';

const TIME = /Duration:\s*(\d+):(\d\d):(\d\d(?:\.\d+)?)/;

function num(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** 8/10/12-bit planar formats: yuv420p10le, yuv422p12le, p010le, gbrpf32le … */
export function bitDepthOf(pixelFormat?: string): number | undefined {
  if (!pixelFormat) return undefined;
  if (/f32/.test(pixelFormat)) return 32;
  const m = pixelFormat.match(/p(\d{2})(le|be)/);
  if (m) return Number(m[1]);
  if (/^p0(10|16)/.test(pixelFormat)) return Number(pixelFormat.slice(2, 4));
  if (/^(yuv|rgb|bgr|gbr|gray|yuva)/.test(pixelFormat)) return 8;
  return undefined;
}

/**
 * FFmpeg prints colour tags either as a bare matrix (`bt709`) or as the full
 * triple `bt2020nc/bt2020/smpte2084` = matrix/primaries/transfer.
 */
function parseColorTriple(tag: string | undefined): Partial<MediaStreamInfo> {
  if (!tag) return {};
  const parts = tag.split('/').map((x) => x.trim()).filter(Boolean);
  const out: Partial<MediaStreamInfo> = {};
  if (parts.length >= 3) {
    out.colorMatrix = parts[0];
    out.colorPrimaries = parts[1];
    out.colorTransfer = parts[2];
  } else if (parts.length === 1) {
    out.colorMatrix = parts[0];
  }
  return out;
}

export function parseMediaInfo(text: string): MediaInfo {
  const lines = text.split(/\r?\n/);
  const info: MediaInfo = { container: '', duration: 0, streams: [], rotation: 0, vfrHint: false, raw: text };

  const input = text.match(/Input #\d+, (.*?), from /);
  if (input) info.container = input[1].trim();

  const dur = text.match(TIME);
  if (dur) info.duration = Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]);
  const br = text.match(/Duration:[^\n]*bitrate:\s*(\d+)\s*kb\/s/);
  if (br) info.bitrateKbps = Number(br[1]);

  let current: MediaStreamInfo | null = null;
  let inSideData = false;
  for (const line of lines) {
    const sm = line.match(/Stream #\d+:(\d+)(?:\[[^\]]*\])?(?:\([^)]*\))?:\s*(Video|Audio|Subtitle|Data|Attachment):\s*(.*)$/);
    if (sm) {
      const rest = sm[3];
      const codec = rest.split(/[ (,]/)[0];
      const s: MediaStreamInfo = {
        index: Number(sm[1]),
        type: sm[2] === 'Video' ? 'video' : sm[2] === 'Audio' ? 'audio' : 'other',
        codec,
      };
      const prof = rest.match(/^[a-z0-9_]+\s*\(([^)]*)\)/i);
      if (prof && !/^0x/.test(prof[1])) s.profile = prof[1];
      if (s.type === 'video') {
        const px = rest.match(/,\s*([a-z0-9]+)(\([^)]*\))?\s*,\s*(\d{2,5})x(\d{2,5})/);
        if (px) {
          s.pixelFormat = px[1];
          Object.assign(s, parseColorTriple(px[2]?.replace(/^\(|\)$/g, '')));
          s.width = Number(px[3]);
          s.height = Number(px[4]);
          s.bitDepth = bitDepthOf(px[1]);
        }
        const range = rest.match(/\((tv|pc|limited|full)(?:[,)]|$)/);
        if (range) s.colorRange = range[1];
        const fps = rest.match(/([\d.]+)\s*fps/);
        if (fps) s.fps = num(fps[1]);
        const tbr = rest.match(/([\d.]+)\s*tbr/);
        if (tbr) s.tbr = num(tbr[1]);
        const vbr = rest.match(/([\d.]+)\s*kb\/s/);
        if (vbr) s.bitrateKbps = num(vbr[1]);
        const sar = rest.match(/SAR\s+(\d+:\d+)/);
        if (sar) s.sar = sar[1];
        const dar = rest.match(/DAR\s+(\d+:\d+)/);
        if (dar) s.dar = dar[1];
      } else if (s.type === 'audio') {
        const sr = rest.match(/(\d{4,6})\s*Hz/);
        if (sr) s.sampleRate = Number(sr[1]);
        const ch = rest.match(/Hz,\s*([a-z0-9.()]+)(?:,|\s)/);
        if (ch) s.channels = ch[1];
        const abr = rest.match(/([\d.]+)\s*kb\/s/);
        if (abr) s.bitrateKbps = num(abr[1]);
      }
      info.streams.push(s);
      current = s;
      inSideData = false;
      continue;
    }
    if (/Side data:/i.test(line)) { inSideData = true; continue; }
    if (/Metadata:/i.test(line)) { inSideData = false; continue; }
    const rot = line.match(/displaymatrix:\s*rotation of\s*(-?[\d.]+)\s*degrees/);
    if (rot && inSideData) {
      // A displaymatrix stores the transform to APPLY, which is the negative of
      // the `rotate` tag. Normalise both to "the file must be rotated by N".
      const deg = -Number(rot[1]);
      if (current && current.type === 'video') current.rotation = normAngle(deg);
      info.rotation = normAngle(deg);
      continue;
    }
    const rotMeta = line.match(/^\s*rotate\s*:\s*(-?[\d.]+)/);
    if (rotMeta) {
      const deg = normAngle(Number(rotMeta[1]));
      if (current && current.type === 'video') current.rotation = deg;
      info.rotation = deg;
    }
  }

  info.video = info.streams.find((s) => s.type === 'video');
  info.audio = info.streams.find((s) => s.type === 'audio');
  info.vfrHint = /VFR|variable frame rate|Consider specifying|estimating duration from bitrate/i.test(text)
    || /dts (?:out of order|non-monotonic)/i.test(text);
  return info;
}

export function normAngle(deg: number): number {
  let d = Math.round(deg) % 360;
  if (d < 0) d += 360;
  return d;
}

/**
 * Average fps and base fps disagreeing is the reliable in-banner signal for
 * variable frame rate: a CFR file reports the same number twice.
 */
export function isVariableFrameRate(info: MediaInfo, tolerance = 0.02): boolean {
  const v = info.video;
  if (!v || !v.fps || !v.tbr) return info.vfrHint;
  if (info.vfrHint) return true;
  const rel = Math.abs(v.fps - v.tbr) / Math.max(v.fps, v.tbr);
  return rel > tolerance;
}

/** Pick the constant frame rate to conform to: the base rate, capped sanely. */
export function targetFrameRate(info: MediaInfo, fallback = 30): number {
  const v = info.video;
  const candidates = [v?.tbr, v?.fps].filter((x): x is number => !!x && x > 1 && x <= 240);
  if (!candidates.length) return fallback;
  // Prefer a standard rate when the measured one is within 1% of it.
  const measured = candidates[0];
  const standard = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60, 120];
  // Snap to the CLOSEST standard rate, not the first one inside a tolerance:
  // 30 is within 1% of 29.97, and snapping a 30 fps file to 29.97 duplicates a
  // frame every 33 seconds.
  let best = measured, bestRel = Infinity;
  for (const s of standard) {
    const rel = Math.abs(measured - s) / s;
    if (rel < bestRel) { bestRel = rel; best = s; }
  }
  return bestRel < 0.01 ? best : Math.round(measured * 1000) / 1000;
}

export function colorKindOf(info: MediaInfo): ColorKind {
  const v = info.video;
  if (!v) return 'unknown';
  const tr = (v.colorTransfer ?? '').toLowerCase();
  const pr = (v.colorPrimaries ?? '').toLowerCase();
  const mx = (v.colorMatrix ?? '').toLowerCase();
  if (tr === 'smpte2084' || tr === 'smpte428') return 'hdr10';
  if (tr === 'arib-std-b67' || tr === 'bt2020-10' || tr === 'bt2020-12') {
    // bt2020-10/-12 are the HLG transfer curves in FFmpeg's naming.
    return tr === 'arib-std-b67' ? 'hlg' : 'hlg';
  }
  if (pr === 'bt2020' || mx.startsWith('bt2020')) return 'bt2020';
  if (tr === 'bt709' || mx === 'bt709' || pr === 'bt709') return 'sdr709';
  if (mx === 'smpte170m' || mx === 'bt470bg' || tr === 'smpte170m') return 'sdr601';
  if (!tr && !pr && !mx) return 'unknown';
  return 'sdr709';
}

/** Log footage carries no reliable tag, so this is an explicit user choice. */
export type LogFlavour = 'none' | 'slog2' | 'slog3' | 'clog' | 'clog2' | 'clog3' | 'vlog' | 'logc' | 'bmdfilm' | 'nlog';

export const LOG_FLAVOURS: { id: LogFlavour; label: string; camera: string }[] = [
  { id: 'none', label: 'None (already normal)', camera: '' },
  { id: 'slog3', label: 'S-Log3 / S-Gamut3.Cine', camera: 'Sony' },
  { id: 'slog2', label: 'S-Log2', camera: 'Sony' },
  { id: 'clog', label: 'C-Log', camera: 'Canon' },
  { id: 'clog2', label: 'C-Log2', camera: 'Canon' },
  { id: 'clog3', label: 'C-Log3', camera: 'Canon' },
  { id: 'vlog', label: 'V-Log', camera: 'Panasonic' },
  { id: 'logc', label: 'LogC (EI 800)', camera: 'ARRI' },
  { id: 'bmdfilm', label: 'Blackmagic Film Gen 5', camera: 'Blackmagic' },
  { id: 'nlog', label: 'N-Log', camera: 'Nikon' },
];

export interface MediaSummary {
  container: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  vfr: boolean;
  rotation: number;
  color: ColorKind;
  bitDepth: number;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string;
}

export function summarize(info: MediaInfo): MediaSummary {
  return {
    container: info.container,
    duration: info.duration,
    width: info.video?.width ?? 0,
    height: info.video?.height ?? 0,
    fps: targetFrameRate(info),
    vfr: isVariableFrameRate(info),
    rotation: info.rotation,
    color: colorKindOf(info),
    bitDepth: info.video?.bitDepth ?? 8,
    hasAudio: !!info.audio,
    videoCodec: info.video?.codec ?? '',
    audioCodec: info.audio?.codec ?? '',
  };
}
