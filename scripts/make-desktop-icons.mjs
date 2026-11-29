/**
 * Generates desktop icons from the PWA lemon mark:
 *   build/icon.png  (512, Linux + window icon)
 *   build/icon.ico  (Windows, multi-size PNG-compressed)
 *   build/icon.icns (macOS, PNG-compressed chunks)
 * No native deps beyond sharp (already a devDependency).
 * Run: node scripts/make-desktop-icons.mjs [outDir]
 */
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const OUT = path.resolve(process.argv[2] || 'electron/build');
const SRC = path.resolve('public/icons/icon-512.png');

/** Build a Windows .ico containing PNG-compressed images (Vista+ format). */
function buildIco(images) {
  // images: [{ size, png: Buffer }]
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);      // reserved
  header.writeUInt16LE(1, 2);      // type: icon
  header.writeUInt16LE(count, 4);  // image count
  const entries = [];
  const datas = [];
  let offset = 6 + count * 16;
  for (const { size, png } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 = 256)
    e.writeUInt8(size >= 256 ? 0 : size, 1); // height
    e.writeUInt8(0, 2);                      // palette
    e.writeUInt8(0, 3);                      // reserved
    e.writeUInt16LE(1, 4);                   // color planes
    e.writeUInt16LE(32, 6);                  // bits per pixel
    e.writeUInt32LE(png.length, 8);          // data size
    e.writeUInt32LE(offset, 12);             // data offset
    entries.push(e);
    datas.push(png);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...datas]);
}

/** Build a macOS .icns with PNG payloads for the modern chunk types. */
function buildIcns(images) {
  // type codes keyed by pixel size
  const TYPE = { 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' };
  const chunks = [];
  for (const { size, png } of images) {
    const type = TYPE[size];
    if (!type) continue;
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(png.length + 8, 4);
    chunks.push(head, png);
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const src = await readFile(SRC);

  const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  const pngs = {};
  for (const s of sizes) {
    pngs[s] = await sharp(src).resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  }

  await writeFile(path.join(OUT, 'icon.png'), pngs[512]);
  await writeFile(path.join(OUT, 'icon.ico'), buildIco([16, 32, 48, 64, 128, 256].map((s) => ({ size: s, png: pngs[s] }))));
  await writeFile(path.join(OUT, 'icon.icns'), buildIcns([128, 256, 512, 1024].map((s) => ({ size: s, png: pngs[s] }))));

  console.log('desktop icons written to', OUT);
}

main().catch((e) => { console.error(e); process.exit(1); });
