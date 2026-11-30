/**
 * Generates Android launcher icons (legacy, round, adaptive foreground) with
 * the Lemonit lemon mark, using sharp. Run: npm run icons:android
 * Output: android/app/src/main/res/mipmap-<density>/ic_launcher*.png
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const RES = path.resolve('android/app/src/main/res');

/** Lemon mark. `transparent` = adaptive foreground (no background); `round` = circle clip. */
function svg(size, { transparent = false, round = false } = {}) {
  const s = size;
  const cx = s / 2, cy = s / 2 + s * 0.02;
  const rx = s * 0.30, ry = rx * 0.78;
  const leafW = s * 0.16, leafH = s * 0.09;
  const bg = transparent
    ? ''
    : round
      ? `<circle cx="${s / 2}" cy="${s / 2}" r="${s / 2}" fill="url(#bgr)"/>`
      : `<rect width="${s}" height="${s}" rx="${s * 0.18}" fill="url(#bgr)"/>`;
  return `<svg width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe23d"/><stop offset="1" stop-color="#f5c400"/></linearGradient>
    <linearGradient id="bgr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#171b21"/><stop offset="1" stop-color="#0b0d10"/></linearGradient>
  </defs>
  ${bg}
  <g transform="rotate(-18 ${cx} ${cy})">
    <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#lg)"/>
    <ellipse cx="${cx - rx * 0.35}" cy="${cy - ry * 0.35}" rx="${rx * 0.32}" ry="${ry * 0.22}" fill="#fff6c8" opacity="0.55"/>
    <circle cx="${cx + rx}" cy="${cy}" r="${s * 0.03}" fill="#f5c400"/>
    <circle cx="${cx - rx}" cy="${cy}" r="${s * 0.03}" fill="#f5c400"/>
  </g>
  <g transform="rotate(-30 ${cx + rx * 0.55} ${cy - ry * 0.95})">
    <ellipse cx="${cx + rx * 0.55}" cy="${cy - ry * 0.95}" rx="${leafW}" ry="${leafH}" fill="#3ddc84"/>
  </g>
  <text x="${cx}" y="${cy + s * 0.05}" font-family="Arial, sans-serif" font-size="${s * 0.30}" font-weight="bold" fill="#1a1400" text-anchor="middle">L</text>
</svg>`;
}

const DENSITIES = [
  ['mdpi', 48, 108],
  ['hdpi', 72, 162],
  ['xhdpi', 96, 216],
  ['xxhdpi', 144, 324],
  ['xxxhdpi', 192, 432],
];

/** Splash: the lemon mark centred on the app background, at the device size. */
function splashSvg(w, h) {
  const mark = Math.round(Math.min(w, h) * 0.42);
  const inner = svg(mark, { transparent: true });
  const body = inner.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const x = (w - mark) / 2, y = (h - mark) / 2;
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${w}" height="${h}" fill="#0b0d10"/>
  <g transform="translate(${x} ${y})">${body}</g>
</svg>`;
}

const SPLASHES = [
  ['drawable', 480, 320],
  ['drawable-port-mdpi', 320, 480],
  ['drawable-port-hdpi', 480, 800],
  ['drawable-port-xhdpi', 720, 1280],
  ['drawable-port-xxhdpi', 960, 1600],
  ['drawable-port-xxxhdpi', 1280, 1920],
  ['drawable-land-mdpi', 480, 320],
  ['drawable-land-hdpi', 800, 480],
  ['drawable-land-xhdpi', 1280, 720],
  ['drawable-land-xxhdpi', 1600, 960],
  ['drawable-land-xxxhdpi', 1920, 1280],
];

async function main() {
  for (const [density, legacy, adaptive] of DENSITIES) {
    const dir = path.join(RES, `mipmap-${density}`);
    await mkdir(dir, { recursive: true });
    await sharp(Buffer.from(svg(legacy))).png().toFile(path.join(dir, 'ic_launcher.png'));
    await sharp(Buffer.from(svg(legacy, { round: true }))).png().toFile(path.join(dir, 'ic_launcher_round.png'));
    await sharp(Buffer.from(svg(adaptive, { transparent: true }))).png().toFile(path.join(dir, 'ic_launcher_foreground.png'));
    console.log('wrote', density);
  }
  for (const [folder, w, h] of SPLASHES) {
    const dir = path.join(RES, folder);
    await mkdir(dir, { recursive: true });
    await sharp(Buffer.from(splashSvg(w, h))).png().toFile(path.join(dir, 'splash.png'));
    console.log('wrote splash', folder);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
