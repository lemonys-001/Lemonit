/**
 * Byte-level image helpers shared by the RAW preview extractor, the PSD reader
 * and the AI-provenance writer.
 *
 * Everything here works on plain ArrayBuffers so it runs in Node tests and in
 * the browser without a canvas.
 */

export interface JpegInfo { width: number; height: number; components: number }

/** Read dimensions from a JPEG's start-of-frame marker. */
export function jpegInfo(bytes: Uint8Array): JpegInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    // Standalone markers carry no payload.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9) return null;
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) return null;
    const isSOF = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
      || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isSOF) {
      const p = i + 4;
      return {
        height: (bytes[p + 1] << 8) | bytes[p + 2],
        width: (bytes[p + 3] << 8) | bytes[p + 4],
        components: bytes[p + 5],
      };
    }
    if (marker === 0xda) return null; // scan data starts; no SOF found
    i += 2 + len;
  }
  return null;
}

export interface EmbeddedJpeg { start: number; end: number; width: number; height: number }

/**
 * Every JPEG stored inside a container (RAW files keep one or more previews).
 * Scanning for SOI/EOI is deliberately dumb: it works across Canon, Nikon,
 * Sony, Adobe, Fuji and Panasonic layouts without a per-maker IFD map.
 */
export function findEmbeddedJpegs(bytes: Uint8Array, maxHits = 12): EmbeddedJpeg[] {
  const hits: EmbeddedJpeg[] = [];
  let i = 0;
  while (i < bytes.length - 3 && hits.length < maxHits) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const info = jpegInfo(bytes.subarray(i));
      if (info && info.width >= 64 && info.height >= 64) {
        // Find the matching EOI, skipping any nested thumbnail.
        let depth = 1;
        let j = i + 2;
        let end = -1;
        while (j < bytes.length - 1) {
          if (bytes[j] === 0xff) {
            const m = bytes[j + 1];
            if (m === 0xd8) depth++;
            else if (m === 0xd9) { depth--; if (depth === 0) { end = j + 2; break; } }
          }
          j++;
        }
        if (end > i) {
          hits.push({ start: i, end, width: info.width, height: info.height });
          i = end;
          continue;
        }
      }
    }
    i++;
  }
  return hits;
}

/** PNG dimensions from IHDR. */
export function pngInfo(bytes: Uint8Array): { width: number; height: number; bitDepth: number; colorType: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || !sig.every((b, k) => bytes[k] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16), height: view.getUint32(20),
    bitDepth: bytes[24], colorType: bytes[25],
  };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput));
  return out;
}

/**
 * Insert a PNG tEXt chunk right after IHDR. Used to label AI-generated output
 * in the file itself, so the label survives a download and a re-upload.
 */
export function pngWithText(png: Uint8Array, keyword: string, text: string): Uint8Array {
  if (!pngInfo(png)) return png;
  const data = new Uint8Array(keyword.length + 1 + text.length);
  for (let i = 0; i < keyword.length; i++) data[i] = keyword.charCodeAt(i) & 0xff;
  data[keyword.length] = 0;
  for (let i = 0; i < text.length; i++) data[keyword.length + 1 + i] = text.charCodeAt(i) & 0xff;
  const textChunk = chunk('tEXt', data);
  const insertAt = 8 + 25; // signature + IHDR (length+type+13+crc)
  const out = new Uint8Array(png.length + textChunk.length);
  out.set(png.subarray(0, insertAt), 0);
  out.set(textChunk, insertAt);
  out.set(png.subarray(insertAt), insertAt + textChunk.length);
  return out;
}

/** Read every tEXt chunk back out, for verification and for re-import. */
export function pngTexts(png: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  if (!pngInfo(png)) return out;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let i = 8;
  while (i + 8 <= png.length) {
    const len = view.getUint32(i);
    const type = String.fromCharCode(png[i + 4], png[i + 5], png[i + 6], png[i + 7]);
    if (type === 'tEXt') {
      const data = png.subarray(i + 8, i + 8 + len);
      const nul = data.indexOf(0);
      if (nul > 0) {
        const key = String.fromCharCode(...data.subarray(0, nul));
        out[key] = String.fromCharCode(...data.subarray(nul + 1));
      }
    }
    if (type === 'IEND') break;
    i += 12 + len;
  }
  return out;
}

/** Insert a JPEG COM (comment) segment after SOI. */
export function jpegWithComment(jpeg: Uint8Array, comment: string): Uint8Array {
  if (jpeg.length < 2 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const payload = new Uint8Array(comment.length);
  for (let i = 0; i < comment.length; i++) payload[i] = comment.charCodeAt(i) & 0xff;
  const segLen = payload.length + 2;
  if (segLen > 0xffff) return jpeg;
  const out = new Uint8Array(jpeg.length + 4 + payload.length);
  out.set(jpeg.subarray(0, 2), 0);
  out[2] = 0xff; out[3] = 0xfe;
  out[4] = (segLen >> 8) & 0xff; out[5] = segLen & 0xff;
  out.set(payload, 6);
  out.set(jpeg.subarray(2), 6 + payload.length);
  return out;
}

export function jpegComments(jpeg: Uint8Array): string[] {
  const out: string[] = [];
  let i = 2;
  while (i + 4 < jpeg.length) {
    if (jpeg[i] !== 0xff) break;
    const marker = jpeg[i + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const len = (jpeg[i + 2] << 8) | jpeg[i + 3];
    if (marker === 0xfe) out.push(String.fromCharCode(...jpeg.subarray(i + 4, i + 2 + len)));
    i += 2 + len;
  }
  return out;
}

/**
 * Count frames in a GIF by its Graphic Control Extensions. One GCE per frame,
 * so this is exact for well-formed files and a safe underestimate otherwise.
 */
export function gifFrameCount(bytes: Uint8Array): number {
  if (bytes.length < 6 || bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return 0;
  let count = 0;
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9) count++;
  }
  return count;
}

/** Photoshop PackBits RLE, used by PSD composites and TIFF strips. */
export function unpackBits(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let s = 0, d = 0;
  while (s < src.length && d < expected) {
    const n = src[s++];
    if (n < 128) {
      const count = n + 1;
      for (let k = 0; k < count && s < src.length && d < expected; k++) out[d++] = src[s++];
    } else if (n > 128) {
      const count = 257 - n;
      const value = src[s++];
      for (let k = 0; k < count && d < expected; k++) out[d++] = value;
    }
    // n === 128 is a no-op.
  }
  return out;
}
