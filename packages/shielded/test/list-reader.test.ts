import { beforeAll, describe, expect, it } from 'vitest';

import { TransactionBuilder, deriveShieldedKeys } from '../src/index';
import type { ScannerOptions, ShieldedKeys } from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import { readGroup } from '../src/pool-list';
import { USDC, chain, poolContext, quickFinder, stubProver, usdcAsset } from './fake-chain';
import {
  List,
  LongChain,
  alice,
  bob,
  busyPool,
  byList,
  carol,
  dave,
  inFull,
  listOptions,
  scan,
  story,
  to,
  tryList,
} from './long-chain';

// Thousands of leaves are hashed in JavaScript to make the pool.
describe('reading by the short list', { timeout: 60_000 }, () => {
  let source: LongChain;
  let list: List;
  beforeAll(async () => {
    source = await busyPool();
    list = await List.of(source);
    expect(list.blobs).toHaveLength(5);
  }, 60_000);

  it.each([
    ['who did all of it', alice],
    ['who was paid', bob],
    ['who was paid twice', carol],
    ['who has nothing here', dave],
  ])('comes to what reading everything does, for one %s', async (_, keys) => {
    const { scanner, result } = await byList(source, keys, list);
    const full = await inFull(source, keys);
    expect(story(scanner)).toEqual(full);
    expect(result.found.map(({ position }) => position)).toEqual(
      full.notes.map(({ position }) => position),
    );
    expect(result.sent).toEqual(full.sent);
    expect(list.asked.at(-1)).not.toBe('head');
  });

  const groupsRead = async (
    keys: ShieldedKeys,
    from: List = list,
    options: Partial<ScannerOptions> = {},
  ) => {
    const blocksOf = (blob: Uint8Array) => {
      const { firstBlock, lastBlock } = readGroup(blob);
      return [firstBlock, lastBlock] as [bigint, bigint];
    };
    source.requests.length = 0;
    const { scanner } = await byList(source, keys, from, options);
    const groups = source.requests
      .map((r) => list.blobs.findIndex((b) => blocksOf(b).every((block, i) => block === r[i])))
      .filter((group) => group >= 0);
    return { groups, scanner };
  };

  /** The same list from a server that takes a moment for each file. */
  const slowly = () =>
    Object.assign(Object.create(list) as List, {
      groups: async (first: number, count: number) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return list.groups(first, count);
      },
    });

  it('reads the groups of the account with a few others, the same ones on each device', async () => {
    const { groups } = await groupsRead(bob);
    expect(groups).toContain(1);
    expect(groups).toHaveLength(3);
    expect((await groupsRead(bob)).groups).toEqual(groups);
    expect((await groupsRead(dave)).groups).toHaveLength(2);
  });

  it('takes others for each account, so that they are not known for what they are', async () => {
    const nothingHere = [21, 22, 23, 24, 25].map((seed) =>
      deriveShieldedKeys(new Uint8Array(64).fill(seed), chain),
    );
    const read: string[] = [];
    for (const keys of nothingHere) read.push((await groupsRead(keys)).groups.join());
    expect(new Set(read).size).toBeGreaterThan(2);
  });

  it('asks for them in their order, so that the first is not the one of the account', async () => {
    for (const keys of [alice, bob, carol]) {
      const { groups } = await groupsRead(keys, slowly());
      expect(groups).toEqual(groups.toSorted((a, b) => a - b));
    }
    list.asked.length = 0;
    await groupsRead(bob);
    expect(list.asked.filter((what) => what.startsWith('groups'))).toHaveLength(1);
  });

  it('asks for none before it has the list’s part of each', async () => {
    const early = new LongChain();
    const end = source.log[Math.floor(source.log.length * 0.7)]!.blockNumber;
    early.adopt(source.log.filter((e) => e.blockNumber <= end));
    source.remember(early.tree.root);
    const { store } = await byList(early, bob, await List.of(early));
    const { notes, ...state } = (await store.load())!;
    // The way of this one is gone, and its group is one that the search does not come by any more.
    await store.replace({ ...state, notes: notes.map(({ siblings: _, ...note }) => note) });
    const slow = slowly();
    const { groups, scanner } = await groupsRead(bob, slow, { store });
    expect(groups).toContain(1);
    expect(groups).toEqual(groups.toSorted((a, b) => a - b));
    expect(story(scanner)).toEqual(await inFull(source, bob));
  });

  it('leaves the account ready to spend', async () => {
    const chain = await busyPool();
    const { scanner } = await byList(chain, bob, await List.of(chain));
    const builder = new TransactionBuilder({
      ...{ keys: bob, pool: poolContext, scanner, prover: stubProver },
    });
    const root = scanner.tree.root;
    expect(await chain.isKnownRoot(root)).toBe(true);
    chain.include(await builder.send({ to: to(dave), token: USDC, amount: 1n }));
    await scanner.sync();
    expect(scanner.balance(usdcAsset)).toBe(2_499_999_999n);
    expect(scanner.sent()).toHaveLength(1);
  });

  it('uses the list where more is missing than it is worth telling a node about', async () => {
    const worth = (await listOptions(bob, list, 5 * GROUP_LEAVES)).list;
    list.asked.length = 0;
    const { scanner, used } = await tryList(source, bob, list, { list: worth });
    expect(used).toBeUndefined();
    // The server hears nothing of a device that does without it.
    expect(list.asked).toEqual([]);
    expect(scanner.balance(usdcAsset)).toBe(2_500_000_000n);
  });

  it('goes by what was read ahead of the scan', async () => {
    const worth = (await listOptions(bob, list, 2 * GROUP_LEAVES)).list;
    const leaves = 5 * GROUP_LEAVES;
    const nothing = { firstPaid: undefined, packed: [], forget: () => {}, forgetRead: () => {} };
    for (const [held, used] of [
      [3 * GROUP_LEAVES, false],
      [3 * GROUP_LEAVES - 1, true],
    ] as const) {
      list.asked.length = 0;
      await tryList(source, bob, list, { list: worth, ahead: { ...nothing, leaves, held } });
      expect(list.asked.length > 0).toBe(used);
    }
  });

  it('goes on from what a device has read, wherever that ends', async () => {
    const all = source.log.slice();
    for (const [name, keys] of [
      ['alice', alice],
      ['carol', carol],
    ] as const) {
      const full = await inFull(source, keys);
      for (const until of [0.13, 0.31, 0.62, 0.7]) {
        const early = new LongChain();
        const end = all[Math.floor(all.length * until)]!.blockNumber;
        early.adopt(all.filter((e) => e.blockNumber <= end));
        source.remember(early.tree.root);
        const { store } = await scan(early, keys, { findNotes: quickFinder(keys) });
        list.asked.length = 0;
        const { scanner } = await byList(source, keys, list, { store });
        expect(list.asked.length, name).toBeGreaterThan(1);
        expect(story(scanner)).toEqual(full);
        expect(story((await byList(source, keys, list, { store })).scanner)).toEqual(full);
      }
    }
  });
});
