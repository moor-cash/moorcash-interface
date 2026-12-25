// The worker side of workerNoteFinder (note-finder.ts): import this in a worker entry and call serveNoteFinder(self).
import { isEncryptedTo } from './encryption';
import type { FinderRequest, FinderResponse } from './note-finder';

/** The part of a worker's global scope this uses; a test passes a stand-in. */
export interface FinderScope {
  addEventListener(type: 'message', listener: (event: { data: FinderRequest }) => void): void;
  postMessage(message: FinderResponse): void;
}

export function serveNoteFinder(scope: FinderScope): void {
  scope.addEventListener('message', ({ data: { id, ivk, ciphertexts } }) => {
    scope.postMessage({ id, found: ciphertexts.map((c) => isEncryptedTo(c, ivk)) });
  });
}
