/**
 * One registry of every file format Lemonit can read or write.
 *
 * The import accept list, the "unsupported file" message, the docs table and
 * the export menu all read from here, so a format is never half-supported
 * (accepted by the picker but rejected by the importer).
 *
 * `path` says HOW a file is decoded, which is also what we tell the user when
 * something cannot be read:
 *   native      - the browser decodes it (video/audio element, WebCodecs)
 *   ffmpeg      - routed through the self-hosted FFmpeg.wasm core
 *   image       - createImageBitmap / <img> (includes SVG)
 *   raw-preview - the camera's embedded JPEG preview inside a RAW container
 *   psd         - the flattened composite stored in a Photoshop document
 *   lottie      - our own vector animation evaluator
 *   lut         - .cube text
 *   subtitle    - SRT / VTT / ASS text
 *   font        - registered with the FontFace API
 *   project     - a project or interchange file
 */
import type { AssetKind } from '../types';

export type DecodePath =
  | 'native' | 'ffmpeg' | 'image' | 'raw-preview' | 'psd' | 'lottie'
  | 'lut' | 'subtitle' | 'font' | 'project';

export type FormatGroup = AssetKind | 'subtitle' | 'font' | 'project';

export interface FormatSpec {
  ext: string;
  group: FormatGroup;
  mime: string;
  label: string;
  path: DecodePath;
  /** Honest limitation shown in the import report and the docs. */
  note?: string;
  /** Needs the FFmpeg core even to read metadata. */
  needsFFmpeg?: boolean;
}

const V = (ext: string, mime: string, label: string, path: DecodePath = 'native', note?: string): FormatSpec =>
  ({ ext, group: 'video', mime, label, path, note, needsFFmpeg: path === 'ffmpeg' });
const A = (ext: string, mime: string, label: string, path: DecodePath = 'native', note?: string): FormatSpec =>
  ({ ext, group: 'audio', mime, label, path, note, needsFFmpeg: path === 'ffmpeg' });
const I = (ext: string, mime: string, label: string, path: DecodePath = 'image', note?: string): FormatSpec =>
  ({ ext, group: 'image', mime, label, path, note, needsFFmpeg: path === 'ffmpeg' });

export const FORMATS: FormatSpec[] = [
  // ---- video containers ----
  V('mp4', 'video/mp4', 'MPEG-4 video'),
  V('m4v', 'video/x-m4v', 'MPEG-4 video'),
  V('mov', 'video/quicktime', 'QuickTime video'),
  V('webm', 'video/webm', 'WebM video'),
  V('mkv', 'video/x-matroska', 'Matroska video', 'ffmpeg',
    'Matroska is remuxed to MP4 first; browsers do not play MKV directly.'),
  V('avi', 'video/x-msvideo', 'AVI video', 'ffmpeg',
    'AVI is transcoded to MP4 first; browsers do not play AVI directly.'),
  V('mts', 'video/mp2t', 'AVCHD video', 'ffmpeg', 'AVCHD is remuxed to MP4 first.'),
  V('m2ts', 'video/mp2t', 'AVCHD video', 'ffmpeg', 'AVCHD is remuxed to MP4 first.'),
  V('ts', 'video/mp2t', 'MPEG transport stream', 'ffmpeg', 'Remuxed to MP4 first.'),
  V('3gp', 'video/3gpp', '3GPP video'),
  V('ogv', 'video/ogg', 'Ogg video'),
  V('flv', 'video/x-flv', 'Flash video', 'ffmpeg', 'Flash video is transcoded to MP4 first.'),
  V('wmv', 'video/x-ms-wmv', 'Windows Media video', 'ffmpeg', 'Transcoded to MP4 first.'),
  V('mpg', 'video/mpeg', 'MPEG program stream', 'ffmpeg', 'Transcoded to MP4 first.'),
  V('mpeg', 'video/mpeg', 'MPEG program stream', 'ffmpeg', 'Transcoded to MP4 first.'),
  V('vob', 'video/mpeg', 'DVD video object', 'ffmpeg', 'Transcoded to MP4 first.'),
  // HEVC and ProRes decode in the browser on Apple platforms and in Chromium
  // with hardware support; the FFmpeg core is the universal fallback.
  V('hevc', 'video/hevc', 'HEVC / H.265 elementary stream', 'ffmpeg',
    'H.265 plays natively on Safari and on Chromium with hardware decode; otherwise it is transcoded.'),
  V('h265', 'video/hevc', 'HEVC / H.265 elementary stream', 'ffmpeg'),
  V('prores', 'video/prores', 'Apple ProRes', 'ffmpeg',
    'ProRes is transcoded to an editing proxy; the browser cannot decode it.'),

  // ---- audio ----
  A('mp3', 'audio/mpeg', 'MP3 audio'),
  A('wav', 'audio/wav', 'WAV audio'),
  A('wave', 'audio/wav', 'WAV audio'),
  A('aac', 'audio/aac', 'AAC audio'),
  A('m4a', 'audio/mp4', 'MPEG-4 audio'),
  A('flac', 'audio/flac', 'FLAC audio'),
  A('ogg', 'audio/ogg', 'Ogg audio'),
  A('oga', 'audio/ogg', 'Ogg audio'),
  A('opus', 'audio/opus', 'Opus audio'),
  A('weba', 'audio/webm', 'WebM audio'),
  A('aiff', 'audio/aiff', 'AIFF audio', 'ffmpeg', 'AIFF is decoded through FFmpeg.'),
  A('aif', 'audio/aiff', 'AIFF audio', 'ffmpeg', 'AIFF is decoded through FFmpeg.'),
  A('wma', 'audio/x-ms-wma', 'Windows Media audio', 'ffmpeg', 'Decoded through FFmpeg.'),
  A('amr', 'audio/amr', 'AMR audio', 'ffmpeg', 'Decoded through FFmpeg.'),
  A('caf', 'audio/x-caf', 'Core Audio format', 'ffmpeg', 'Decoded through FFmpeg.'),

  // ---- images ----
  I('jpg', 'image/jpeg', 'JPEG image'),
  I('jpeg', 'image/jpeg', 'JPEG image'),
  I('png', 'image/png', 'PNG image'),
  I('webp', 'image/webp', 'WebP image'),
  I('avif', 'image/avif', 'AVIF image'),
  I('gif', 'image/gif', 'GIF image', 'image',
    'Animated GIFs are imported as video so every frame is kept.'),
  I('bmp', 'image/bmp', 'Bitmap image'),
  I('svg', 'image/svg+xml', 'SVG vector', 'image',
    'SVG is rasterized at project resolution; scripts inside the file never run.'),
  I('heic', 'image/heic', 'HEIC photo', 'ffmpeg',
    'HEIC is converted to PNG by FFmpeg; the browser cannot read it directly.'),
  I('heif', 'image/heif', 'HEIF photo', 'ffmpeg',
    'HEIF is converted to PNG by FFmpeg.'),
  I('tif', 'image/tiff', 'TIFF image', 'ffmpeg', 'TIFF is converted to PNG by FFmpeg.'),
  I('tiff', 'image/tiff', 'TIFF image', 'ffmpeg', 'TIFF is converted to PNG by FFmpeg.'),
  I('psd', 'image/vnd.adobe.photoshop', 'Photoshop document', 'psd',
    'PSD imports the flattened composite. Layer editing is not supported.'),
  I('cr2', 'image/x-canon-cr2', 'Canon RAW', 'raw-preview',
    'RAW imports the camera\'s embedded full-size JPEG preview, not a demosaic.'),
  I('cr3', 'image/x-canon-cr3', 'Canon RAW', 'raw-preview',
    'RAW imports the embedded preview, not a demosaic.'),
  I('nef', 'image/x-nikon-nef', 'Nikon RAW', 'raw-preview',
    'RAW imports the embedded preview, not a demosaic.'),
  I('arw', 'image/x-sony-arw', 'Sony RAW', 'raw-preview',
    'RAW imports the embedded preview, not a demosaic.'),
  I('dng', 'image/x-adobe-dng', 'Adobe DNG', 'raw-preview',
    'DNG imports the embedded preview, not a demosaic.'),
  I('orf', 'image/x-olympus-orf', 'Olympus RAW', 'raw-preview', 'RAW imports the embedded preview.'),
  I('raf', 'image/x-fuji-raf', 'Fujifilm RAW', 'raw-preview', 'RAW imports the embedded preview.'),
  I('rw2', 'image/x-panasonic-rw2', 'Panasonic RAW', 'raw-preview', 'RAW imports the embedded preview.'),

  // ---- animation, colour, text, fonts, projects ----
  { ext: 'json', group: 'image', mime: 'application/json', label: 'Lottie animation', path: 'lottie',
    note: 'Lottie shape layers, transforms and opacity keyframes are rendered. Expressions, masks and effects are ignored.' },
  { ext: 'lottie', group: 'image', mime: 'application/json', label: 'Lottie animation', path: 'lottie',
    note: 'Shape layers, transforms and opacity keyframes are rendered. Expressions, masks and effects are ignored.' },
  { ext: 'cube', group: 'lut', mime: 'text/plain', label: '3D LUT', path: 'lut' },
  { ext: 'srt', group: 'subtitle', mime: 'application/x-subrip', label: 'SubRip subtitles', path: 'subtitle' },
  { ext: 'vtt', group: 'subtitle', mime: 'text/vtt', label: 'WebVTT subtitles', path: 'subtitle' },
  { ext: 'ass', group: 'subtitle', mime: 'text/x-ssa', label: 'Advanced SubStation subtitles', path: 'subtitle' },
  { ext: 'ssa', group: 'subtitle', mime: 'text/x-ssa', label: 'SubStation Alpha subtitles', path: 'subtitle' },
  { ext: 'ttf', group: 'font', mime: 'font/ttf', label: 'TrueType font', path: 'font' },
  { ext: 'otf', group: 'font', mime: 'font/otf', label: 'OpenType font', path: 'font' },
  { ext: 'woff', group: 'font', mime: 'font/woff', label: 'Web font', path: 'font' },
  { ext: 'woff2', group: 'font', mime: 'font/woff2', label: 'Web font', path: 'font' },
  { ext: 'lemonit', group: 'project', mime: 'application/json', label: 'Lemonit project', path: 'project' },
  { ext: 'xml', group: 'project', mime: 'application/xml', label: 'FCP 7 XML / FCPXML timeline', path: 'project' },
  { ext: 'fcpxml', group: 'project', mime: 'application/xml', label: 'Final Cut Pro XML', path: 'project' },
  { ext: 'edl', group: 'project', mime: 'text/plain', label: 'CMX 3600 edit decision list', path: 'project' },
];

const BY_EXT = new Map(FORMATS.map((f) => [f.ext, f]));

export function extOf(name: string): string {
  const clean = name.split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  return dot < 0 ? '' : clean.slice(dot + 1).toLowerCase();
}

export function formatFor(name: string): FormatSpec | undefined {
  return BY_EXT.get(extOf(name));
}

/**
 * Classify a picked file. The extension wins over the MIME type: phones report
 * `application/octet-stream` for MKV, CR2 and most camera files, and a `.mov`
 * recorded as `video/quicktime` still needs the QuickTime entry.
 */
export function classifyFile(name: string, mime = ''): FormatSpec | null {
  const byExt = formatFor(name);
  if (byExt) return byExt;
  if (mime.startsWith('video/')) return { ext: extOf(name), group: 'video', mime, label: 'Video', path: 'ffmpeg' };
  if (mime.startsWith('audio/')) return { ext: extOf(name), group: 'audio', mime, label: 'Audio', path: 'ffmpeg' };
  if (mime.startsWith('image/')) return { ext: extOf(name), group: 'image', mime, label: 'Image', path: 'image' };
  return null;
}

/** `accept` for the media picker: every extension plus the broad MIME families. */
export const IMPORT_ACCEPT = [
  ...FORMATS.filter((f) => !['project', 'font', 'subtitle'].includes(f.group)).map((f) => `.${f.ext}`),
  'video/*', 'audio/*', 'image/*',
].join(',');

export const SUBTITLE_ACCEPT = FORMATS.filter((f) => f.group === 'subtitle').map((f) => `.${f.ext}`).join(',');
export const FONT_ACCEPT = FORMATS.filter((f) => f.group === 'font').map((f) => `.${f.ext}`).join(',');
export const PROJECT_ACCEPT = FORMATS.filter((f) => f.group === 'project').map((f) => `.${f.ext}`).join(',');
/** Narrower pickers so each panel only offers files it can actually use. */
export const AUDIO_ACCEPT = [...FORMATS.filter((f) => f.group === 'audio').map((f) => `.${f.ext}`), 'audio/*'].join(',');
export const IMAGE_ACCEPT = [...FORMATS.filter((f) => f.group === 'image').map((f) => `.${f.ext}`), 'image/*'].join(',');
export const LUT_ACCEPT = '.cube,.3dl';

/** Formats grouped for the docs table and the in-app format browser. */
export function formatGroups(): { group: FormatGroup; label: string; items: FormatSpec[] }[] {
  const labels: Record<FormatGroup, string> = {
    video: 'Video', audio: 'Audio', image: 'Images & graphics',
    subtitle: 'Subtitles', font: 'Fonts', project: 'Projects & interchange', lut: 'Colour',
  };
  const order: FormatGroup[] = ['video', 'audio', 'image', 'lut', 'subtitle', 'font', 'project'];
  return order.map((group) => ({
    group, label: labels[group], items: FORMATS.filter((f) => f.group === group),
  }));
}

// ---------------------------------------------------------------------------
// Export formats
// ---------------------------------------------------------------------------

export type ExportFormatId =
  | 'mp4' | 'webm' | 'webm-vp9' | 'mp4-av1' | 'mov-prores' | 'gif'
  | 'mp3' | 'wav' | 'flac' | 'ogg' | 'opus' | 'm4a'
  | 'png-sequence' | 'jpeg-sequence' | 'png' | 'pdf';

export interface ExportFormatSpec {
  id: ExportFormatId;
  label: string;
  kind: 'video' | 'audio' | 'image' | 'document';
  ext: string;
  mime: string;
  /** Which engine can produce it. */
  engines: ('webcodecs' | 'ffmpeg' | 'canvas')[];
  codec: string;
  /** Patent / licensing note surfaced in the export UI and docs/codecs.md. */
  patent?: string;
  lossless?: boolean;
}

export const EXPORT_FORMATS: ExportFormatSpec[] = [
  { id: 'mp4', label: 'MP4 (H.264)', kind: 'video', ext: 'mp4', mime: 'video/mp4',
    engines: ['webcodecs', 'ffmpeg'], codec: 'libx264 / avc1',
    patent: 'H.264 is patent-encumbered. Lemonit uses the browser\'s own encoder or the bundled GPL FFmpeg build; no royalty is paid by you for personal use, but commercial distribution terms are your responsibility.' },
  { id: 'webm', label: 'WebM (VP8)', kind: 'video', ext: 'webm', mime: 'video/webm',
    engines: ['webcodecs', 'ffmpeg'], codec: 'libvpx / vp8',
    patent: 'Royalty-free.' },
  { id: 'webm-vp9', label: 'WebM (VP9)', kind: 'video', ext: 'webm', mime: 'video/webm',
    engines: ['webcodecs'], codec: 'vp09.00.10.08',
    patent: 'Royalty-free. Needs a browser with a VP9 VideoEncoder: the single-thread FFmpeg core cannot allocate VP9 lookahead buffers, so the FFmpeg path falls back to VP8.' },
  { id: 'mp4-av1', label: 'MP4 (AV1)', kind: 'video', ext: 'mp4', mime: 'video/mp4',
    engines: ['webcodecs'], codec: 'av01.0.04M.08',
    patent: 'Royalty-free (AOMedia). Needs a browser with an AV1 VideoEncoder; the bundled FFmpeg core has no AV1 encoder.' },
  { id: 'mov-prores', label: 'MOV (ProRes 422)', kind: 'video', ext: 'mov', mime: 'video/quicktime',
    engines: ['ffmpeg'], codec: 'prores_ks',
    patent: 'Intermediate codec for handing off to another editor. Large files.', lossless: false },
  { id: 'gif', label: 'Animated GIF', kind: 'video', ext: 'gif', mime: 'image/gif',
    engines: ['ffmpeg'], codec: 'gif (two-pass palette)', patent: 'Royalty-free. No audio, 256 colours.' },
  { id: 'mp3', label: 'MP3 audio', kind: 'audio', ext: 'mp3', mime: 'audio/mpeg',
    engines: ['ffmpeg'], codec: 'libmp3lame', patent: 'MP3 patents expired in 2017.' },
  { id: 'wav', label: 'WAV audio', kind: 'audio', ext: 'wav', mime: 'audio/wav',
    engines: ['canvas', 'ffmpeg'], codec: 'pcm_s16le', lossless: true, patent: 'Uncompressed, royalty-free.' },
  { id: 'flac', label: 'FLAC audio', kind: 'audio', ext: 'flac', mime: 'audio/flac',
    engines: ['ffmpeg'], codec: 'flac', lossless: true, patent: 'Royalty-free lossless.' },
  { id: 'ogg', label: 'Ogg Vorbis audio', kind: 'audio', ext: 'ogg', mime: 'audio/ogg',
    engines: ['ffmpeg'], codec: 'libvorbis',
    patent: 'Royalty-free. Vorbis rather than Opus here: this core\'s libopus wrapper faults on a stereo 48 kHz mix. Choose Opus (WebM) for Opus.' },
  { id: 'opus', label: 'Opus audio (WebM)', kind: 'audio', ext: 'webm', mime: 'audio/webm',
    engines: ['webcodecs'], codec: 'opus',
    patent: 'Royalty-free, best quality per bit. Needs a browser with an Opus AudioEncoder.' },
  { id: 'm4a', label: 'M4A (AAC) audio', kind: 'audio', ext: 'm4a', mime: 'audio/mp4',
    engines: ['ffmpeg'], codec: 'aac', patent: 'AAC is patent-encumbered; licensing is your responsibility for commercial distribution.' },
  { id: 'png-sequence', label: 'PNG sequence (ZIP)', kind: 'image', ext: 'zip', mime: 'application/zip',
    engines: ['canvas'], codec: 'png', lossless: true, patent: 'One PNG per frame, zipped with a manifest.' },
  { id: 'jpeg-sequence', label: 'JPEG sequence (ZIP)', kind: 'image', ext: 'zip', mime: 'application/zip',
    engines: ['canvas'], codec: 'mjpeg', patent: 'One JPEG per frame, zipped with a manifest.' },
  { id: 'png', label: 'PNG still frame', kind: 'image', ext: 'png', mime: 'image/png',
    engines: ['canvas'], codec: 'png', lossless: true, patent: 'The frame at the playhead.' },
  { id: 'pdf', label: 'PDF (graphics)', kind: 'document', ext: 'pdf', mime: 'application/pdf',
    engines: ['canvas'], codec: 'embedded JPEG/PNG', patent: 'One page per frame, for storyboards and graphic hand-off.' },
];

export function exportFormat(id: string): ExportFormatSpec | undefined {
  return EXPORT_FORMATS.find((f) => f.id === id);
}

export function exportKind(id: string): 'video' | 'audio' | 'image' | 'document' {
  return exportFormat(id)?.kind ?? 'video';
}

/**
 * The bundled FFmpeg core's real configure line, read out of
 * @ffmpeg/core 0.12.10's wasm binary. Kept here so docs and the About panel
 * state what is actually shipped instead of what FFmpeg can do in general.
 */
export const FFMPEG_BUILD = {
  package: '@ffmpeg/core',
  version: '0.12.10',
  ffmpegVersion: '6.0',
  threads: 'single-thread (no SharedArrayBuffer / COOP-COEP needed)',
  license: 'GPL-2.0-or-later (built --enable-gpl with libx264 and libx265)',
  configure: [
    '--enable-gpl', '--enable-libx264', '--enable-libx265', '--enable-libvpx',
    '--enable-libmp3lame', '--enable-libtheora', '--enable-libvorbis',
    '--enable-libopus', '--enable-zlib', '--enable-libwebp',
    '--enable-libfreetype', '--enable-libfribidi', '--enable-libass', '--enable-libzimg',
  ],
  absent: ['libaom (no AV1 encode)', 'libdav1d', 'libsvtav1', 'libde265', 'librsvg', 'pthreads'],
} as const;
