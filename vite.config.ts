import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};
// Served from the root of the Cloudflare site.
const BASE = '/';
const BRAND = '#2a45c8';

// style-src has no 'unsafe-inline': Tailwind emits a CSS file and React sets styles through the
// CSSOM. Injected at build time only, because the dev server needs inline scripts/styles for HMR.
const CSP = [
  "default-src 'self'",
  "img-src 'self' blob: data:",
  "style-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  // QA-P4: Print loads the exported PDF from a blob: URL into a hidden frame.
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

// The meta tag covers the document; dedicated and service workers only obey the HTTP header, so
// the same policy (plus frame-ancestors, which a meta tag cannot carry) is written into _headers.
const cspPlugin = (): Plugin => {
  let outDir = 'dist';
  return {
    name: 'tibaeati-csp',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const file = `${outDir}/_headers`;
      const headers = readFileSync(file, 'utf8');
      if (!headers.includes('__CSP__')) throw new Error(`${file}: __CSP__ placeholder missing`);
      writeFileSync(file, headers.replace('__CSP__', `${CSP}; frame-ancestors 'none'`));
    },
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
};

// `vite preview` (used by the e2e suite) serves dist/_headers the way Cloudflare does, so the
// tests run under the production CSP, workers included.
const headersPreviewPlugin = (): Plugin => ({
  name: 'tibaeati-headers-preview',
  configurePreviewServer(server) {
    const file = `${server.config.build.outDir}/_headers`;
    const rules: { path: string; headers: [string, string][] }[] = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.trim() === '' || line.trim().startsWith('#')) continue;
      if (!line.startsWith(' ')) rules.push({ path: line.trim(), headers: [] });
      else {
        const at = line.indexOf(':');
        rules.at(-1)?.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
      }
    }
    server.middlewares.use((req, res, next) => {
      const url = (req.url ?? '/').split('?')[0] ?? '/';
      for (const rule of rules) {
        const hit = rule.path.endsWith('*')
          ? url.startsWith(rule.path.slice(0, -1))
          : url === rule.path;
        if (hit) for (const [name, value] of rule.headers) res.setHeader(name, value);
      }
      next();
    });
  },
});

export default defineConfig({
  base: BASE,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    cspPlugin(),
    headersPreviewPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      manifest: {
        name: 'طباعتي',
        short_name: 'طباعتي',
        lang: 'ar',
        dir: 'rtl',
        display: 'standalone',
        start_url: BASE,
        scope: BASE,
        theme_color: BRAND,
        background_color: '#f3f5fa',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,webmanifest,woff2}'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
