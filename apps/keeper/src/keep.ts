import type { TreeState } from '@moor/shielded/solana';

export type Tree = Pick<TreeState, 'inserted' | 'queued' | 'rootLeaves' | 'rootCount'>;

export interface Keeper {
  read: () => Promise<Tree>;
  /** Sends the step that hashes, this many times over. A payment that is lost is no failure: the next look tells. */
  send: (count: number) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}

/** The pool takes no more swaps from here on, and at twice as many it takes nothing at all. */
export const HALF_FULL = 512n;
/** The relayer looks more often than this, so a tree that stands as long has nobody at work on it. */
export const LOOK_AGAIN_MS = 20_000;
/** How long a payment takes to be in a block, with some to spare. */
const LANDS_MS = 6_000;
export const SENDS_A_ROUND = 10;
export const MOST_ROUNDS = 3;
/** Hashes in one payment. Nine fit in 1.4 million units, measured; one less leaves room. */
export const HASHES = 8;

export type Outcome =
  'nothing waits' | 'somebody is at work' | 'done' | 'the tree does not move' | 'more is left';

const isDone = ({ rootLeaves, queued }: Tree) => rootLeaves === queued;

/** What hashing changes. Notes that join the queue meanwhile do not count. */
const standOf = ({ inserted, rootLeaves, rootCount }: Tree) =>
  [inserted, rootLeaves, rootCount].join();

/** One look a minute at a pool's tree, and the work on it when nobody else does it. */
export async function keep({ read, send, sleep }: Keeper): Promise<Outcome> {
  let tree = await read();
  if (isDone(tree)) return 'nothing waits';

  if (tree.queued - tree.inserted <= HALF_FULL) {
    const before = standOf(tree);
    await sleep(LOOK_AGAIN_MS);
    tree = await read();
    if (isDone(tree) || standOf(tree) !== before) return 'somebody is at work';
  }

  for (let round = 0; round <= MOST_ROUNDS; round++) {
    const before = standOf(tree);
    // The first is on its own: a node that is behind, or lies, shows a tree that never moves.
    await send(round === 0 ? 1 : SENDS_A_ROUND);
    await sleep(LANDS_MS);
    tree = await read();
    if (isDone(tree)) return 'done';
    if (standOf(tree) === before) return 'the tree does not move';
  }
  return 'more is left';
}
