// The worker side of workerNoteFinder (note-finder.ts): import this in a worker entry and call serveNoteFinder.
import { noteFinder } from './note-finder';
import type { FinderRequest, FinderResponse } from './note-finder';
import type { ScanKernel } from './scan-kernel';

export { loadScanKernel } from './scan-kernel';

/** The part of a worker's global scope this uses; a test passes a stand-in. */
export interface FinderScope {
  addEventListener(type: 'message', listener: (event: { data: FinderRequest }) => void): void;
  postMessage(message: FinderResponse): void;
}

export function serveNoteFinder(scope: FinderScope, loadKernel?: () => Promise<ScanKernel>): void {
  // Loaded once, before the first page is here.
  const kernel = loadKernel?.();
  kernel?.catch(() => undefined);
  scope.addEventListener('message', ({ data: { id, keys, page, from } }) => {
    void noteFinder(keys, kernel && (() => kernel))(page, from).then(
      (found) => scope.postMessage({ id, found }),
      // Thrown outside the promise, it reaches the page as the worker's error, and the page does the work itself.
      (error: unknown) =>
        setTimeout(() => {
          throw error;
        }),
    );
  });
}
