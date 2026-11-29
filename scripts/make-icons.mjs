/**
 * Generates the PWA icon set with sharp (dev dependency).
 * Run: npm run icons
 * Output: public/icons/{icon-192,icon-512,icon-maskable-512,apple-touch-icon,favicon-64}.png
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const OUT = path.resolve('public/icons');

/** Lemon mark: dark rounded square, yellow lemon ellipse with a leaf. */
function svg(size, { maskable = false, pad = 0.16 } = {}) {
  const s = size;
  const bgR = maskable ? 0 : s * 0.22;
  const cx = s / 2, cy = s / 2 + s * 0.02;
  const rx = s * (0.5 - pad) * 0.92, ry = rx * 0.78;
  const leafW = s * 0.16, leafH = s * 0.09;
  return `<svg width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffe23d"/>
      <stop offset="1" stop-color="#f5c400"/>
    </linearGradient>
    <linearGradient id="bgr" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#171b21"/>
      <stop offset="1" stop-color="#0b0d10"/>
    </linearGradient>
  </defs>
  <rect width="${s}" height="${s}" rx="${bgR}" fill="url(#bgr)"/>
  <g transform="rotate(-18 ${cx} ${cy})">
    <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#lg)"/>
    <ellipse cx="${cx - rx * 0.35}" cy="${cy - ry * 0.35}" rx="${rx * 0.32}" ry="${ry * 0.22}" fill="#fff6c8" opacity="0.55"/>
    <circle cx="${cx + rx}" cy="${cy}" r="${s * 0.035}" fill="#f5c400"/>
    <circle cx="${cx - rx}" cy="${cy}" r="${s * 0.035}" fill="#f5c400"/>
  </g>
  <g transform="rotate(-30 ${cx + rx * 0.55} ${cy - ry * 0.95})">
    <ellipse cx="${cx + rx * 0.55}" cy="${cy - ry * 0.95}" rx="${leafW}" ry="${leafH}" fill="#3ddc84"/>
  </g>
  <text x="${cx}" y="${cy + s * 0.055}" font-family="Arial, sans-serif" font-size="${s * 0.34}" font-weight="bold" fill="#1a1400" text-anchor="middle">L</text>
</svg>`;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const jobs = [
    ['icon-192.png', 192, {}],
    ['icon-512.png', 512, {}],
    ['icon-maskable-512.png', 512, { maskable: true, pad: 0.24 }],
    ['apple-touch-icon.png', 180, { maskable: true, pad: 0.2 }],
    ['favicon-64.png', 64, { pad: 0.1 }],
  ];
  for (const [name, size, opts] of jobs) {
    await sharp(Buffer.from(svg(size, opts))).png().toFile(path.join(OUT, name));
    console.log('wrote', name);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
