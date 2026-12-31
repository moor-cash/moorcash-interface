import { describe, expect, it } from 'vitest';

import { HALF_FULL, HASHES, LOOK_AGAIN_MS, MOST_ROUNDS, SENDS_A_ROUND, keep } from '../src/keep';
import type { Tree } from '../src/keep';

/** A tree that takes in one note, or does one part of a root, for every payment that reaches it. */
class Chain {
  sent: number[] = [];
  waits: number[] = [];
  reads = 0;
  stands = false;
  /** What somebody else does to the tree while the keeper waits. */
  meanwhile: () => void = () => undefined;

  constructor(readonly tree: Tree) {}

  readonly keeper = {
    read: () => {
      this.reads++;
      return Promise.resolve({ ...this.tree });
    },
    send: (count: number) => {
      this.sent.push(count);
      if (this.stands) return Promise.resolve();
      for (let i = 0; i < count; i++) this.step();
      return Promise.resolve();
    },
    sleep: (ms: number) => {
      this.waits.push(ms);
      this.meanwhile();
      return Promise.resolve();
    },
  };

  private step() {
    const { tree } = this;
    if (tree.inserted < tree.queued) {
      tree.inserted =
        tree.inserted + BigInt(HASHES) > tree.queued ? tree.queued : tree.inserted + BigInt(HASHES);
    } else if (tree.rootLeaves < tree.queued) {
      tree.rootLeaves = tree.queued;
      tree.rootCount++;
    }
  }
}

const at = (queued: bigint, done: bigint): Tree => ({
  inserted: done,
  queued,
  rootLeaves: done,
  rootCount: 3n,
});

describe('keep', () => {
  it('sends nothing when no note waits', async () => {
    const chain = new Chain(at(40n, 40n));
    expect(await keep(chain.keeper)).toBe('nothing waits');
    expect(chain.sent).toEqual([]);
    expect(chain.waits).toEqual([]);
  });

  it('leaves the tree to the relayer that is at work on it', async () => {
    const chain = new Chain(at(45n, 40n));
    chain.meanwhile = () => {
      chain.tree.inserted = 45n;
    };
    expect(await keep(chain.keeper)).toBe('somebody is at work');
    expect(chain.waits).toEqual([LOOK_AGAIN_MS]);
    expect(chain.sent).toEqual([]);
  });

  it('puts the waiting notes under a root when nobody else does', async () => {
    const chain = new Chain(at(45n, 40n));
    expect(await keep(chain.keeper)).toBe('done');
    expect(chain.tree.rootLeaves).toBe(45n);
  });

  it('starts with one payment, so a node that lies costs one fee a minute', async () => {
    const chain = new Chain(at(45n, 40n));
    chain.stands = true;
    expect(await keep(chain.keeper)).toBe('the tree does not move');
    expect(chain.sent).toEqual([1]);
  });

  it('does not wait for the relayer once more than half of the queue is full', async () => {
    const chain = new Chain(at(HALF_FULL + 1n, 0n));
    await keep(chain.keeper);
    expect(chain.waits[0]).not.toBe(LOOK_AGAIN_MS);
    expect(chain.sent.length).toBeGreaterThan(1);
  });

  it('empties a queue somebody filled up within a few minutes', async () => {
    const chain = new Chain(at(1_024n, 0n));
    let runs = 0;
    while (chain.tree.rootLeaves < 1_024n) {
      await keep(chain.keeper);
      if (++runs > 10) break;
    }
    expect(runs).toBeLessThanOrEqual(5);
  });

  it('stays within the 50 questions Cloudflare lets one run ask', async () => {
    const chain = new Chain(at(1_024n, 0n));
    expect(await keep(chain.keeper)).toBe('more is left');
    const sends = chain.sent.reduce((a, b) => a + b, 0);
    // Each round of payments asks for one blockhash.
    expect(chain.reads + sends + chain.sent.length).toBeLessThanOrEqual(45);
    expect(chain.sent).toEqual([1, ...Array<number>(MOST_ROUNDS).fill(SENDS_A_ROUND)]);
  });
});
