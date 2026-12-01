/**
 * A very small XML reader/writer.
 *
 * DOMParser exists in the browser but not in Node, and the interchange tests
 * must run in CI without a DOM. This parser handles what timeline files use —
 * elements, attributes, text, CDATA, comments, self-closing tags — and nothing
 * else. It never resolves entities beyond the five predefined ones and never
 * fetches anything, so a hostile project file cannot pull in external data.
 */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export function node(name: string, attrs: Record<string, string | number> = {}, children: XmlNode[] = [], text = ''): XmlNode {
  const a: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) a[k] = String(v);
  return { name, attrs: a, children, text };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (m, code: string) => {
    if (code[0] === '#') {
      const cp = code[1] === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[code] ?? m;
  });
}

export function encodeEntities(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c] as string));
}

export function parseXml(input: string): XmlNode {
  const src = input.replace(/^﻿/, '');
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let i = 0;
  const len = src.length;
  while (i < len) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      const tail = src.slice(i).trim();
      if (tail) stack[stack.length - 1].text += decodeEntities(tail);
      break;
    }
    if (lt > i) {
      const chunk = src.slice(i, lt);
      if (chunk.trim()) stack[stack.length - 1].text += decodeEntities(chunk.trim());
    }
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt);
      stack[stack.length - 1].text += src.slice(lt + 9, end < 0 ? len : end);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) {
      const end = src.indexOf('>', lt);
      i = end < 0 ? len : end + 1;
      continue;
    }
    const gt = findTagEnd(src, lt);
    if (gt < 0) break;
    const raw = src.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim();
      // Pop to the matching open tag; tolerate sloppy nesting rather than throw.
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s].name === name) { stack.length = s; break; }
      }
      continue;
    }
    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const nameMatch = body.match(/^([^\s/>]+)/);
    if (!nameMatch) continue;
    const el: XmlNode = { name: nameMatch[1], attrs: {}, children: [], text: '' };
    const attrRe = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(body.slice(nameMatch[1].length)))) {
      el.attrs[am[1]] = decodeEntities(am[3] ?? am[4] ?? '');
    }
    stack[stack.length - 1].children.push(el);
    if (!selfClosing) stack.push(el);
  }
  return root;
}

/** `>` inside a quoted attribute value does not end the tag. */
function findTagEnd(src: string, from: number): number {
  let quote = '';
  for (let i = from + 1; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '>') return i;
  }
  return -1;
}

export function children(n: XmlNode, name?: string): XmlNode[] {
  return name ? n.children.filter((c) => c.name === name) : n.children;
}

export function child(n: XmlNode, name: string): XmlNode | undefined {
  return n.children.find((c) => c.name === name);
}

/** Depth-first search for the first element with this tag name. */
export function find(n: XmlNode, name: string): XmlNode | undefined {
  if (n.name === name) return n;
  for (const c of n.children) {
    const hit = find(c, name);
    if (hit) return hit;
  }
  return undefined;
}

export function findAll(n: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  if (n.name === name) out.push(n);
  for (const c of n.children) findAll(c, name, out);
  return out;
}

export function childText(n: XmlNode, name: string, fallback = ''): string {
  const c = child(n, name);
  return c ? c.text : fallback;
}

export function serializeXml(n: XmlNode, indent = 0): string {
  const pad = '  '.repeat(indent);
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${encodeEntities(v)}"`).join('');
  if (!n.children.length && !n.text) return `${pad}<${n.name}${attrs}/>`;
  if (!n.children.length) return `${pad}<${n.name}${attrs}>${encodeEntities(n.text)}</${n.name}>`;
  const inner = n.children.map((c) => serializeXml(c, indent + 1)).join('\n');
  const text = n.text ? `${pad}  ${encodeEntities(n.text)}\n` : '';
  return `${pad}<${n.name}${attrs}>\n${text}${inner}\n${pad}</${n.name}>`;
}

export function xmlDocument(root: XmlNode, doctype = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${doctype ? doctype + '\n' : ''}${serializeXml(root)}\n`;
}
