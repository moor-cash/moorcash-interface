import type { FullSource } from '@moor/shielded';

import { firstAnswer, isSilence, unanswered } from '../lib/keepAsking';

/** How long the spare node stands in after the main one failed halfway through a scan. */
const STAND_IN_MS = 60_000;

/**
 * More of the spare node's pages than it serves one visitor in a row: Robinhood Chain's turned them away after about
 * forty requests, and a first scan of 400 pages took it a minute and more (2026-12-30).
 */
const SPARE_PAGES = 30n;
/** How long a scan of that many waits for a main node that turns requests down, which passes in a few seconds. */
const PATIENCE_MS = 12_000;
const AGAIN_MS = 1_000;
/** What the main node gets to say where the chain is, after it turned that down and the spare one is too slow. */
const SECOND_CHANCE_MS = 4_000;

/**
 * How long a scan waits for a spare node that turns requests down: a free one has a budget for each visitor, and the
 * main node may be away for longer than that takes to fill up again.
 */
const SPARE_PATIENCE_MS = 30_000;

/** Pages of the spare node from which on it pays to look first whether the main one is back: a second and more. */
const LONG_ON_SPARE = 5n;

type ScanSource = FullSource;

interface Scan {
  node: ScanSource;
  head: bigint;
  /** The first block it has yet to read. */
  from: bigint;
  /** When its node began to turn it down, until it answers again. */
  refusedAt?: number;
  /** On the spare node: the answer to that, which stays once it is yes. */
  mainIsBack?: Promise<boolean>;
}

/** Turned down by a node that is there. Without a connection, or a word from the node, waiting for it is no use. */
const isTurnedDown = (e: unknown) => navigator.onLine && unanswered(e) && !isSilence(e);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The pool's events from the main node, or from the spare one while the main is silent. Two nodes can be some blocks
 * apart, and a scan that took the head from one and the logs from the other could save blocks as read with a payment
 * missing. So the head, which every scan asks for first, picks the node, and the whole scan stays with it. The spare
 * node serves few blocks a request, so a long scan is the main one's for as long as that has only turned some requests
 * down, and one that the spare node turns down in its turn ends as soon as the main one serves logs again. `onAnswer`
 * hears of every head read.
 */
export function steadySource(
  main: ScanSource,
  spare: ScanSource | null,
  onAnswer?: () => void,
): ScanSource & { onSpare: () => boolean } {
  let scan: Scan = { node: main, head: 0n, from: 0n };
  let mainFailedAt = -Infinity;

  const tooMuchForSpare = (blocks: bigint) =>
    spare !== null && main.pageSize > spare.pageSize && blocks > SPARE_PAGES * spare.pageSize;

  /** Whether to ask its node again for something this scan has not read yet, `left` blocks before its head. */
  const waitsFor = (of: Scan, left: bigint, e: unknown) => {
    const isOnSpare = of.node === spare;
    if (of !== scan || !navigator.onLine || !unanswered(e)) return false;
    if (!isOnSpare && (!tooMuchForSpare(left) || isSilence(e))) return false;
    of.refusedAt ??= performance.now();
    return performance.now() - of.refusedAt < (isOnSpare ? SPARE_PATIENCE_MS : PATIENCE_MS);
  };

  const servesLogs = (node: ScanSource, block: bigint) =>
    node.events(block, block).then(
      () => true,
      () => false,
    );

  /** Whether the main node serves logs again, asked once for however many are waiting. */
  const isMainBack = (of: Scan, block: bigint) =>
    (of.mainIsBack ??= servesLogs(main, block).then((serves) => {
      if (!serves) delete of.mainIsBack;
      return serves;
    }));

  const read = async <T>(
    from: bigint,
    ask: (node: ScanSource) => Promise<T>,
    missCounts = true,
  ): Promise<T> => {
    const of = scan;
    for (;;) {
      try {
        const answer = await ask(of.node);
        delete of.refusedAt;
        return answer;
      } catch (e) {
        if (!waitsFor(of, of.head - from, e)) {
          if (missCounts) mainFailedAt = of.node === main ? performance.now() : -Infinity;
          throw e;
        }
        const pause = sleep(AGAIN_MS);
        const isOver =
          of.node === spare && Promise.race([isMainBack(of, from), pause.then(() => false)]);
        if (await isOver) {
          mainFailedAt = -Infinity;
          throw e;
        }
        await pause;
      }
    }
  };

  const isMainOut = () => performance.now() - mainFailedAt < STAND_IN_MS;
  const headOf = async (node: ScanSource) => ({ node, head: await node.latestBlock() });

  let takenBackAt = -Infinity;
  /** Once in a while only: a node can serve one block and still fail the scan. */
  const takesMainBack = async (block: bigint) => {
    if (performance.now() - takenBackAt < STAND_IN_MS) return false;
    const giveUp = sleep(AGAIN_MS).then(() => false);
    if (!(await Promise.race([servesLogs(main, block), giveUp]))) return false;
    takenBackAt = performance.now();
    mainFailedAt = -Infinity;
    return true;
  };

  return {
    async latestBlock(from) {
      const order = !spare ? [main] : isMainOut() ? [spare, main] : [main, spare];
      let turnedDown = false;
      const asks = order.map(
        (node) => () =>
          headOf(node).catch((e: unknown) => {
            turnedDown ||= node === main && isTurnedDown(e);
            throw e;
          }),
      );
      let first = await firstAnswer(asks);
      if (turnedDown && from !== undefined && tooMuchForSpare(first.head - from)) {
        const { node, head } = first;
        first = await firstAnswer(
          [() => headOf(main), () => Promise.resolve({ node, head })],
          SECOND_CHANCE_MS,
        );
      }
      const { node, head } = first;
      const isLong = from !== undefined && head - from > LONG_ON_SPARE * node.pageSize;
      if (node === spare && isMainOut() && isLong && (await takesMainBack(from)))
        first = await headOf(main).catch(() => ({ node, head }));
      scan = { ...first, from: from ?? first.head };
      onAnswer?.();
      return first.head;
    },
    events: (fromBlock, toBlock) => read(fromBlock, (node) => node.events(fromBlock, toBlock)),
    // What a scan has read counts only once this is answered.
    isKnownRoot: (root) => read(scan.from, (node) => node.isKnownRoot(root)),
    // A node that has dropped old state still serves its logs, so a miss here does not count against it.
    leafCount: (block) => read(scan.from, (node) => node.leafCount(block), false),
    leavesNow: async () => (spare && isMainOut() ? spare : main).leavesNow?.(),
    get pageSize() {
      return scan.node.pageSize;
    },
    onSpare: () => scan.node === spare,
  };
}
