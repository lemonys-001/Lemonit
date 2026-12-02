/**
 * Renders docs/*.md into a styled static documentation site at dist/docs/.
 * Run after `npm run build` (so dist/ exists). Uses marked (devDependency).
 * The site is deployed alongside the editor on GitHub Pages at /docs/.
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';

const ROOT = path.resolve('.');
const DOCS = path.join(ROOT, 'docs');
const OUT = path.join(ROOT, 'dist', 'docs');

// Ordered navigation. `file` is the markdown basename; output is <slug>.html.
const PAGES = [
  { file: 'index', title: 'Overview' },
  { file: 'user-guide', title: 'User guide' },
  { file: 'pro-features', title: 'Pro features' },
  { file: 'photo', title: 'Photo editor' },
  { file: 'ai', title: 'AI features' },
  { file: 'export', title: 'Exporting' },
  { file: 'codecs', title: 'Codecs & patents' },
  { file: 'shortcuts', title: 'Shortcuts' },
  { file: 'plugins', title: 'Plugins' },
  { file: 'mobile', title: 'Mobile & touch' },
  { file: 'android', title: 'Android app' },
  { file: 'architecture', title: 'Architecture' },
  { file: 'desktop', title: 'Desktop apps' },
  { file: 'licensing', title: 'Licensing' },
  { file: 'privacy', title: 'Privacy & reliability' },
  { file: 'faq', title: 'FAQ & troubleshooting' },
];

const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

marked.use({
  gfm: true,
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const m = text.match(/\s*\{#([\w-]+)\}\s*$/);
      const id = m ? m[1] : slugify(text);
      const clean = m ? text.replace(/\s*\{#[\w-]+\}\s*$/, '') : text;
      return `<h${depth} id="${id}">${clean}</h${depth}>\n`;
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const external = /^https?:\/\//i.test(href || '');
      const t = title ? ` title="${title}"` : '';
      const extra = external ? ' target="_blank" rel="noopener"' : '';
      return `<a href="${href}"${t}${extra}>${text}</a>`;
    },
  },
});

function layout({ title, body, slug, prev, next, css }) {
  const nav = PAGES.map((p) =>
    `<a href="${p.file}.html" class="${p.file === slug ? 'active' : ''}">${p.title}</a>`
  ).join('\n        ');
  const pager = `
    <div class="pager">
      ${prev ? `<a class="prev" href="${prev.file}.html"><span class="dir">← Previous</span>${prev.title}</a>` : '<span></span>'}
      ${next ? `<a class="next" href="${next.file}.html"><span class="dir">Next →</span>${next.title}</a>` : '<span></span>'}
    </div>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="description" content="Lemonit documentation — ${title}. Free local-first video editor." />
  <title>${title} · Lemonit Docs</title>
  <link rel="icon" type="image/png" href="../icons/favicon-64.png" />
  <style>${css}</style>
</head>
<body>
  <header class="topbar">
    <a class="brand" href="index.html"><span class="lemon">🍋</span> Lemonit <span class="doc-tag">docs</span></a>
    <span class="spacer"></span>
    <a class="open-editor" href="../index.html">Open editor →</a>
  </header>
  <div class="layout">
    <nav class="sidebar">
      <p class="nav-label">Documentation</p>
      ${nav}
    </nav>
    <main class="content">
      ${body}
      ${pager}
    </main>
  </div>
  <footer class="footer">
    Lemonit — free, local-first video editor. No backend, no accounts, no watermark.
    · <a href="https://github.com/lemonys-001/Lemonit" target="_blank" rel="noopener">GitHub</a>
    · <a href="../index.html">Editor</a>
  </footer>
</body>
</html>
`;
}

async function main() {
  if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/ missing — run `npm run build` first');
  }
  const css = await readFile(path.join(ROOT, 'scripts', 'docs-style.css'), 'utf8');
  await mkdir(OUT, { recursive: true });

  // Only render pages that exist (keeps nav honest if a file is absent).
  const present = new Set((await readdir(DOCS)).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')));
  const pages = PAGES.filter((p) => present.has(p.file));

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const md = await readFile(path.join(DOCS, p.file + '.md'), 'utf8');
    const body = marked.parse(md);
    const html = layout({
      title: p.title, body, slug: p.file, css,
      prev: pages[i - 1] || null, next: pages[i + 1] || null,
    });
    await writeFile(path.join(OUT, p.file + '.html'), html);
    console.log('docs:', p.file + '.html');
  }
  console.log(`Documentation built -> ${OUT} (${pages.length} pages)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
