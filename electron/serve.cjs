/**
 * Static file handler for the custom `lemonit://` scheme.
 * Pure Node (no Electron import) so it can be unit-tested directly.
 * Reads only from the bundled dist/ directory; blocks path traversal.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.cube': 'text/plain; charset=utf-8',
};

function createProtocolHandler(DIST) {
  return function serve(request) {
    try {
      const u = new URL(request.url);
      let pathname = decodeURIComponent(u.pathname);
      if (pathname === '/' || pathname === '') pathname = '/index.html';

      const resolved = path.resolve(DIST, '.' + pathname);
      if (resolved !== DIST && !resolved.startsWith(DIST + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }

      let target = resolved;
      let st = null;
      try { st = fs.statSync(target); } catch { /* fall through */ }

      if (!st || !st.isFile()) {
        if (!path.extname(target)) target = path.join(DIST, 'index.html');
        else return new Response('Not found', { status: 404 });
        try { st = fs.statSync(target); } catch { return new Response('Not found', { status: 404 }); }
      }

      const ext = path.extname(target).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const headers = {
        'Content-Type': type,
        'Content-Length': String(st.size),
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      };
      const body = Readable.toWeb(fs.createReadStream(target));
      return new Response(body, { status: 200, headers });
    } catch (err) {
      return new Response('Internal error: ' + (err && err.message), { status: 500 });
    }
  };
}

module.exports = { createProtocolHandler, MIME };
