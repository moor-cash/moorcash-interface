import { beforeAll, describe, expect, it } from 'vitest';

import { MemoryStore } from '../src/index';
import type { PoolEvent } from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import { readGroup } from '../src/pool-list';
import type { ListedTransaction, PoolList } from '../src/transaction-list';
import {
  List,
  LongChain,
  alice,
  bob,
  busyPool,
  byList,
  inFull,
  listOptions,
  scan,
  story,
  tryList,
} from './long-chain';

/** A chain whose nodes return a transaction by its hash, and search for the others at great length. */
class NamedChain extends LongChain {
  /** The stretches somebody named, and those that had to be searched. */
  readonly named: [bigint, bigint][] = [];
  readonly searched: [bigint, bigint][] = [];
  newest: PoolList | undefined;

  static of(log: readonly PoolEvent[]): NamedChain {
    const chain = new NamedChain();
    chain.adopt(log);
    return chain;
  }

  nameTransactions(list: PoolList) {
    this.newest = list;
  }

  override async events(
    from: bigint,
    to: bigint,
    names: readonly ListedTransaction[] | undefined = this.newest &&
    BigInt(this.newest.transactions[0]!.block) <= from
      ? this.newest.transactions
      : undefined,
  ) {
    const events = await super.events(from, to);
    (names ? this.named : this.searched).push([from, to]);
    const hashes = names && new Set(names.map(({ hash }) => hash));
    return hashes ? events.filter((event) => hashes.has(event.transactionHash!)) : events;
  }
}

// Thousands of leaves are hashed in JavaScript to make the pool.
describe('a list that says which transactions there are', { timeout: 60_000 }, () => {
  let log: PoolEvent[];
  let list: List;
  beforeAll(async () => {
    const pool = await busyPool();
    log = pool.log;
    list = await List.of(pool);
  }, 60_000);

  const isGroup = ([from, to]: [bigint, bigint], blob: Uint8Array) => {
    const { firstBlock, lastBlock } = readGroup(blob);
    return from === firstBlock && to === lastBlock;
  };
  const groupsIn = (stretches: readonly [bigint, bigint][]) =>
    stretches.map((stretch) => list.blobs.findIndex((blob) => isGroup(stretch, blob)));

  it('spares a source that knows them by name every search', async () => {
    for (const keys of [alice, bob]) {
      const source = NamedChain.of(log);
      list.asked.length = 0;
      const { scanner } = await byList(source, keys, list);
      expect(story(scanner)).toEqual(await inFull(source, keys));
      expect(source.named.length).toBeGreaterThan(2);
      expect(source.searched.slice(0, -1)).toEqual([]);
      // One file, however many groups of it are read.
      expect(list.asked.filter((what) => what.startsWith('names'))).toEqual(['names 0+5']);
      expect(list.asked.filter((what) => what === 'newest')).toHaveLength(1);
    }
  });

  it('is not asked for them by a source that searches logs', async () => {
    const source = new LongChain();
    source.adopt(log);
    list.asked.length = 0;
    await byList(source, bob, list);
    expect(list.asked.filter((what) => /names|newest/.test(what))).toEqual([]);
  });

  it('may name the wrong ones: then the group is searched, and the rest of the list still counts', async () => {
    const source = NamedChain.of(log);
    const wrong = Object.assign(await List.of(source), {
      names: async (first: number, count: number) =>
        (await list.names(first, count)).filter((_, i) => i % 50 !== 7),
    });
    const { scanner } = await byList(source, bob, wrong);
    expect(story(scanner)).toEqual(await inFull(source, bob));
    const groups = groupsIn(source.searched).filter((group) => group >= 0);
    expect(groups.length).toBeGreaterThan(1);
    expect(new Set(groups).size).toBe(groups.length);
  });

  it('may not have the newest ones', async () => {
    const source = NamedChain.of(log);
    const lacking = Object.assign(await List.of(source), {
      newest: () => Promise.reject(new Error('down')),
    });
    const { scanner } = await byList(source, bob, lacking);
    expect(source.newest).toBeUndefined();
    expect(story(scanner)).toEqual(await inFull(source, bob));
  });

  it('is asked for the newest ones alone when only those are missing', async () => {
    const early = NamedChain.of(
      log.filter(({ blockNumber }) => blockNumber <= list.newestTo - 150n),
    );
    const known = early.tree.size;
    expect(known).toBeGreaterThan(5 * GROUP_LEAVES);
    const later = () => {
      const chain = NamedChain.of(log);
      chain.remember(early.tree.root);
      chain.block += 2_000n;
      return chain;
    };
    const source = later();
    const { list: worth, findNotes } = await listOptions(bob, list, 20);
    const saved = async () =>
      (await scan(early, bob, { findNotes, store: new MemoryStore() })).store;
    const store = await saved();
    list.asked.length = 0;
    const { scanner, used } = await tryList(source, bob, list, { store, list: worth });
    expect(used).toBeUndefined();
    expect(list.asked).toEqual(['newest']);
    expect(source.newest?.transactions.at(-1)?.leaves).toBe(source.tree.size);
    expect(story(scanner)).toEqual(await inFull(source, bob));
    // Not worth a word to the server.
    list.asked.length = 0;
    const { list: more } = await listOptions(bob, list, source.tree.size - known);
    await tryList(later(), bob, list, { store: await saved(), list: more });
    expect(list.asked).toEqual([]);
  });

  it('is left alone by a pool that is smaller than one group of it', async () => {
    const small = NamedChain.of(log.filter((e) => e.blockNumber <= log[1_200]!.blockNumber));
    expect(small.tree.size).toBeLessThan(GROUP_LEAVES);
    expect(small.tree.size).toBeGreaterThan(500);
    small.block += 2_000n;
    list.asked.length = 0;
    await scan(small, bob, await listOptions(bob, list, 20));
    expect(list.asked).toEqual([]);
  });
});
