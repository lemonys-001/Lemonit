/**
 * SVG sanitising before rasterisation.
 *
 * An SVG is a document that can carry script, event handlers and external
 * references. We rasterise through an <img>, which already blocks script
 * execution, but the file is also stored in the project and could be opened
 * elsewhere — so the dangerous parts are removed, not merely ignored.
 */

const BAD_ELEMENTS = ['script', 'foreignobject', 'iframe', 'embed', 'object', 'audio', 'video', 'animate', 'set'];
const URL_ATTRS = ['href', 'xlink:href', 'src', 'filter', 'fill', 'stroke', 'clip-path', 'mask', 'style'];

export interface SvgReport { svg: string; removed: string[]; width: number; height: number }

function readLength(v: string | null): number {
  if (!v) return 0;
  const m = v.match(/^([\d.]+)/);
  return m ? Number(m[1]) : 0;
}

/**
 * Strip script, event handlers and non-data external references. Returns the
 * cleaned markup plus what was removed, so the import report can say so.
 */
export function sanitizeSvg(input: string, fallbackSize = 1024): SvgReport {
  const removed: string[] = [];
  let svg = input.replace(/^﻿/, '');

  // Comments can hide conditional markup; drop them.
  svg = svg.replace(/<!--[\s\S]*?-->/g, '');

  for (const tag of BAD_ELEMENTS) {
    const re = new RegExp(`<${tag}\\b[\\s\\S]*?(</${tag}\\s*>|/>)`, 'gi');
    if (re.test(svg)) { removed.push(`<${tag}>`); svg = svg.replace(re, ''); }
    const selfClose = new RegExp(`<${tag}\\b[^>]*/>`, 'gi');
    if (selfClose.test(svg)) { removed.push(`<${tag}>`); svg = svg.replace(selfClose, ''); }
  }

  // Event handlers: onclick, onload, onbegin, …
  const events = svg.match(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi);
  if (events) {
    removed.push(`${events.length} event handler${events.length === 1 ? '' : 's'}`);
    svg = svg.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }

  // javascript: URLs and remote references anywhere in an attribute.
  svg = svg.replace(/(href|xlink:href|src)\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi, () => {
    removed.push('javascript: URL');
    return '';
  });
  const remote = svg.match(/(?:href|xlink:href|src)\s*=\s*["'](https?:)?\/\/[^"']*["']/gi);
  if (remote) {
    removed.push(`${remote.length} external reference${remote.length === 1 ? '' : 's'}`);
    svg = svg.replace(/((?:href|xlink:href|src)\s*=\s*["'])(https?:)?\/\/[^"']*(["'])/gi, '$1$3');
  }
  // CSS url(...) pointing off-device, and @import.
  if (/url\(\s*['"]?(https?:)?\/\//i.test(svg) || /@import/i.test(svg)) {
    removed.push('external CSS reference');
    svg = svg.replace(/url\(\s*['"]?(https?:)?\/\/[^)]*\)/gi, 'none').replace(/@import[^;]*;/gi, '');
  }
  for (const attr of URL_ATTRS) {
    const re = new RegExp(`\\s${attr}\\s*=\\s*["']\\s*javascript:[^"']*["']`, 'gi');
    if (re.test(svg)) { removed.push(`javascript: in ${attr}`); svg = svg.replace(re, ''); }
  }

  // Dimensions: prefer width/height, fall back to the viewBox.
  const root = svg.match(/<svg\b[^>]*>/i)?.[0] ?? '';
  let width = readLength(root.match(/\swidth\s*=\s*["']([^"']*)["']/i)?.[1] ?? null);
  let height = readLength(root.match(/\sheight\s*=\s*["']([^"']*)["']/i)?.[1] ?? null);
  const vb = root.match(/viewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)/i);
  if ((!width || !height) && vb) { width = Number(vb[3]); height = Number(vb[4]); }
  if (!width || !height) { width = fallbackSize; height = fallbackSize; }
  if (!/\swidth\s*=/i.test(root)) {
    svg = svg.replace(/<svg\b/i, `<svg width="${width}" height="${height}"`);
  }
  return { svg, removed: [...new Set(removed)], width, height };
}

/** True when the file looks like an SVG at all. */
export function looksLikeSvg(text: string): boolean {
  return /<svg[\s>]/i.test(text.slice(0, 4000));
}
