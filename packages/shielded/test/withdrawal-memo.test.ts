import { IDBFactory } from 'fake-indexeddb';
import { concatHex, getAddress, numberToHex, zeroAddress } from 'viem';
import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import {
  IndexedDbStore,
  MAX_TERMS_PATH_BYTES,
  MemoryStore,
  Scanner,
  TransactionBuilder,
  WithdrawalLog,
  accountImplementationOf,
  deriveShieldedKeys,
  encodeAddress,
  feeAccountAddress,
  newPaymentAddress,
  parseWithdrawalMemos,
  withdrawalMemos,
} from '../src/index';
import type { FeeFromAmount, FeeTerms, PreparedTransaction, ShieldedStore } from '../src/index';
import {
  FakeChain,
  POOL,
  USDC,
  WETH,
  chain,
  domain,
  feeAsset,
  poolContext,
  stubProver,
  usdcAsset,
} from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
const FORWARDER = getAddress('0x00000000000000000000000000000000000000f1');
const PAYEE = getAddress('0x00000000000000000000000000000000000000b0');
const forwarder = {
  address: FORWARDER,
  accountImplementation: accountImplementationOf(FORWARDER),
  wrappedNative: WETH,
};
const FEE = 10n ** 15n;
const PATH = concatHex([USDC, numberToHex(3000, { size: 3 }), WETH]).toLowerCase() as Hex;
const fromUsdc: FeeFromAmount = { forwarder, sale: { sold: 2_000_000n, path: PATH } };
const relay = { relayerFee: FEE, fromAmount: fromUsdc };

const terms = (path: Hex): FeeTerms => ({
  recipient: PAYEE,
  token: USDC,
  fee: FEE,
  sold: 2_000_000n,
  path,
  salt: `0x${'cd'.repeat(32)}`,
});
const padded = (memos: Uint8Array[]) =>
  memos.map((memo) => {
    const full = new Uint8Array(64);
    full.set(memo);
    return full;
  });

async function setup(store: ShieldedStore = new MemoryStore()) {
  const pool = new FakeChain();
  pool.fund(alice, [
    [100_000_000n, usdcAsset],
    [100_000_000n, usdcAsset],
    [10n ** 18n, feeAsset],
  ]);
  const open = (keys: typeof alice, on: ShieldedStore = new MemoryStore()) =>
    Scanner.open({ confirmations: 0n, keys, domain, source: pool, store: on });
  const scanner = await open(alice, store);
  await scanner.sync();
  const builder = new TransactionBuilder({
    keys: alice,
    pool: poolContext,
    scanner,
    prover: stubProver,
    now: () => 1_000n,
  });
  const withdraw = () =>
    builder.withdraw({ recipient: PAYEE, token: USDC, amount: 50_000_000n, relay });
  return { pool, scanner, builder, open, withdraw };
}

const settle = (pool: FakeChain, tx: PreparedTransaction) => {
  pool.block += 1n;
  pool.log.push({
    type: 'settled',
    blockNumber: pool.block,
    logIndex: 0,
    account: feeAccountAddress(forwarder, tx.terms!),
  });
};

describe('terms in memos', () => {
  it('read back whole for every route length that fits, in any order', () => {
    for (let bytes = 0; bytes <= MAX_TERMS_PATH_BYTES; bytes++) {
      const withdrawal = {
        forwarder: FORWARDER,
        terms: terms(`0x${'ab'.repeat(bytes)}`),
        paidOut: 49_925_000n,
      };
      const memos = withdrawalMemos(withdrawal);
      // The fifth output has no room for one its sender could read.
      expect(memos.length).toBeLessThanOrEqual(4);
      expect(parseWithdrawalMemos(padded(memos).reverse())).toEqual({
        ...withdrawal,
        account: feeAccountAddress(forwarder, withdrawal.terms),
      });
    }
    expect(() =>
      withdrawalMemos({
        forwarder: FORWARDER,
        terms: terms(`0x${'ab'.repeat(MAX_TERMS_PATH_BYTES + 1)}`),
        paidOut: 1n,
      }),
    ).toThrow('too many hops');
  });

  it('ignores other memos and an incomplete set', () => {
    const memos = padded(
      withdrawalMemos({ forwarder: FORWARDER, terms: terms(PATH), paidOut: 1n }),
    );
    expect(parseWithdrawalMemos([new Uint8Array(64)])).toBeUndefined();
    expect(parseWithdrawalMemos(memos.slice(1))).toBeUndefined();
    expect(parseWithdrawalMemos(memos.slice(0, -1))).toBeUndefined();
    expect(parseWithdrawalMemos([memos[0]!, ...memos])).toBeUndefined();
    expect(parseWithdrawalMemos([new Uint8Array(64), ...memos])).toBeDefined();
  });
});

describe('a withdrawal left at its one-time address', () => {
  it('is found with the account keys alone, and by nobody else', async () => {
    const { pool, open, withdraw } = await setup();
    const tx = await withdraw();
    pool.include(tx);
    // A new browser: nothing saved, only the keys.
    const fresh = await open(alice);
    await fresh.sync();
    expect(fresh.openWithdrawals()).toEqual([
      {
        account: feeAccountAddress(forwarder, tx.terms!),
        terms: tx.terms,
        forwarder: FORWARDER,
        paidOut: -tx.extData.extAmount,
      },
    ]);
    const other = await open(bob);
    await other.sync();
    expect(other.openWithdrawals()).toEqual([]);
  });

  it('is gone once passed on, in the same page or a later one, and an early release leaves it', async () => {
    const { pool, scanner, open, withdraw } = await setup();
    const tx = await withdraw();
    settle(pool, tx);
    pool.include(tx);
    await scanner.sync();
    expect(scanner.openWithdrawals()).toHaveLength(1);
    expect(scanner.passedOn()).toEqual([]);
    settle(pool, tx);
    await scanner.sync();
    expect(scanner.openWithdrawals()).toEqual([]);
    expect(scanner.passedOn()).toEqual([feeAccountAddress(forwarder, tx.terms!)]);
    const fresh = await open(alice);
    await fresh.sync();
    expect(fresh.openWithdrawals()).toEqual([]);
  });

  it('survives a reload, and so does its end', async () => {
    const indexedDB = new IDBFactory();
    const reopen = () => IndexedDbStore.open({ keys: alice, pool: POOL, indexedDB });
    const store = await reopen();
    const { pool, scanner, open, withdraw } = await setup(store);
    const tx = await withdraw();
    pool.include(tx);
    await scanner.sync();
    store.close();

    const second = await reopen();
    const resumed = await open(alice, second);
    expect(resumed.openWithdrawals()).toEqual(scanner.openWithdrawals());
    settle(pool, tx);
    await resumed.sync();
    second.close();
    expect((await open(alice, await reopen())).openWithdrawals()).toEqual([]);
  });

  it('waits next to the saved copies, once each, whether or not those can be read', async () => {
    const { pool, scanner, withdraw } = await setup();
    pool.include(await withdraw());
    await scanner.sync();
    const found = scanner.openWithdrawals();
    const log = new WithdrawalLog({ keys: alice, pool: POOL, indexedDB: new IDBFactory() });
    const held = () => Promise.resolve(found[0]!.paidOut);
    expect(await log.waiting(held, found)).toEqual(found);
    await log.add({ ...found[0]!, deadline: 2_000n });
    expect(await log.waiting(held, found, 1_000n)).toHaveLength(1);
    expect(await log.waiting(() => Promise.resolve(0n), found, 1_000n)).toEqual([]);
    vi.spyOn(log, 'all').mockRejectedValue(new Error('the browser does not say'));
    expect(await log.waiting(held, found)).toEqual(found);
  });

  it('leaves no trace on a payment that has nothing to recover', async () => {
    const { pool, scanner, builder } = await setup();
    const to = encodeAddress(newPaymentAddress(bob));
    pool.include(await builder.send({ to, token: USDC, amount: 10_000_000n, relay }));
    await scanner.sync();
    pool.include(
      await builder.withdraw({ recipient: PAYEE, token: zeroAddress, amount: 10n ** 16n }),
    );
    await scanner.sync();
    expect(scanner.openWithdrawals()).toEqual([]);
  });

  it('looks like any other withdrawal on chain', async () => {
    const { builder, withdraw } = await setup();
    const plain = await builder.withdraw({ recipient: PAYEE, token: USDC, amount: 50_000_000n });
    const carrying = await withdraw();
    expect(carrying.data.length).toBe(plain.data.length);
  });
});
