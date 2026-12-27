import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

import { provingFiles } from './src/lib/provingFiles';

/**
 * Dev only: serves the join-split circuit and its UNSAFE proving key straight from the circuits build folder, so the
 * 57 MB key never lands in the app or its build. Paths come from .env.development.local, which `pnpm dev:chain`
 * writes while the local chain runs.
 */
function localProvingFiles(env: Record<string, string>): Plugin {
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

/**
 * Build only: stops when the address of the proving files is neither a path here nor an https URL, or when they should
 * load from this site and are not there. The host answers a missing file with the app's own page, so a deploy without
 * them would only fail at someone's first proof.
 */
function requireProvingFiles(base: string | undefined): Plugin {
  return {
    name: 'moor-require-proving-files',
    apply: 'build',
    buildStart() {
      if (!base || base.startsWith('https://')) return;
      // Git Bash turns "/proving" in a variable into a folder on this computer. The app would drop such a value and show
      // every pool as not open yet.
      if (!base.startsWith('/'))
        this.error(`VITE_MOOR_PROVING_URL is ${base}. Use a path on this site or an https URL.`);
      const { wasm, zkey } = provingFiles(base.replace(/\/+$/, ''));
      for (const { parts, gzipped, sha256 } of [wasm, zkey]) {
        const whole = (urls: string[], read: (path: string) => Buffer) => {
          const paths = urls.map((url) => `${root}public${url}`);
          if (!paths.every((path) => existsSync(path))) return false;
          const hash = createHash('sha256');
          for (const path of paths) hash.update(read(path));
          return hash.digest('hex') === sha256;
        };
        if (
          !whole(parts, readFileSync) ||
          !whole(gzipped, (path) => gunzipSync(readFileSync(path)))
        )
          this.error(`Proving files are missing from public${base}. Run \`pnpm proving:files\`.`);
      }
    },
  };
}

// The env files sit next to this config; reading them from here works whichever folder the server is started in.
const root = fileURLToPath(new URL('.', import.meta.url));

const { version } = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { version: string };

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    // Utilities for the home sections only (src/home/tailwind.css): no preflight, every class prefixed `tw:`.
    tailwindcss(),
    preloadFont(),
    localProvingFiles(loadEnv(mode, root, 'MOOR_')),
    requireProvingFiles(loadEnv(mode, root, 'VITE_MOOR_PROVING_URL').VITE_MOOR_PROVING_URL),
  ],
  define: { 'import.meta.env.VITE_MOOR_VERSION': JSON.stringify(version) },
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
