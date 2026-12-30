import { loadScanKernel } from '@moor/shielded/note-finder-worker';
import type { ScanKernel } from '@moor/shielded';
import kernelUrl from '@moor/shielded/scan-kernel.wasm?url';

/** The compiled part of a scan. Where it does not load, the scan goes on in JavaScript. */
export async function scanKernel(): Promise<ScanKernel> {
  const answer = await fetch(kernelUrl);
  return loadScanKernel(await answer.arrayBuffer());
}
