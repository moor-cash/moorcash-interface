// The worker side of workerNoteFinder (note-finder.ts): import this in a worker entry and call serveNoteFinder.
import { noteFinder } from './note-finder';
import type { FinderRequest, FinderResponse } from './note-finder';
import { listSearch, slowKernel } from './scan-kernel';
import type { ScanKernel } from './scan-kernel';
import { doSaveWork } from './save-work';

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
  const answer = async ({ id, keys, ...task }: FinderRequest): Promise<FinderResponse> => {
    if ('page' in task) {
      const found = await noteFinder(keys, kernel && (() => kernel))(task.page, task.from);
      return { id, found };
    }
    if ('job' in task) return { id, nonce: await doSaveWork(task.job, task.bits) };
    try {
      const search = listSearch(keys, (await kernel) ?? slowKernel);
      return { id, searched: await search(task.groups, task.known) };
    } catch (error) {
      // The list's doing, not the worker's.
      if (error instanceof RangeError) return { id, misfit: error.message };
      throw error;
    }
  };
  scope.addEventListener('message', ({ data }) => {
    void answer(data).then(
      (response) => scope.postMessage(response),
      // Thrown outside the promise, it reaches the page as the worker's error, and the page does the work itself.
      (error: unknown) =>
        setTimeout(() => {
          throw error;
        }),
    );
  });
}
