import { describe, expect, it } from 'vitest';

import { MemoryStore, Scanner, deriveShieldedKeys, packEvents, unpackEvents } from '../src/index';
import type { PackedHistory, PoolEvent, PoolEventSource } from '../src/index';
import { readAheadSource } from '../src/read-ahead';
import { FakeChain, chain, domain, usdcAsset } from './fake-chain';

/** How many times `act` has to wait for the node, when everything it asks at the same time counts as one wait. */
async function waits(node: { before: () => Promise<void> }, act: () => Promise<unknown>) {
  let held: (() => void)[] = [];
  node.before = () => new Promise((resolve) => held.push(resolve));
  let done = false;
  const acting = act().finally(() => (done = true));
  let count = 0;
  while (!done) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (held.length === 0) continue;
    // Whatever is asked along with these gets its chance to be.
    await new Promise((resolve) => setTimeout(resolve, 5));
    count++;
    const now = held;
    held = [];
    now.forEach((answer) => answer());
  }
  await acting;
  node.before = () => Promise.resolve();
  return count;
}

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const START = 5n;
const SETTLED_AFTER = 20n;

/** A pool with a payment to Alice every ten blocks, and everything asked of the node behind it. */
function setup({ payments = 6, pageSize = 100n, keep, packed }: Setup = {}) {
  const pool = new FakeChain();
  const pay = () => {
    pool.block += 9n;
    pool.fund(alice, [[1n, usdcAsset]]);
  };
  for (let i = 0; i < payments; i++) pay();
  pool.block += 30n;

  const asked = { heads: 0, logs: [] as [bigint, bigint][], counts: [] as bigint[], roots: 0 };
  /** Stands between a question and its answer, so a test can hold the node back or make it fail. */
  const node = {
    before: () => Promise.resolve(),
    logs: (events: PoolEvent[]) => events,
    count: (leaves: number) => Promise.resolve(leaves),
    knowsRoot: (known: boolean) => known,
  };
  const source: Required<PoolEventSource> = {
    latestBlock: async () => {
      asked.heads++;
      await node.before();
      return pool.latestBlock();
    },
    events: async (from, to) => {
      asked.logs.push([from, to]);
      await node.before();
      return node.logs(await pool.events(from, to));
    },
    isKnownRoot: async (root) => {
      asked.roots++;
      await node.before();
      return node.knowsRoot(await pool.isKnownRoot(root));
    },
    leafCount: async (block) => {
      asked.counts.push(block);
      await node.before();
      const leaves = pool.log.filter((e) => e.type === 'commitment' && e.blockNumber <= block);
      return node.count(leaves.length);
    },
    pageSize,
  };
  const ahead = readAheadSource(source, {
    startBlock: START,
    saveEvery: 10n,
    settledAfter: SETTLED_AFTER,
    ...(keep !== undefined && { keep }),
    ...(packed && { packed: packed(pool) }),
  });
  const forgetAsked = () => Object.assign(asked, { heads: 0, logs: [], counts: [], roots: 0 });
  const open = ({ settledAfter = SETTLED_AFTER } = {}) =>
    Scanner.open({
      keys: alice,
      domain,
      source: ahead,
      store: new MemoryStore(),
      startBlock: START,
      saveEvery: 50n,
      confirmations: 2n,
      settledAfter,
      ahead,
    });
  return { pool, pay, node, asked, forgetAsked, ahead, open };
}
type Setup = {
  payments?: number;
  pageSize?: bigint;
  keep?: number;
  packed?: (pool: FakeChain) => PackedHistory;
};

describe('packed events', () => {
  it('come out as they went in', async () => {
    const { pool } = setup();
    const events = await pool.events(0n, 1_000n);
    expect(events.some((e) => e.type === 'commitment')).toBe(true);
    expect(unpackEvents(packEvents(events))).toEqual(events);
  });

  it('are refused when the text is something else', () => {
    expect(() => unpackEvents('<!doctype html>')).toThrow();
    expect(() => unpackEvents('{}')).toThrow('not a packed history');
  });
});

describe('a history that comes with the app', () => {
  /** The pool of `setup` with its first four payments packed. */
  const packedSetup = (change: (events: PoolEvent[]) => PoolEvent[] = (e) => e) => {
    const to = START + 45n;
    const loads: bigint[] = [];
    const made = setup({
      packed: (pool) => ({
        to,
        leaves: pool.log.filter((e) => e.type === 'commitment' && e.blockNumber <= to).length,
        load: async (from) => {
          loads.push(from);
          return change(await pool.events(from, to));
        },
      }),
    });
    return { ...made, to, loads };
  };

  it('leaves the node only what came after it', async () => {
    const { pool, asked, open, to, loads } = packedSetup();
    const scanner = await open();
    await scanner.sync();
    expect(scanner.balance(usdcAsset)).toBe(6n);
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(loads).toHaveLength(1);
    expect(asked.logs.length).toBeGreaterThan(0);
    expect(asked.logs.every(([from]) => from > to)).toBe(true);
    expect(asked.counts.every((block) => block > to)).toBe(true);
  });

  it('is read along with the rest before the scan', async () => {
    const { pool, asked, forgetAsked, ahead, open, to, loads } = packedSetup();
    await ahead.readAhead();
    expect(asked.logs.every(([from]) => from > to)).toBe(true);
    forgetAsked();
    const scanner = await open();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(asked.logs.every(([from]) => from > pool.block - SETTLED_AFTER)).toBe(true);
    expect(loads).toHaveLength(1);
  });

  it('stands as it is when the node is behind it', async () => {
    const { pool, ahead, asked, to } = packedSetup();
    pool.block = to + 5n;
    await ahead.readAhead();
    expect(asked.logs).toEqual([]);
    const events = await ahead.events(START, to);
    expect(events).toEqual(await pool.events(START, to));
  });

  it('is not loaded for a scan that is past it', async () => {
    const { ahead, to, loads } = packedSetup();
    await ahead.latestBlock(to + 1n);
    await ahead.events(to + 1n, to + 5n);
    expect(loads).toEqual([]);
  });

  it.each([
    [
      'cannot be loaded',
      () => {
        throw new Error('404');
      },
    ],
    ['is short of a payment', (events: PoolEvent[]) => events.slice(8)],
  ])('gives way to the node when it %s', async (_why, change) => {
    const { pool, open, asked } = packedSetup(change);
    const scanner = await open();
    await scanner.sync();
    expect(scanner.balance(usdcAsset)).toBe(6n);
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(asked.logs.some(([from]) => from < START + 45n)).toBe(true);
  });

  it('gives way to the node when the pool never had what it says', async () => {
    const { pool, open } = packedSetup((events) =>
      events.map((e, i) => (i === 4 && e.type === 'commitment' ? { ...e, commitment: 1n } : e)),
    );
    const scanner = await open();
    await scanner.sync();
    expect(scanner.balance(usdcAsset)).toBe(6n);
    expect(scanner.tree.root).toBe(pool.tree.root);
  });
});

describe('a history read ahead of the scan', () => {
  it('leaves the scan only what came after it', async () => {
    const { pool, pay, asked, forgetAsked, ahead, open } = setup();
    await ahead.readAhead();
    const readTo = pool.block - SETTLED_AFTER;
    forgetAsked();
    pay();
    pool.block += 5n;

    const scanner = await open();
    await scanner.sync();
    expect(scanner.balance(usdcAsset)).toBe(7n);
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(asked.logs.length).toBeGreaterThan(0);
    expect(asked.logs.every(([from]) => from > readTo)).toBe(true);
    expect(asked.counts.every((block) => block > readTo)).toBe(true);
  });

  it('leaves three waits: the head, what is new, and the root it all leads to', async () => {
    const { pool, node, ahead, open } = setup();
    await ahead.readAhead();
    pool.block += 5n;
    const scanner = await open();
    expect(await waits(node, () => scanner.sync())).toBe(3);
    expect(scanner.tree.root).toBe(pool.tree.root);
    // Nothing new: the head, then the logs and the count together.
    pool.block += 5n;
    expect(await waits(node, () => scanner.sync())).toBe(2);
  });

  it('counts the leaves after a long read, not before it', async () => {
    const { pool, asked, open } = setup({ payments: 40, pageSize: 10n });
    const scanner = await open();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
    const last = pool.block - 2n;
    // Once to see that the pool was ever paid into, and once when all was read.
    expect(asked.counts.filter((block) => block === last)).toHaveLength(2);
    expect(asked.counts.at(-1)).toBe(last);
  });

  it('leaves out the blocks the chain can still change', async () => {
    const { pool, asked, ahead } = setup();
    await ahead.readAhead();
    expect(asked.logs.every(([, to]) => to <= pool.block - SETTLED_AFTER)).toBe(true);
  });

  it('starts next to the first payment', async () => {
    const { pool, pay, asked, ahead } = setup({ payments: 0 });
    pool.block = 100_000n;
    pay();
    pool.block += 30n;
    await ahead.readAhead();
    expect(asked.logs[0]![0]).toBeGreaterThan(99_900n);
  });

  it('reads no logs of a pool nobody has paid into', async () => {
    const { asked, ahead, open } = setup({ payments: 0 });
    await ahead.readAhead();
    const scanner = await open();
    await scanner.sync();
    expect(asked.logs).toEqual([]);
  });

  it('makes a scan that comes early wait for it, not ask again', async () => {
    const { pool, node, asked, ahead, open } = setup();
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    node.before = () => (asked.logs.length > 0 ? held : Promise.resolve());
    const aMoment = () => new Promise((resolve) => setTimeout(resolve, 10));
    const reading = ahead.readAhead();
    await aMoment();
    const readTo = pool.block - SETTLED_AFTER;
    const before = structuredClone(asked);
    expect(before.logs).not.toEqual([]);

    const opening = open();
    const scan = opening.then((scanner) => scanner.sync());
    await aMoment();
    expect(asked).toEqual(before);
    answer();
    await Promise.all([reading, scan]);
    expect((await opening).tree.root).toBe(pool.tree.root);
    expect(asked.logs.slice(before.logs.length).every(([from]) => from > readTo)).toBe(true);
  });

  it('never asks for more blocks at once than the node serves, and checks the old ones together', async () => {
    const { pool, asked, forgetAsked, ahead, open } = setup({ payments: 40, pageSize: 10n });
    await ahead.readAhead();
    forgetAsked();
    pool.block += 95n;
    const scanner = await open();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(asked.logs.every(([from, to]) => to - from < 10n)).toBe(true);
    expect(asked.roots).toBeLessThan(4);
  });

  it('keeps nothing of an answer that came back short', async () => {
    const { pool, node, asked, forgetAsked, ahead, open } = setup();
    node.logs = (events) => events.slice(0, -8);
    await ahead.readAhead();
    node.logs = (events) => events;
    forgetAsked();
    const scanner = await open();
    await scanner.sync();
    expect(scanner.balance(usdcAsset)).toBe(6n);
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(asked.logs[0]![0]).toBeLessThan(pool.block - SETTLED_AFTER);
  });

  it('reads nothing it could not check', async () => {
    const { pool, node, asked, ahead, open } = setup();
    const { count } = node;
    node.count = () => Promise.reject(new Error('state is not available'));
    await ahead.readAhead();
    expect(asked.logs).toEqual([]);
    node.count = count;
    const scanner = await open();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
  });

  it('leaves a pool too large to hold to the scan', async () => {
    const { pool, asked, ahead, open } = setup({ payments: 40, keep: 100 });
    await ahead.readAhead();
    expect(asked.logs).toEqual([]);
    const scanner = await open();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
  });

  it('leaves everything to the scan when the node does not answer', async () => {
    const { pool, node, ahead, open } = setup();
    node.before = () => Promise.reject(new Error('offline'));
    await expect(ahead.readAhead()).rejects.toThrow('offline');
    node.before = () => Promise.resolve();
    const scanner = await open();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
  });

  it('asks the node again once the pool does not know where the history leads', async () => {
    const { pool, node, asked, forgetAsked, ahead, open } = setup();
    await ahead.readAhead();
    forgetAsked();
    let refused = false;
    node.knowsRoot = (known) => {
      if (refused) return known;
      refused = true;
      return false;
    };
    const scanner = await open();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(asked.logs.some(([from]) => from < pool.block - SETTLED_AFTER)).toBe(true);
  });

  it('is let go of by a scan that gives up on it too', async () => {
    const { pool, node, asked, forgetAsked, ahead, open } = setup();
    await ahead.readAhead();
    const { knowsRoot } = node;
    node.knowsRoot = () => false;
    // Nothing held back, so nothing is worth a second try to this scan.
    const scanner = await open({ settledAfter: 0n });
    await expect(scanner.sync()).rejects.toThrow('not a root the pool has had');
    node.knowsRoot = knowsRoot;
    forgetAsked();
    await scanner.sync();
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(asked.logs.some(([from]) => from < pool.block - SETTLED_AFTER)).toBe(true);
  });

  it('answers from the node once it is let go', async () => {
    const { pool, asked, forgetAsked, ahead } = setup();
    await ahead.readAhead();
    ahead.forget();
    forgetAsked();
    const events = await ahead.events(START, pool.block);
    expect(events).toHaveLength(pool.log.length);
    expect(asked.logs).not.toEqual([]);
    expect(ahead.pageSize).toBe(100n);
  });
});
