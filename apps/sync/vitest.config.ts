import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
  plugins: [
    {
      name: 'wasm-module',
      enforce: 'pre',
      load: (id) =>
        id.endsWith('.wasm')
          ? `import { readFileSync } from 'node:fs';
             export default new WebAssembly.Module(readFileSync(${JSON.stringify(id)}));`
          : null,
    },
  ],
});
