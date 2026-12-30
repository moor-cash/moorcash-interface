import type { Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MemoryStore,
  NodesDisagreeError,
  Scanner,
  StoreConflictError,
  deriveShieldedKeys,
  witnessedSource,
} from '../src/index';
import type { FullSource, PoolEvent, Witness } from '../src/index';
import { FakeChain, chain, domain, usdcAsset } from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);

type Tells = (event: PoolEvent) => PoolEvent;
const right: Tells = (e) => e;
/** Leaves the owner of the payments in `block` unable to open them, and the pool's own checks none the wiser. */
const wrongAt =
  (block: bigint): Tells =>
  (e) =>
    e.type === 'commitment' && e.blockNumber === block
      ? { ...e, ciphertext: new Uint8Array(e.ciphertext.length) }
      : e;

/** Alice's scan of a pool that a first node tells and a second one confirms. */
function twoNodes({ settledAfter = 0n } = {}) {
  const pool = new FakeChain();
  const store = new MemoryStore();
  const first = { tells: right };
  const second = { tells: right, down: false, head: 1_000_000n };
  const source: FullSource = {
    latestBlock: () => pool.latestBlock(),
    events: async (from, to) => (await pool.events(from, to)).map((e) => first.tells(e)),
    isKnownRoot: (root) => pool.isKnownRoot(root),
    leafCount: (block) =>
      Promise.resolve(
        pool.log.filter((e) => e.type === 'commitment' && e.blockNumber <= block).length,
      ),
    pageSize: 1_000n,
  };
  const witness: Witness = (asked) => {
    if (second.down) return Promise.reject(new Error('no answer'));
    const told = new Map<Hex, PoolEvent[]>();
    for (const e of pool.log) {
      const hash = e.transactionHash!;
      if (!asked.includes(hash) || e.blockNumber > second.head) continue;
      told.set(hash, [...(told.get(hash) ?? []), second.tells(e)]);
    }
    return Promise.resolve(told);
  };
  const open = async () => {
    const onDoubt = vi.fn();
    const scanner = await Scanner.open({
      keys: alice,
      domain,
      source: witnessedSource(source, () => [witness]),
      store,
      startBlock: 1n,
      confirmations: 0n,
      settledAfter,
      onDoubt,
    });
    return { scanner, onDoubt };
  };
  const pay = (amount: bigint) => {
    pool.fund(alice, [[amount, usdcAsset]]);
    return pool.block;
  };
  const saved = async () => {
    const state = await store.load();
    return (state?.notes ?? []).map((n) => n.note.value);
  };
  return { pool, store, first, second, open, pay, saved };
}

describe('a scan that a second node confirms', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const scan = async (scanner: Scanner) => {
    const run = scanner.sync();
    run.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(20_000);
    return run;
  };
  const later = () => vi.advanceTimersByTimeAsync(31_000);

  it.each([0n, 5n])('saves only what is confirmed, %d blocks behind', async (settledAfter) => {
    const { pool, second, open, pay, saved } = twoNodes({ settledAfter });
    pay(5n);
    pool.block += 10n;
    const { scanner } = await open();
    await scan(scanner);
    expect(await saved()).toEqual([5n]);

    second.down = true;
    pay(7n);
    pool.block += 10n;
    await scan(scanner);
    expect(scanner.balance(usdcAsset)).toBe(12n);
    expect(await saved()).toEqual([5n]);

    second.down = false;
    await later();
    await scan(scanner);
    expect(await saved()).toEqual([5n, 7n]);
    expect((await open()).scanner.balance(usdcAsset)).toBe(12n);
  });

  it('saves what came before the first payment nobody confirms', async () => {
    const { second, open, pay, saved } = twoNodes();
    second.head = pay(5n);
    pay(7n);
    pay(9n);
    const { scanner } = await open();
    await scan(scanner);
    expect(scanner.balance(usdcAsset)).toBe(21n);
    expect(await saved()).toEqual([5n]);
  });

  describe('that turns out to have been told something wrong', () => {
    /** The first node got the second payment wrong while nobody could say so, and now the other is back. */
    const misled = async () => {
      const nodes = twoNodes();
      nodes.pay(5n);
      nodes.second.down = true;
      nodes.first.tells = wrongAt(nodes.pay(7n));
      const opened = await nodes.open();
      await scan(opened.scanner);
      expect(opened.scanner.balance(usdcAsset)).toBe(5n);
      nodes.second.down = false;
      await later();
      return { ...nodes, ...opened };
    };

    it('takes it back and reads it again', async () => {
      const { first, scanner, onDoubt, saved } = await misled();
      const { changes } = scanner;
      first.tells = right;
      await scan(scanner);
      expect(scanner.balance(usdcAsset)).toBe(12n);
      expect(scanner.changes).toBeGreaterThan(changes);
      expect(await saved()).toEqual([5n, 7n]);
      expect(onDoubt).not.toHaveBeenCalled();
    });

    it('says that the figures are in doubt while it goes on being told so', async () => {
      const { scanner, onDoubt, saved } = await misled();
      const found = await scan(scanner).catch((e: unknown) => e);
      expect(found).toBeInstanceOf(NodesDisagreeError);
      expect((found as NodesDisagreeError).taken).toBe(true);
      expect(onDoubt).toHaveBeenCalledTimes(1);
      expect(await saved()).toEqual([]);
    });

    it('never saves it, also when the store cannot be read at that moment', async () => {
      const { first, store, open, scanner, onDoubt } = await misled();
      vi.spyOn(store, 'load').mockRejectedValueOnce(new Error('disk'));
      await scan(scanner).catch(() => undefined);
      expect(onDoubt).toHaveBeenCalledTimes(1);
      await scan(scanner).catch(() => undefined);
      first.tells = right;
      const again = await open();
      await scan(again.scanner);
      expect(again.scanner.balance(usdcAsset)).toBe(12n);
    });

    it('finds it also when the next look only reads ahead', async () => {
      const { scanner, onDoubt } = await misled();
      const ahead = scanner.incoming().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(20_000);
      await ahead;
      await scan(scanner).catch(() => undefined);
      expect(onDoubt).toHaveBeenCalledTimes(1);
    });
  });

  it('saves what the other node goes on lacking, and takes it back when it is told otherwise after all', async () => {
    const { store, first, second, open, pay, saved } = twoNodes();
    second.head = pay(5n);
    first.tells = wrongAt(pay(7n));
    const { scanner } = await open();
    for (let i = 0; i < 40; i++) await scan(scanner);
    expect(scanner.balance(usdcAsset)).toBe(5n);
    expect((await store.load())!.nextBlock).toBe(second.head + 2n);
    expect((await store.load())!.unconfirmed!.map((one) => one.block)).toEqual([second.head + 1n]);

    // A later session has the other node again.
    second.head = 1_000_000n;
    first.tells = right;
    const { scanner: later } = await open();
    await scan(later);
    await scan(later);
    expect(later.balance(usdcAsset)).toBe(12n);
    expect(await saved()).toEqual([5n, 7n]);
    expect((await store.load())!.unconfirmed).toBeUndefined();
  });

  it('says so when two scans in a row cannot settle what two nodes tell differently', async () => {
    const { first, open, pay } = twoNodes();
    pay(5n);
    const { scanner, onDoubt } = await open();
    await scan(scanner);
    first.tells = wrongAt(pay(7n));
    await expect(scan(scanner)).rejects.toThrow(NodesDisagreeError);
    expect(onDoubt).not.toHaveBeenCalled();
    expect(scanner.balance(usdcAsset)).toBe(5n);
    await expect(scan(scanner)).rejects.toThrow(NodesDisagreeError);
    expect(onDoubt).toHaveBeenCalledTimes(1);
    first.tells = right;
    await scan(scanner);
    expect(scanner.balance(usdcAsset)).toBe(12n);
  });

  it('names the store when another tab took it away in the middle of a scan', async () => {
    const { store, open, pay } = twoNodes();
    pay(5n);
    const { scanner } = await open();
    const lost = new StoreConflictError('taken away');
    vi.spyOn(store, 'load').mockRejectedValue(lost);
    vi.spyOn(store, 'apply').mockRejectedValue(lost);
    await expect(scan(scanner)).rejects.toBe(lost);
  });

  it('says that something changed when a scan fails after it found something', async () => {
    const { pool, first, open, pay } = twoNodes();
    const { scanner } = await open();
    await scan(scanner);
    const { changes } = scanner;
    pay(5n);
    pool.block += 1_000n;
    first.tells = wrongAt(pay(7n));
    await expect(scan(scanner)).rejects.toThrow(NodesDisagreeError);
    expect(scanner.balance(usdcAsset)).toBe(5n);
    expect(scanner.changes).toBeGreaterThan(changes);
  });
});
