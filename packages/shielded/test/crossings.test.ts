import { ed25519 } from '@noble/curves/ed25519';
import { IDBFactory } from 'fake-indexeddb';
import { getAddress, isAddressEqual, pad, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { describe, expect, it } from 'vitest';

import { toHex } from '../src/bytes';
import {
  IndexedDbStore,
  MemoryStore,
  Scanner,
  TransactionBuilder,
  accountOf,
  crossingAccount,
  crossingKey,
  crossingMemos,
  crossingSolanaKey,
  deriveShieldedKeys,
  moorFeeOf,
  newCrossing,
  parseCrossingMemos,
  parseSolanaOrderMemos,
  saveOf,
} from '../src/index';
import type { NotedCrossing, ShieldedStore } from '../src/index';
import {
  DAI,
  FakeChain,
  POOL,
  USDC,
  chain,
  daiAsset,
  domain,
  feeAsset,
  poolContext,
  stubProver,
} from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
const CONTRACT = getAddress('0x00000000000000000000000000000000000000a1');
const ENTERED = 10n ** 18n;
const FEE = 10n ** 15n;
const SOLANA = 101;
const BASE = 8453;
const WALLET: Hex = `0x${'5a'.repeat(32)}`;

const crossing = (change: Partial<NotedCrossing> = {}) =>
  newCrossing({ contract: CONTRACT, toChain: BASE, takeToken: pad(USDC), ...change });

const padded = (memos: Uint8Array[]) =>
  memos.map((memo) => {
    const full = new Uint8Array(64);
    full.set(memo);
    return full;
  });

describe('what a crossing notes down', () => {
  it('reads back whole, whatever the order of the memos', () => {
    for (const each of [crossing(), crossing({ toChain: SOLANA, receiver: WALLET })]) {
      const memos = padded(crossingMemos(each)).reverse();
      expect(memos.length).toBeLessThanOrEqual(5);
      expect(parseCrossingMemos([new Uint8Array(64), ...memos])).toEqual(each);
      expect(parseCrossingMemos(memos.slice(1))).toBeUndefined();
      expect(parseSolanaOrderMemos(memos)).toBeUndefined();
    }
  });

  it('goes to the private balance unless it names a receiver', () => {
    expect(crossing().receiver).toBe(zeroHash);
    expect(crossing({ receiver: WALLET }).receiver).toBe(WALLET);
  });

  it('is never the same twice', () => {
    expect(crossing().salt).not.toBe(crossing().salt);
  });

  it('refuses what its memos cannot hold', () => {
    expect(() => crossingMemos(crossing({ toChain: 0 }))).toThrow('chain');
    expect(() => crossingMemos(crossing({ toChain: -1 }))).toThrow('chain');
    expect(() => crossingMemos(crossing({ toChain: 1.5 }))).toThrow('chain');
    expect(() => crossingMemos(crossing({ takeToken: USDC }))).toThrow('32 bytes');
  });
});

describe('the keys of a crossing', () => {
  const { salt } = crossing();

  it('are one for each side and kind of chain, and only the spending key gives them', () => {
    const of = (keys: typeof alice, s = salt) => [
      crossingKey(keys.spending, s, 'departure').secret,
      crossingKey(keys.spending, s, 'arrival').secret,
      toHex(crossingSolanaKey(keys.spending, s, 'departure').secret),
      toHex(crossingSolanaKey(keys.spending, s, 'arrival').secret),
    ];
    const all = [...of(alice), ...of(bob), ...of(alice, crossing().salt)];
    expect(new Set(all).size).toBe(12);
    expect(of(alice)).toEqual(all.slice(0, 4));
  });

  it('name the address and the Solana key they sign for', () => {
    const evm = crossingKey(alice.spending, salt, 'arrival');
    expect(evm.address).toBe(privateKeyToAddress(evm.secret));
    const solana = crossingSolanaKey(alice.spending, salt, 'arrival');
    expect(solana.key).toBe(toHex(ed25519.getPublicKey(solana.secret)));
  });

  // Answers of MoorAccounts itself, deployed from the build that will go on every chain.
  it.each([
    ['0x0000000000000000000000000000000000000001', '0x60810245AB4B6a5422457bb4E6003dE30ED03B7d'],
    ['0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf', '0x594Bd3c19178161dDA1528701E2ec9283E7c81EA'],
  ] as const)('have the account the contract gives them: %s', (key, account) => {
    expect(accountOf('0x2F6BB5A9aC905E238D2B6f9DB3dddF4b077e0497', key)).toBe(account);
  });

  it('give each side an account of its own', () => {
    const departure = crossingAccount(CONTRACT, alice.spending, salt, 'departure');
    const arrival = crossingAccount(CONTRACT, alice.spending, salt, 'arrival');
    expect(isAddressEqual(departure, arrival)).toBe(false);
  });
});

async function setup(store: ShieldedStore = new MemoryStore(), noted = crossing()) {
  const pool = new FakeChain();
  pool.fund(alice, [
    [2n * ENTERED, daiAsset],
    [ENTERED, feeAsset],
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
  const tx = await builder.withdrawToCrossing({
    token: DAI,
    amount: ENTERED,
    crossing: noted,
    fee: FEE,
  });
  return { pool, scanner, open, noted, tx };
}

describe('a withdrawal that crosses', () => {
  it('pays its one-time account and nobody else', async () => {
    const { noted, tx } = await setup();
    expect(tx.extData).toMatchObject({
      recipient: BigInt(crossingAccount(CONTRACT, alice.spending, noted.salt, 'departure')),
      extAmount: -(ENTERED - moorFeeOf(ENTERED)),
      relayerFee: 0n,
      refund: 0n,
    });
    expect(tx.fees.relayerFee).toBe(FEE);
    expect(tx.crossing).toEqual(noted);
  });

  it('is found again with the keys alone, also after a reload, and by nobody else', async () => {
    const indexedDB = new IDBFactory();
    const reopen = () => IndexedDbStore.open({ keys: alice, pool: POOL, indexedDB });
    const store = await reopen();
    const { pool, scanner, open, noted, tx } = await setup(store);
    pool.include(tx);
    await scanner.sync();
    const transfer = scanner.transfers().at(-1)!;
    expect(transfer).toMatchObject({ kind: 'withdrawal', amount: ENTERED, token: DAI });
    expect(transfer.crossing).toEqual(noted);
    expect(transfer.account).toBe(
      crossingAccount(CONTRACT, alice.spending, noted.salt, 'departure'),
    );
    store.close();
    const again = await open(alice, await reopen());
    expect(again.transfers().at(-1)!.crossing).toEqual(noted);
    const other = await open(bob);
    await other.sync();
    expect(other.transfers()).toEqual([]);
  });

  it('is in the save that another device goes on from', async () => {
    const store = new MemoryStore();
    const { pool, scanner, noted, tx } = await setup(store);
    pool.include(tx);
    await scanner.sync();
    const save = saveOf(alice, POOL);
    const opened = await save.open((await save.seal((await store.load())!))!);
    expect(opened!.transfers.at(-1)!.crossing).toEqual(noted);
  });
});
