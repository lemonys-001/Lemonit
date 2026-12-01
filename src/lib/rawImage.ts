/**
 * Camera RAW and Photoshop document readers.
 *
 * Honest scope, stated in the UI and in docs/formats.md:
 *  - RAW: we extract the camera's own embedded JPEG preview. That is a real,
 *    full-size, camera-rendered image — not a demosaic of the sensor data, so
 *    white balance and highlight recovery are whatever the camera chose.
 *  - PSD: we read the flattened composite that Photoshop stores for
 *    compatibility. Layers, adjustment layers and text layers are not editable.
 *
 * Both are pure byte parsers, so they are unit-tested against synthetic files.
 */
import { findEmbeddedJpegs, jpegInfo, unpackBits } from './imageBytes';

export interface RawPreview {
  jpeg: Uint8Array;
  width: number;
  height: number;
  /** Which container layout the preview came from. */
  source: 'tiff-tag' | 'scan';
  maker: string;
}

const MAKERS: Record<string, string> = {
  cr2: 'Canon', cr3: 'Canon', nef: 'Nikon', nrw: 'Nikon', arw: 'Sony', sr2: 'Sony',
  dng: 'Adobe DNG', orf: 'Olympus', raf: 'Fujifilm', rw2: 'Panasonic', pef: 'Pentax',
};

export function rawMaker(ext: string): string {
  return MAKERS[ext.toLowerCase()] ?? 'Camera RAW';
}

interface TiffEntry { tag: number; type: number; count: number; valueOffset: number; inline: number }

function readIfd(view: DataView, offset: number, little: boolean): TiffEntry[] {
  if (offset <= 0 || offset + 2 > view.byteLength) return [];
  const n = view.getUint16(offset, little);
  if (n > 512) return [];
  const out: TiffEntry[] = [];
  for (let i = 0; i < n; i++) {
    const p = offset + 2 + i * 12;
    if (p + 12 > view.byteLength) break;
    out.push({
      tag: view.getUint16(p, little),
      type: view.getUint16(p + 2, little),
      count: view.getUint32(p + 4, little),
      inline: view.getUint32(p + 8, little),
      valueOffset: view.getUint32(p + 8, little),
    });
  }
  return out;
}

/**
 * DNG and Nikon store the preview behind JPEGInterchangeFormat (0x0201) /
 * JPEGInterchangeFormatLength (0x0202), sometimes inside a SubIFD.
 */
function previewFromTiff(bytes: Uint8Array): { start: number; end: number } | null {
  if (bytes.length < 8) return null;
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  const big = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!little && !big) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(2, little) !== 42) return null; // classic TIFF only
  const ifd0 = view.getUint32(4, little);
  const queue = [ifd0];
  const seen = new Set<number>();
  while (queue.length) {
    const off = queue.shift()!;
    if (seen.has(off) || off <= 0 || off >= bytes.length) continue;
    seen.add(off);
    const entries = readIfd(view, off, little);
    const start = entries.find((e) => e.tag === 0x0201);
    const len = entries.find((e) => e.tag === 0x0202);
    if (start && len && start.inline > 0 && len.inline > 0 && start.inline + len.inline <= bytes.length) {
      const slice = bytes.subarray(start.inline, start.inline + len.inline);
      if (jpegInfo(slice)) return { start: start.inline, end: start.inline + len.inline };
    }
    const sub = entries.find((e) => e.tag === 0x014a);
    if (sub) {
      if (sub.count === 1) queue.push(sub.inline);
      else for (let i = 0; i < Math.min(sub.count, 8); i++) {
        const p = sub.valueOffset + i * 4;
        if (p + 4 <= bytes.length) queue.push(view.getUint32(p, little));
      }
    }
    // Next IFD in the chain (CR2 keeps its previews in IFD0/IFD2).
    const nextPtr = off + 2 + entries.length * 12;
    if (nextPtr + 4 <= bytes.length) {
      const next = view.getUint32(nextPtr, little);
      if (next > off) queue.push(next);
    }
  }
  return null;
}

export function extractRawPreview(bytes: Uint8Array, ext = ''): RawPreview | null {
  const tagged = previewFromTiff(bytes);
  if (tagged) {
    const jpeg = bytes.slice(tagged.start, tagged.end);
    const info = jpegInfo(jpeg);
    if (info) return { jpeg, width: info.width, height: info.height, source: 'tiff-tag', maker: rawMaker(ext) };
  }
  const hits = findEmbeddedJpegs(bytes);
  if (!hits.length) return null;
  // The largest preview is the full-size render; smaller ones are thumbnails.
  const best = hits.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
  return {
    jpeg: bytes.slice(best.start, best.end),
    width: best.width, height: best.height, source: 'scan', maker: rawMaker(ext),
  };
}

// ---------------------------------------------------------------------------
// PSD
// ---------------------------------------------------------------------------

export interface PsdImage {
  width: number;
  height: number;
  /** Straight (non-premultiplied) RGBA, 8 bits per channel. */
  rgba: Uint8ClampedArray;
  channels: number;
  depth: number;
  colorMode: number;
  compression: number;
}

const CM_GRAYSCALE = 1, CM_RGB = 3, CM_CMYK = 4, CM_BITMAP = 0;

export function isPsd(bytes: Uint8Array): boolean {
  return bytes.length > 26 && bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53;
}

/**
 * Read the flattened composite from the image-data section. 8-bit and 16-bit
 * RGB / grayscale / CMYK, raw or RLE. Zip-compressed composites are refused
 * with a clear message rather than producing garbage pixels.
 */
export function readPsdComposite(bytes: Uint8Array): PsdImage {
  if (!isPsd(bytes)) throw new Error('Not a Photoshop document (missing 8BPS signature).');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4);
  if (version !== 1) throw new Error('Large-document PSB files are not supported. Save as PSD, PNG or TIFF.');
  const channels = view.getUint16(12);
  const height = view.getUint32(14);
  const width = view.getUint32(18);
  const depth = view.getUint16(22);
  const colorMode = view.getUint16(24);
  if (!width || !height) throw new Error('This PSD has no pixel dimensions.');
  if (width * height > 60_000_000) throw new Error('This PSD is larger than 60 megapixels; flatten it to PNG first.');
  if (depth !== 8 && depth !== 16) throw new Error(`Unsupported PSD bit depth (${depth}). Save an 8-bit or 16-bit composite.`);

  let p = 26;
  const colorModeLen = view.getUint32(p); p += 4 + colorModeLen;
  const imageResourcesLen = view.getUint32(p); p += 4 + imageResourcesLen;
  const layerMaskLen = view.getUint32(p); p += 4 + layerMaskLen;
  if (p + 2 > bytes.length) throw new Error('This PSD has no composite image data. Re-save with "Maximize Compatibility" enabled.');
  const compression = view.getUint16(p); p += 2;
  if (compression !== 0 && compression !== 1) {
    throw new Error('This PSD uses ZIP compression, which Lemonit cannot read. Re-save with RLE or no compression, or export a PNG.');
  }

  const bytesPerSample = depth / 8;
  const rowBytes = width * bytesPerSample;
  const planes: Uint8Array[] = [];
  if (compression === 1) {
    const countsLen = height * channels * 2;
    if (p + countsLen > bytes.length) throw new Error('Truncated PSD scanline table.');
    const counts: number[] = [];
    for (let i = 0; i < height * channels; i++) counts.push(view.getUint16(p + i * 2));
    p += countsLen;
    for (let c = 0; c < channels; c++) {
      const plane = new Uint8Array(height * rowBytes);
      let d = 0;
      for (let y = 0; y < height; y++) {
        const len = counts[c * height + y];
        if (p + len > bytes.length) throw new Error('Truncated PSD image data.');
        const row = unpackBits(bytes.subarray(p, p + len), rowBytes);
        plane.set(row, d);
        d += rowBytes;
        p += len;
      }
      planes.push(plane);
    }
  } else {
    for (let c = 0; c < channels; c++) {
      const size = height * rowBytes;
      if (p + size > bytes.length) throw new Error('Truncated PSD image data.');
      planes.push(bytes.subarray(p, p + size));
      p += size;
    }
  }

  const sample = (plane: Uint8Array, i: number) => (depth === 16 ? plane[i * 2] : plane[i]);
  const n = width * height;
  const rgba = new Uint8ClampedArray(n * 4);
  const hasAlpha = channels >= (colorMode === CM_RGB ? 4 : colorMode === CM_CMYK ? 5 : 2);

  for (let i = 0; i < n; i++) {
    let r = 0, g = 0, b = 0, a = 255;
    if (colorMode === CM_RGB) {
      r = sample(planes[0], i); g = sample(planes[1] ?? planes[0], i); b = sample(planes[2] ?? planes[0], i);
      if (hasAlpha) a = sample(planes[3], i);
    } else if (colorMode === CM_GRAYSCALE || colorMode === CM_BITMAP) {
      const v = sample(planes[0], i);
      r = g = b = colorMode === CM_BITMAP ? (v > 127 ? 255 : 0) : v;
      if (hasAlpha) a = sample(planes[1], i);
    } else if (colorMode === CM_CMYK) {
      // Photoshop stores CMYK inverted (0 = full ink).
      const c = 1 - sample(planes[0], i) / 255;
      const m = 1 - sample(planes[1], i) / 255;
      const yy = 1 - sample(planes[2], i) / 255;
      const k = 1 - sample(planes[3], i) / 255;
      r = 255 * (1 - Math.min(1, c * (1 - k) + k));
      g = 255 * (1 - Math.min(1, m * (1 - k) + k));
      b = 255 * (1 - Math.min(1, yy * (1 - k) + k));
      if (hasAlpha) a = sample(planes[4], i);
    } else {
      throw new Error(`Unsupported PSD colour mode (${colorMode}). Convert to RGB and re-save.`);
    }
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = a;
  }
  return { width, height, rgba, channels, depth, colorMode, compression };
}
