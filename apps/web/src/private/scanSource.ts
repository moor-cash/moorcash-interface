import type { PoolEventSource } from '@moor/shielded';

import { firstAnswer } from '../lib/keepAsking';

/** How long the spare node stands in after the main one failed halfway through a scan. */
const STAND_IN_MS = 60_000;

type ScanSource = Required<PoolEventSource>;

/**
 * The pool's events from the main node, or from the spare one while the main is silent. Two nodes can be some blocks
 * apart, and a scan that took the head from one and the logs from the other could save blocks as read with a payment
 * missing. So the head, which every scan asks for first, picks the node, and the whole scan stays with it. `onAnswer`
 * hears of every head read.
 */
export function steadySource(
  main: ScanSource,
  spare: ScanSource | null,
  onAnswer?: () => void,
): ScanSource & { onSpare: () => boolean } {
  let node = main;
  let mainFailedAt = -Infinity;
  const read = <T>(ask: (from: ScanSource) => Promise<T>) => {
    const from = node;
    return ask(from).catch((e: unknown) => {
      mainFailedAt = from === main ? Date.now() : -Infinity;
      throw e;
    });
  };
  return {
    async latestBlock() {
      const order = !spare
        ? [main]
        : Date.now() - mainFailedAt < STAND_IN_MS
          ? [spare, main]
          : [main, spare];
      const first = await firstAnswer(
        order.map((from) => async () => ({ from, head: await from.latestBlock() })),
      );
      node = first.from;
      onAnswer?.();
      return first.head;
    },
    events: (fromBlock, toBlock) => read((from) => from.events(fromBlock, toBlock)),
    isKnownRoot: (root) => read((from) => from.isKnownRoot(root)),
    // A node that has dropped old state still serves its logs, so a miss here does not count against it.
    leafCount: (block) => node.leafCount(block),
    get pageSize() {
      return node.pageSize;
    },
    onSpare: () => node === spare,
  };
}
