import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Lemonit is a fully static, local-first PWA. `base: './'` keeps it deployable
// under any sub-path (GitHub Pages, IPFS, a plain static server, ...).
export default defineConfig({
  base: './',
  define: {
    // Bundled app version, used by the native (APK) update checker.
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'Lemonit — Video Editor',
        short_name: 'Lemonit',
        description:
          'Free local-first video editor. Everything runs in your browser — no accounts, no uploads, no watermark.',
        id: 'lemonit',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0b0d10',
        theme_color: '#0b0d10',
        categories: ['photo', 'video', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'New project', short_name: 'New', url: '.' },
        ],
      },
      workbox: {
        // App shell is precached; the 31 MB wasm core is cached on first use.
        globPatterns: ['**/*.{js,css,html,svg,woff2,png}'],
        globIgnores: ['ffmpeg/**'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        // Never serve the app shell for the wasm core or the docs site.
        // Match anywhere in the path so this works under a sub-path (Pages).
        navigateFallbackDenylist: [/\/ffmpeg\//, /\/docs\//],
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [
          {
            // FFmpeg wasm core — cache-first so exports work fully offline.
            urlPattern: ({ url }) => url.pathname.includes('/ffmpeg/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'ffmpeg-core',
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Large wasm runtimes (ONNX Runtime Web ~21 MB) exceed the precache
            // cap — cache them on first use so AI works offline afterwards.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'wasm-runtimes',
              expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.includes('/icons/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'icons',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // AI model weights (Hugging Face CDN). transformers.js also keeps
            // its own Cache-API copy; this is a second safety net for offline.
            urlPattern: ({ url }) =>
              url.hostname === 'huggingface.co' ||
              url.hostname.endsWith('.huggingface.co') ||
              url.hostname === 'cdn-lfs.huggingface.co' ||
              url.hostname.endsWith('.hf.co'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'ai-models',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
              rangeRequests: true,
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    // The Arena live-preview proxies the app through an external hostname.
    allowedHosts: true,
    headers: {
      // Optional acceleration: when the browser grants cross-origin isolation
      // we *could* use the MT core; the ST core works everywhere regardless.
      'X-Content-Type-Options': 'nosniff',
    },
  },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  worker: { format: 'es' },
  optimizeDeps: {
    // The ffmpeg class worker is loaded from /public at runtime, never bundled.
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', '@huggingface/transformers', '@jitsi/rnnoise-wasm'],
  },
});
