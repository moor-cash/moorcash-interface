import { createReadStream, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Dev only: serves the join-split circuit and its UNSAFE proving key straight from the circuits build folder, so the
 * 57 MB key never lands in the app or its build. Paths come from .env.development.local, which `pnpm dev:chain`
 * writes while the local chain runs.
 */
function provingFiles(env: Record<string, string>): Plugin {
  const files: Record<string, string | undefined> = {
    '/__moor/proving/joinsplit.wasm': env.MOOR_JOINSPLIT_WASM,
    '/__moor/proving/joinsplit.zkey': env.MOOR_JOINSPLIT_ZKEY,
  };
  return {
    name: 'moor-proving-files',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = files[req.url?.split('?')[0] ?? ''];
        if (!path) return next();
        let size: number;
        try {
          size = statSync(path).size;
        } catch {
          res.statusCode = 404;
          res.end('Proving file not built. Run `pnpm dev:chain`.');
          return;
        }
        res.setHeader(
          'content-type',
          path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream',
        );
        res.setHeader('content-length', size);
        createReadStream(path).pipe(res);
      });
    },
  };
}

/**
 * Build only: preloads the Latin cut of Inter. Without it the browser finds the font only after it has parsed the
 * stylesheet, one round trip later, and the text waits on it (main.tsx holds paint up to 300 ms for the font).
 */
function preloadFont(): Plugin {
  return {
    name: 'moor-preload-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const font = Object.keys(ctx.bundle ?? {}).find((f) =>
          /inter-latin-wght-normal-[\w-]+\.woff2$/.test(f),
        );
        if (!font) return [];
        return [
          {
            tag: 'link',
            attrs: {
              rel: 'preload',
              href: `/${font}`,
              as: 'font',
              type: 'font/woff2',
              crossorigin: '',
            },
            injectTo: 'head-prepend',
          },
        ];
      },
    },
  };
}

export default defineConfig(({ mode }) => ({
  // The env files sit next to this config; reading them from here works whichever folder the server is started in.
  plugins: [
    react(),
    // Utilities for the home sections only (src/home/tailwind.css): no preflight, every class prefixed `tw:`.
    tailwindcss(),
    preloadFont(),
    provingFiles(loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'MOOR_')),
  ],
  // The app and @moor/shielded must share one viem, so a client made here is the one the engine reads with.
  resolve: { dedupe: ['viem'] },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
  },
}));
