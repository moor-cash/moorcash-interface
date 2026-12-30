import { beforeAll, describe, expect, it } from 'vitest';

import { TransactionBuilder } from '../src/index';
import type { ShieldedKeys } from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import { readGroup } from '../src/pool-list';
import { USDC, poolContext, quickFinder, stubProver, usdcAsset } from './fake-chain';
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

  it('reads the groups of the account with a few others, the same ones on each device', async () => {
    const blocksOf = (blob: Uint8Array) => {
      const { firstBlock, lastBlock } = readGroup(blob);
      return [firstBlock, lastBlock] as [bigint, bigint];
    };
    const groupsRead = async (keys: ShieldedKeys) => {
      source.requests.length = 0;
      await byList(source, keys, list);
      return source.requests
        .map((r) => list.blobs.findIndex((b) => blocksOf(b).every((block, i) => block === r[i])))
        .filter((group) => group >= 0);
    };
    const first = await groupsRead(bob);
    expect(first).toContain(1);
    expect(first).toHaveLength(3);
    expect(await groupsRead(bob)).toEqual(first);
    expect(await groupsRead(dave)).toHaveLength(2);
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
