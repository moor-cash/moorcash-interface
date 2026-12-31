import type { Result } from './parts';

/** The app itself stops waiting for a node after this long. */
const ANSWER_MS = 5_000;

/** A node whose newest block is older than this has stopped following its chain. */
export const FRESH_MS = 3 * 60_000;

/**
 * A node turned the checker away for asking too often. Other Workers share its address, so this says nothing about how
 * the node answers people.
 */
export class TurnedAway extends Error {}

export async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(ANSWER_MS),
    ...init,
  });
  if (!response.ok) {
    // An answer nobody reads would keep one of the Worker's few connections busy.
    await response.body?.cancel();
    if (response.status === 429) throw new TurnedAway(url);
    throw new Error(`${url} answered ${response.status}`);
  }
  return response;
}

export async function rpc(node: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await ask(node, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return ((await response.json()) as { result?: unknown }).result;
}

/** Tries the nodes in the app's order, so only the first one is asked while it works. */
export async function firstThatWorks(
  nodes: readonly string[],
  works: (node: string) => Promise<boolean>,
): Promise<Result | null> {
  let failed = 0;
  for (const node of nodes) {
    try {
      if (await works(node)) return failed === 0 ? 'up' : 'backup';
      failed++;
    } catch (error) {
      if (!(error instanceof TurnedAway)) failed++;
    }
  }
  return failed === nodes.length ? 'down' : null;
}
