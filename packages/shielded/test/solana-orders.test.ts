import { ed25519 } from '@noble/curves/ed25519';
import { IDBFactory } from 'fake-indexeddb';
import { concatHex, decodeFunctionData, getAddress, numberToHex, size, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { moorSolanaOrdersAbi } from '@moor/contracts';

import { toHex } from '../src/bytes';
import {
  IndexedDbStore,
  MAX_ORDER_ROUTE_BYTES,
  MemoryStore,
  SOL_MINT,
  Scanner,
  TransactionBuilder,
  accountImplementationOf,
  deriveShieldedKeys,
  moorFeeOf,
  newSolanaOrder,
  parseSolanaOrderMemos,
  relayBody,
  saveOf,
  solanaOrderAddress,
  solanaOrderCalldata,
  solanaOrderKeys,
  solanaOrderMemos,
  solanaOrderRefund,
  solanaOrderTerms,
} from '../src/index';
import type { ShieldedStore, SolanaOrderParams } from '../src/index';
import {
  DAI,
  FakeChain,
  POOL,
  USDC,
  WETH,
  chain,
  daiAsset,
  domain,
  feeAsset,
  poolContext,
  stubProver,
} from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
const CONTRACT = getAddress('0x00000000000000000000000000000000000000d1');
const orders = {
  address: CONTRACT,
  accountImplementation: accountImplementationOf(CONTRACT),
  wrappedNative: WETH,
  stable: USDC,
};
const WALLET: Hex = `0x${'5a'.repeat(32)}`;

const route = (...tokens: Address[]): Hex =>
  concatHex(
    tokens.flatMap((t, i) => (i === 0 ? [t] : [numberToHex(3000, { size: 3 }), t])),
  ).toLowerCase() as Hex;

const ENTERED = 10n ** 18n;
const params: SolanaOrderParams = {
  orders,
  spending: alice.spending,
  token: DAI,
  paidOut: ENTERED - moorFeeOf(ENTERED),
  fee: 10n ** 15n,
  maxBridgeFee: 10n ** 15n,
  maxBridgeBps: 4n,
  feeSale: { sold: 10n ** 16n, path: route(DAI, USDC, WETH) },
  stablePath: route(DAI, USDC),
  minStable: 900_000n,
  takeToken: SOL_MINT,
  minTake: 6_000_000n,
  receiver: WALLET,
  deadline: 1_800_000_000n,
};
const { feeSale: _sale, ...asItIs } = params;
const { stablePath: _path, ...unsold } = params;

const padded = (memos: Uint8Array[]) =>
  memos.map((memo) => {
    const full = new Uint8Array(64);
    full.set(memo);
    return full;
  });

describe('the terms of an order', () => {
  it('read back whole from the memos with the account keys', () => {
    const cases: SolanaOrderParams[] = [
      params,
      { ...asItIs, token: zeroAddress, stablePath: route(WETH, USDC) },
      { ...asItIs, token: WETH, stablePath: route(WETH, DAI, USDC) },
      { ...unsold, token: USDC, feeSale: { sold: 5n, path: route(USDC, WETH) } },
    ];
    for (const each of cases) {
      const terms = newSolanaOrder(each);
      const memos = padded(solanaOrderMemos(CONTRACT, terms)).reverse();
      expect(memos.length).toBeLessThanOrEqual(5);
      const noted = parseSolanaOrderMemos([new Uint8Array(64), ...memos])!;
      expect(solanaOrderTerms(noted, orders, alice.spending)).toEqual(terms);
      expect(parseSolanaOrderMemos(memos.slice(1))).toBeUndefined();
    }
  });

  it('refuses routes the memos cannot hold', () => {
    const terms = newSolanaOrder(params);
    const long = (bytes: number) =>
      concatHex([DAI, `0x${'ab'.repeat(bytes)}`, USDC]).toLowerCase() as Hex;
    const room = MAX_ORDER_ROUTE_BYTES - 26;
    expect(solanaOrderMemos(CONTRACT, { ...terms, stablePath: long(room) })).toHaveLength(5);
    expect(() => solanaOrderMemos(CONTRACT, { ...terms, stablePath: long(room + 1) })).toThrow(
      'too many hops',
    );
  });

  it('say until when the order can be placed, without a byte more in the memos', () => {
    const terms = newSolanaOrder(params);
    expect(terms.deadline).toBe(params.deadline);
    const later = newSolanaOrder({ ...params, deadline: params.deadline + 1n });
    expect(solanaOrderMemos(CONTRACT, later)).toHaveLength(
      solanaOrderMemos(CONTRACT, terms).length,
    );
    const noted = parseSolanaOrderMemos(padded(solanaOrderMemos(CONTRACT, later)))!;
    expect(solanaOrderTerms(noted, orders, alice.spending).deadline).toBe(later.deadline);
    // Two orders of the same moment still have nothing in common.
    expect(newSolanaOrder(params).salt.slice(0, 50)).not.toBe(terms.salt.slice(0, 50));
  });

  it('say how much of the amount the bridge may keep, without a byte more in the memos', () => {
    const terms = newSolanaOrder({ ...params, maxBridgeBps: 10_000n });
    expect(terms.maxBridgeBps).toBe(10_000n);
    const memos = solanaOrderMemos(CONTRACT, terms);
    expect(memos.flatMap((m) => [...m])).toHaveLength(
      // The fixed amounts and addresses, the lengths of two routes, the routes, and two marks for each memo.
      5 * 20 - 60 + 3 * 32 + 4 * 16 + 8 + 2 + 26 + 3 + 2 * memos.length,
    );
    const noted = parseSolanaOrderMemos(padded(memos))!;
    expect(solanaOrderTerms(noted, orders, alice.spending)).toEqual(terms);
    expect(solanaOrderAddress(orders, { ...terms, maxBridgeBps: 9_999n })).not.toBe(
      solanaOrderAddress(orders, terms),
    );
  });

  it('has keys of its own that only the spending key gives', () => {
    const [a, b] = [newSolanaOrder(params), newSolanaOrder(params)];
    expect(a.orderKey).not.toBe(b.orderKey);
    expect(a.refundKey).not.toBe(b.refundKey);
    expect(solanaOrderAddress(orders, a)).not.toBe(solanaOrderAddress(orders, b));
    const keys = solanaOrderKeys(alice.spending, a.salt);
    expect(keys.orderKey).toBe(a.orderKey);
    expect(toHex(ed25519.getPublicKey(keys.orderSecret))).toBe(a.orderKey);
    expect(solanaOrderKeys(bob.spending, a.salt).orderKey).not.toBe(a.orderKey);
  });

  it('follows the rules the contract holds them to', () => {
    const refused = (change: Partial<SolanaOrderParams>, from: SolanaOrderParams = params) =>
      expect(() => newSolanaOrder({ ...from, ...change }));
    refused({}, asItIs).toThrow('needs a sale');
    refused({}, unsold).toThrow('needs a route');
    refused({ token: zeroAddress }).toThrow('as it is');
    refused({ token: USDC }).toThrow('not sold');
    refused({ stablePath: route(WETH, USDC) }).toThrow('does not lead');
    refused({ feeSale: { sold: 5n, path: route(DAI, USDC) } }).toThrow('does not lead');
    refused({ feeSale: { sold: params.paidOut, path: route(DAI, WETH) } }).toThrow('not cover');
    refused({ maxBridgeBps: 10_001n }).toThrow('all of the amount');
    refused({ maxBridgeBps: -1n }).toThrow('cannot be negative');
    refused({ minStable: 0n }).toThrow('least amount');
    refused({ minTake: 1n << 64n }).toThrow('more than a Solana amount');
    refused({ deadline: 0n }).toThrow('time limit');
    refused({ deadline: 1n << 40n }).toThrow('time limit');
  });
});

/** A deposit of what a withdrawal left behind, and the call that makes it from there. */
describe('putting the money back', () => {
  it('signs exactly the deposit it was given, with the refund key of the terms', async () => {
    const { builder, terms } = await setup();
    const tx = await builder.deposit({ token: DAI, amount: 5n * 10n ** 17n });
    const refund = await solanaOrderRefund({
      chainId: 31337,
      contract: CONTRACT,
      terms,
      spending: alice.spending,
      tx,
      fee: 7n,
      feeTo: WETH,
      deadline: 2_000n,
    });
    expect(refund.to).toBe(CONTRACT);
    const { functionName, args } = decodeFunctionData({
      abi: moorSolanaOrdersAbi,
      data: refund.data,
    });
    if (functionName !== 'refundToPool') throw new Error('not a refund');
    const [sentTerms, txn, ext, , fee, feeTo, deadline, signature] = args;
    expect([sentTerms.salt, fee, feeTo, deadline]).toEqual([terms.salt, 7n, WETH, 2_000n]);
    expect(txn.commitments).toEqual(tx.commitments);
    expect(ext.extAmount).toBe(tx.extData.extAmount);
    expect(size(signature)).toBe(65);
    await expect(
      solanaOrderRefund({
        chainId: 31337,
        contract: CONTRACT,
        terms,
        spending: alice.spending,
        tx: { data: '0x12345678' },
        fee: 0n,
        feeTo: WETH,
        deadline: 1n,
      }),
    ).rejects.toThrow();
  });
});

async function setup(store: ShieldedStore = new MemoryStore(), order = params) {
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
  const terms = newSolanaOrder(order);
  const tx = await builder.withdrawToSolana({ amount: ENTERED, orders, terms });
  return { pool, scanner, builder, open, terms, tx };
}

describe('a withdrawal to Solana', () => {
  it('pays the one-time address and nobody else', async () => {
    const { terms, tx } = await setup();
    expect(tx.extData).toMatchObject({
      recipient: BigInt(solanaOrderAddress(orders, terms)),
      extAmount: -params.paidOut,
      relayerFee: 0n,
      refund: 0n,
    });
    expect(tx.fees.relayerFee).toBe(terms.fee);
  });

  it('reaches the relayer with its terms', async () => {
    const { terms, tx } = await setup();
    const { solanaOrder, extData } = relayBody(31337, tx) as unknown as {
      solanaOrder: { contract: Address; terms: Record<string, string> };
      extData: { recipient: Address };
    };
    expect(extData.recipient).toBe(solanaOrderAddress(orders, terms));
    expect(solanaOrder.contract).toBe(CONTRACT);
    expect(solanaOrder.terms.minTake).toBe('6000000');
    const { functionName, args } = decodeFunctionData({
      abi: moorSolanaOrdersAbi,
      data: solanaOrderCalldata(tx),
    });
    expect(functionName).toBe('relay');
    expect(args.slice(3)).toEqual([
      { ...terms, token: DAI, refundKey: terms.refundKey },
      terms.fee,
    ]);
  });

  it('is found again with the keys alone, also after a reload, and by nobody else', async () => {
    const indexedDB = new IDBFactory();
    const reopen = () => IndexedDbStore.open({ keys: alice, pool: POOL, indexedDB });
    const store = await reopen();
    const { pool, scanner, open, terms, tx } = await setup(store);
    pool.include(tx);
    await scanner.sync();
    const [transfer] = scanner.transfers().slice(-1);
    expect(transfer).toMatchObject({ kind: 'withdrawal', amount: ENTERED, token: DAI });
    expect(transfer!.account).toBe(solanaOrderAddress(orders, terms));
    expect(solanaOrderTerms(transfer!.order!, orders, alice.spending)).toEqual(terms);
    store.close();
    const again = await open(alice, await reopen());
    expect(again.transfers().at(-1)!.order).toEqual(transfer!.order);
    const other = await open(bob);
    await other.sync();
    expect(other.transfers()).toEqual([]);
  });

  it('is found with routes that take all five memos, the last of them beside the marks', async () => {
    const hops: Hex = `0x${'ab'.repeat(MAX_ORDER_ROUTE_BYTES - 26)}`;
    const stablePath = concatHex([DAI, hops, USDC]).toLowerCase() as Hex;
    const { pool, scanner, terms, tx } = await setup(new MemoryStore(), { ...params, stablePath });
    expect(solanaOrderMemos(CONTRACT, terms)).toHaveLength(5);
    pool.include(tx);
    await scanner.sync();
    const { order } = scanner.transfers().at(-1)!;
    expect(solanaOrderTerms(order!, orders, alice.spending)).toEqual(terms);
  });

  it('is in the save that another device goes on from', async () => {
    const store = new MemoryStore();
    const { pool, scanner, terms, tx } = await setup(store);
    pool.include(tx);
    await scanner.sync();
    const save = saveOf(alice, POOL);
    const opened = await save.open((await save.seal((await store.load())!))!);
    const { order } = opened!.transfers.at(-1)!;
    expect(solanaOrderTerms(order!, orders, alice.spending)).toEqual(terms);
  });
});
