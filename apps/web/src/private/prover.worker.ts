// The proving worker, off the page's thread, so the app stays responsive while a proof is made. Started by localPool.ts
// once a chain's pool is opened.
import kernelUrl from '@moor/shielded/groth16-kernel.wasm?url';
import { serveProver, threadedProve } from '@moor/shielded/proof-worker';

// Safari on a phone says 2, however many cores it has, and runs more threads than that side by side all the same. Two
// threads more than there are cores cost next to nothing.
const threads = Math.min(8, Math.max(6, navigator.hardwareConcurrency));

serveProver(
  self,
  threadedProve({
    kernel: async () => WebAssembly.compile(await (await fetch(kernelUrl)).arrayBuffer()),
    startWorker: () =>
      new Worker(new URL('./proofJob.worker.ts', import.meta.url), { type: 'module' }),
    threads,
  }),
);
