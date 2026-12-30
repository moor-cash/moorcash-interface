import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { deriveShieldedKeys, encodeAddress, newPaymentAddress } from '../src/index';
import type { PoolEvent, PreparedTransaction, ShieldedKeys } from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import {
  GROUP_HEADER_BYTES,
  GroupBuilder,
  ROW_COUNT_AT,
  listDigest,
  piecesOf,
  readGroup,
  readOpenGroup,
} from '../src/pool-list';
import { DAI, FakeChain, USDC, accountOn, chain, usdcAsset } from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
const to = (keys: ShieldedKeys) => encodeAddress(newPaymentAddress(keys));

/** `count` transactions of five or six leaves each, as short as the list can tell from the real thing. */
function madeUp(leafCounts: readonly number[], firstLeaf = 0, firstBlock = 1n): PoolEvent[] {
  let leafIndex = firstLeaf;
  return leafCounts.flatMap((leaves, i) => {
    const at = { blockNumber: firstBlock + BigInt(i) };
    let logIndex = 0;
    const events: PoolEvent[] = [0, 1, 2].map((n) => ({
      ...{ ...at, type: 'nullifier', logIndex: logIndex++ },
      nullifier: BigInt(1_000 * i + n),
    }));
    for (let slot = 0; slot < leaves; slot++) {
      const ciphertext = new Uint8Array(348).fill(slot + 1);
      const output = { ...at, logIndex: logIndex++, leafIndex: leafIndex++, commitment: 1n };
      events.push(
        slot === 5
          ? { ...output, ciphertext, type: 'surplus', value: 1n, assetId: 1n }
          : { ...output, ciphertext, type: 'commitment' },
      );
    }
    return events;
  });
}

function build(events: readonly PoolEvent[]) {
  const builder = new GroupBuilder();
  return { done: builder.add(events), builder };
}

describe('the short list', () => {
  it('has a row for each transaction, as short as its marks allow', async () => {
    const { builder, source } = await accountOn(new FakeChain(), alice);
    const sent: PreparedTransaction[] = [];
    const include = (tx: PreparedTransaction) => (sent.push(tx), source.include(tx));
    include(await builder.deposit({ token: USDC, amount: 1_000_000n }));
    include(
      await builder.sendMany({
        ...{ token: USDC, payments: [bob, bob].map((k) => ({ to: to(k), amount: 3n })) },
      }),
    );
    const list = new GroupBuilder();
    list.add(source.log);
    const { rows } = readOpenGroup(list.open);
    expect(rows.map(({ kind }) => kind)).toEqual(['unmarked', 'own', 'wide']);
    expect(rows.map(({ firstLeaf }) => firstLeaf)).toEqual([0, 5, 10]);
    expect(rows.map(({ bytes }) => bytes.length)).toEqual([1 + 170, 1 + 12, 1 + 152]);
  });

  it('says that a transaction has a sixth output', async () => {
    const { builder, source } = await accountOn(new FakeChain(), alice);
    const tx = await builder.swap({
      ...{ tokenIn: USDC, tokenOut: DAI, amount: 1_000n, minOut: 500n },
      route: { fees: [500] },
    });
    source.include(tx);
    source.fund(bob, [[1n, usdcAsset]]);
    const list = new GroupBuilder();
    list.add(source.log);
    expect(readOpenGroup(list.open).rows.map(({ firstLeaf }) => firstLeaf)).toEqual([0, 5, 11]);
  });

  it('cuts groups where 1,024 leaves are full, with the transaction that fills them', () => {
    const counts = Array.from({ length: 450 }, (_, i) => (i % 7 === 0 ? 6 : 5));
    const events = madeUp(counts);
    const { done } = build(events);
    expect(done).toHaveLength(2);
    let leaf = 0;
    const starts = counts.map((n) => (leaf += n) - n);
    done.forEach((blob, g) => {
      const group = readGroup(blob);
      const inside = starts.filter((at) => Math.floor(at / GROUP_LEAVES) === g);
      expect(group.rows.map((row) => row.firstLeaf + g * GROUP_LEAVES)).toEqual(inside);
      expect(group.offset).toBe(inside[0]! - g * GROUP_LEAVES);
      const touching = starts.flatMap((at, i) =>
        at < (g + 1) * GROUP_LEAVES && at + counts[i]! > g * GROUP_LEAVES ? [BigInt(i + 1)] : [],
      );
      expect([group.firstBlock, group.lastBlock]).toEqual([touching[0], touching.at(-1)]);
    });
  });

  it('comes out the same however the blocks are handed over, and from where it was left', () => {
    const events = madeUp(Array.from({ length: 650 }, (_, i) => (i % 3 === 0 ? 6 : 5)));
    const account = '0x1111111111111111111111111111111111111111';
    // Payouts right before and right after the transaction that fills the first group, and between two blocks.
    const filling = events.findIndex((e) => 'leafIndex' in e && e.leafIndex === GROUP_LEAVES - 1);
    const block = events[filling]!.blockNumber;
    const payout = (logIndex: number, blockNumber = block): PoolEvent => ({
      ...{ type: 'settled', account, logIndex, blockNumber },
    });
    const of = (n: bigint) => events.filter((e) => e.blockNumber === n);
    const blocks = [
      ...Array.from({ length: Number(block) - 1 }, (_, i) => of(BigInt(i + 1))),
      [payout(-1), ...of(block), payout(99)],
      [payout(0, block + 1n), ...of(block + 1n)],
      ...Array.from({ length: 650 - Number(block) - 1 }, (_, i) => of(block + BigInt(i + 2))),
    ];
    const whole = build(blocks.flat());
    let builder = new GroupBuilder();
    const parts = blocks.flatMap((some) => {
      const done = builder.add(some);
      builder = new GroupBuilder(builder.index, builder.open);
      return done;
    });
    expect(parts).toEqual(whole.done);
    expect(builder.open).toEqual(whole.builder.open);
    const passedOn = whole.done.map(
      (blob) => readGroup(blob).rows.filter(({ kind }) => kind === 'passedOn').length,
    );
    expect(passedOn).toEqual([1, 2, 0]);
  });

  it('says where a group begins that opens with a payout', () => {
    // 1,024 leaves to the last one.
    const counts = [6, 6, 6, 6, ...Array.from({ length: 200 }, () => 5)];
    const list = new GroupBuilder();
    expect(list.add(madeUp(counts))).toHaveLength(1);
    const account = '0x1111111111111111111111111111111111111111';
    list.add([{ type: 'settled', account, logIndex: 0, blockNumber: 300n }]);
    list.add(madeUp([5], GROUP_LEAVES, 400n));
    expect(readOpenGroup(list.open)).toMatchObject({
      offset: 0,
      firstBlock: 300n,
      lastBlock: 400n,
    });
  });

  it('answers for all its transactions put into the pool', () => {
    const counts = Array.from({ length: 210 }, (_, i) => (i % 9 === 0 ? 6 : 5));
    const events = madeUp(counts);
    const [group] = build(events).done;
    const at = (n: number) => events.findIndex((e) => 'leafIndex' in e && e.leafIndex === n);
    const third = events.findIndex((e) => e.type === 'nullifier' && e.nullifier === 90_002n);
    const changed = (i: number, change: Partial<Record<string, unknown>>) =>
      build(events.map((e, j) => (j === i ? { ...e, ...change } : e))).done[0];
    const ciphertext = new Uint8Array(348).fill(3);
    ciphertext[200] = 4;
    // None of these shows in a row.
    for (const other of [
      changed(third, { nullifier: 9n }),
      changed(at(701), { commitment: 9n }),
      changed(at(2), { ciphertext }),
      changed(at(5), { value: 9n }),
      changed(at(5), { assetId: 9n }),
    ]) {
      expect(other!.subarray(51)).toEqual(group!.subarray(51));
      expect(other).not.toEqual(group);
    }
  });

  it('says so in a way anyone can work out from the log', () => {
    const list = new GroupBuilder();
    const events = madeUp([6, 5]);
    list.add(events);
    const word = (n: bigint | number) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
    let contents = Buffer.alloc(32);
    for (const block of [1n, 2n]) {
      const hash = createHash('sha256').update(contents);
      for (const e of events.filter(({ blockNumber }) => blockNumber === block)) {
        if (e.type === 'nullifier') hash.update(word(e.nullifier));
        if (e.type !== 'commitment' && e.type !== 'surplus') continue;
        hash.update(word(e.commitment));
        if (e.type === 'surplus') hash.update(word(e.value)).update(word(e.assetId));
        hash.update(word(e.ciphertext.length)).update(e.ciphertext);
      }
      contents = hash.digest();
    }
    expect(Buffer.from(list.open.subarray(19, 51))).toEqual(contents);
  });

  it('goes on from any leaf', () => {
    const events = madeUp(Array.from({ length: 650 }, (_, i) => (i % 5 === 0 ? 6 : 5)));
    const { done } = build(events);
    const from = events.filter((e) => e.blockNumber >= readGroup(done[1]!).firstBlock);
    const first = from.find((e) => 'leafIndex' in e) as { leafIndex: number };
    expect(first.leafIndex).toBeLessThan(GROUP_LEAVES);
    const list = GroupBuilder.from(first.leafIndex);
    expect(list.index).toBe(0);
    expect(list.add(from).slice(1)).toEqual(done.slice(1));
  });

  it('leaves out payouts when somebody makes thousands of them', () => {
    const account = '0x1111111111111111111111111111111111111111';
    const payout: PoolEvent = { type: 'settled', account, logIndex: 0, blockNumber: 1n };
    let list = new GroupBuilder();
    list.add(Array.from({ length: 3_000 }, () => payout));
    list = new GroupBuilder(list.index, list.open);
    list.add(Array.from({ length: 3_000 }, () => payout));
    expect(readOpenGroup(list.open).rows).toHaveLength(4_096);
    const [full] = list.add(madeUp(Array.from({ length: 210 }, () => 5)));
    expect(readGroup(full!).rows).toHaveLength(4_096 + 205);
    list.add([payout]);
    expect(readOpenGroup(list.open).rows).toHaveLength(6);
  });

  it('refuses a log with a hole in it', () => {
    const events = madeUp([5, 5, 5]);
    const without = (from: number, to: number) => events.filter((_, i) => i < from || i >= to);
    expect(() => new GroupBuilder().add(without(8, 16))).toThrow(/leaf 5 is missing/);
    expect(() => new GroupBuilder().add(without(3, 4))).toThrow();
    expect(() => new GroupBuilder().add(without(0, 1))).toThrow(/no row for/);
    expect(() => new GroupBuilder().add(events.slice(0, 18))).toThrow(/ends inside/);
  });

  it('gives a digest of any number of groups, which says how the list began', async () => {
    const { done } = build(madeUp(Array.from({ length: 4_200 }, () => 5)));
    expect(done).toHaveLength(20);
    const pieces = await piecesOf(done);
    expect(pieces).toHaveLength(2);
    expect((await piecesOf(done.slice(0, 16)))[0]).toEqual(pieces[0]);
    const digest = await listDigest(pieces);
    const other = done.map((blob) => blob.slice());
    other[17]![40]! ^= 1;
    expect(await listDigest(await piecesOf(other))).not.toEqual(digest);
    expect(await listDigest(await piecesOf(done.slice(0, 19)))).not.toEqual(digest);
  });

  it('refuses a group whose rows do not fill it', () => {
    const [blob] = build(madeUp(Array.from({ length: 210 }, () => 5))).done;
    expect(readGroup(blob!).rows).toHaveLength(205);
    const short = blob!.slice(0, -171);
    new DataView(short.buffer).setUint16(ROW_COUNT_AT, 204, true);
    expect(() => readGroup(short)).toThrow(/does not fill/);
    expect(() => readGroup(blob!.slice(0, -1))).toThrow();
    const longer = blob!.slice();
    // A row that says it has a sixth leaf.
    longer[GROUP_HEADER_BYTES]! |= 0x80;
    expect(readGroup(longer).rows.at(-1)!.firstLeaf).toBe(1_021);
    longer[GROUP_HEADER_BYTES + 171]! |= 0x80;
    longer[GROUP_HEADER_BYTES + 2 * 171]! |= 0x80;
    longer[GROUP_HEADER_BYTES + 3 * 171]! |= 0x80;
    expect(() => readGroup(longer)).toThrow(/does not fill/);
  });
});
