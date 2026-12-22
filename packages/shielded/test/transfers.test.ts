import { IDBFactory } from 'fake-indexeddb';
import { concatHex, getAddress, numberToHex, zeroAddress } from 'viem';
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  IndexedDbStore,
  MemoryStore,
  Scanner,
  TransactionBuilder,
  accountImplementationOf,
  deriveShieldedKeys,
  encodeAddress,
  feeAccountAddress,
  moorFeeOf,
  newPaymentAddress,
} from '../src/index';
import type { FeeFromAmount, PreparedTransaction, ShieldedStore } from '../src/index';
import {
  FakeChain,
  POOL,
  SUBMITTER,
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
const PAYEE = getAddress('0x00000000000000000000000000000000000000b0');
const FORWARDER = getAddress('0x00000000000000000000000000000000000000f1');
const forwarder = {
  address: FORWARDER,
  accountImplementation: accountImplementationOf(FORWARDER),
  wrappedNative: WETH,
};
const FEE = 10n ** 15n;
const PATH = concatHex([USDC, numberToHex(3000, { size: 3 }), WETH]).toLowerCase() as Hex;
const fromUsdc: FeeFromAmount = { forwarder, sale: { sold: 2_000_000n, path: PATH } };
const relay = { relayerFee: FEE, fromAmount: fromUsdc };

const USDC_NOTE = 100_000_000n;

async function setup(store: ShieldedStore = new MemoryStore()) {
  const pool = new FakeChain();
  pool.fund(alice, [
    [USDC_NOTE, usdcAsset],
    [USDC_NOTE, usdcAsset],
    [USDC_NOTE, usdcAsset],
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
  const land = async (tx: PreparedTransaction) => {
    pool.include(tx);
    return scanner.sync();
  };
  return { pool, scanner, builder, open, land };
}

/** The forwarder paying out in the transaction just landed. */
const release = (pool: FakeChain, tx: PreparedTransaction) =>
  pool.log.push({
    type: 'settled',
    blockNumber: pool.block,
    logIndex: pool.log.at(-1)!.logIndex + 1,
    account: feeAccountAddress(forwarder, tx.terms!),
  });

describe('deposits and withdrawals', () => {
  it('are listed with what moved in the private balance, the fee and the wallet', async () => {
    const { pool, scanner, builder, open, land } = await setup();
    const deposited = 5_000_000n;
    await land(await builder.deposit({ token: USDC, amount: deposited }));
    const depositBlock = pool.block;
    const before = scanner.balance(usdcAsset);
    const withdrawn = 40_000_000n;
    const { transfers } = await land(
      await builder.withdraw({ recipient: PAYEE, token: USDC, amount: withdrawn }),
    );

    expect(transfers).toHaveLength(1);
    expect(scanner.transfers()).toEqual([
      {
        kind: 'deposit',
        position: expect.any(Number) as number,
        token: USDC,
        amount: deposited - moorFeeOf(deposited),
        fee: moorFeeOf(deposited),
        account: SUBMITTER,
        blockNumber: depositBlock,
        time: FakeChain.timeOf(depositBlock),
        transactionHash: FakeChain.hashOf(depositBlock),
      },
      {
        kind: 'withdrawal',
        position: expect.any(Number) as number,
        token: USDC,
        amount: withdrawn,
        fee: moorFeeOf(withdrawn),
        account: PAYEE,
        blockNumber: pool.block,
        time: FakeChain.timeOf(pool.block),
        transactionHash: FakeChain.hashOf(pool.block),
      },
    ]);
    expect(before - scanner.balance(usdcAsset)).toBe(withdrawn);

    // Found again from the keys alone, and nobody else's.
    const fresh = await open(alice);
    await fresh.sync();
    expect(fresh.transfers()).toEqual(scanner.transfers());
    const other = await open(bob);
    await other.sync();
    expect(other.transfers()).toEqual([]);
  });

  it('survive a reload of the saved scan, sealed', async () => {
    const indexedDB = new IDBFactory();
    const reopen = () => IndexedDbStore.open({ keys: alice, pool: POOL, indexedDB });
    const store = await reopen();
    const { scanner, builder, open, land } = await setup(store);
    await land(await builder.deposit({ token: USDC, amount: 5_000_000n }));
    await land(await builder.withdraw({ recipient: PAYEE, token: USDC, amount: 40_000_000n }));
    store.close();

    const resumed = await open(alice, await reopen());
    expect(resumed.transfers()).toHaveLength(2);
    expect(resumed.transfers()).toEqual(scanner.transfers());
  });

  it('leave out merges and private sends, however their relayer is paid', async () => {
    const { pool, scanner, builder, land } = await setup();
    const to = encodeAddress(newPaymentAddress(bob));
    await land(await builder.merge({ token: USDC, amount: 250_000_000n }));
    await land(
      await builder.send({ to, token: USDC, amount: 1_000_000n, relay: { relayerFee: FEE } }),
    );
    await land(await builder.send({ to, token: USDC, amount: 1_000_000n, relay }));
    // To the account's own address: nothing marks it as a payment, only the fee leaves.
    const own = await builder.send({
      to: encodeAddress(newPaymentAddress(alice)),
      token: USDC,
      amount: 1_000_000n,
      relay,
    });
    pool.include(own);
    release(pool, own);
    await scanner.sync();
    expect(scanner.transfers()).toEqual([]);
  });

  it('name the final wallet of a withdrawal that goes through a one-time address', async () => {
    const { pool, scanner, builder } = await setup();
    const amount = 50_000_000n;
    const tx = await builder.withdraw({ recipient: PAYEE, token: USDC, amount, relay });
    pool.include(tx);
    release(pool, tx);
    await scanner.sync();
    expect(scanner.transfers()).toMatchObject([
      { kind: 'withdrawal', amount, account: PAYEE, via: feeAccountAddress(forwarder, tx.terms!) },
    ]);
    expect(scanner.openWithdrawals()).toEqual([]);
  });

  it('keep the relayer fee out of a native withdrawal', async () => {
    const { scanner, builder, land } = await setup();
    await land(await builder.deposit({ token: zeroAddress, amount: 10n ** 18n }));
    const amount = 10n ** 17n;
    await land(
      await builder.withdraw({
        recipient: PAYEE,
        token: zeroAddress,
        amount,
        relay: { relayerFee: FEE },
      }),
    );
    expect(scanner.transfers().at(-1)).toMatchObject({
      kind: 'withdrawal',
      token: zeroAddress,
      amount,
      fee: moorFeeOf(amount),
      account: PAYEE,
    });
  });
});
