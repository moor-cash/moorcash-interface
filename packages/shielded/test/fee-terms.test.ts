import { moorRelayAbi } from '@moor/contracts';
import {
  concatHex,
  decodeFunctionData,
  encodeErrorResult,
  getAddress,
  maxUint256,
  numberToHex,
  zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';
import { CallExecutionError, RawContractError } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  InsufficientFundsError,
  MemoryStore,
  Scanner,
  TransactionBuilder,
  accountImplementationOf,
  deriveShieldedKeys,
  encodeAddress,
  enteredFor,
  feeAccountAddress,
  feePartOf,
  moorFeeOf,
  newPaymentAddress,
  poolReader,
  relayBody,
} from '../src/index';
import type { FeeFromAmount, RelayerListing } from '../src/index';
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
const IMPLEMENTATION = accountImplementationOf(FORWARDER);
/** The implementation the cast-derived address below was worked out with. */
const CAST_IMPLEMENTATION = getAddress('0x00000000000000000000000000000000000000f2');
const ROUTER = getAddress('0x00000000000000000000000000000000000000f3');
const PAYEE = getAddress('0x00000000000000000000000000000000000000b0');
const forwarder = {
  address: FORWARDER,
  accountImplementation: IMPLEMENTATION,
  wrappedNative: WETH,
};
const FEE = 10n ** 15n;
const PATH = concatHex([USDC, numberToHex(3000, { size: 3 }), WETH]).toLowerCase() as Hex;
/** Sells 2 USDC for the relayer. */
const fromUsdc: FeeFromAmount = { forwarder, sale: { sold: 2_000_000n, path: PATH } };
const relay = { relayerFee: FEE, fromAmount: fromUsdc };

async function setup(usdc: bigint[], eth: bigint[] = []) {
  const pool = new FakeChain();
  pool.fund(alice, [
    ...usdc.map((v): [bigint, bigint] => [v, usdcAsset]),
    ...eth.map((v): [bigint, bigint] => [v, feeAsset]),
  ]);
  const open = (keys: typeof alice) =>
    Scanner.open({ confirmations: 0n, keys, domain, source: pool, store: new MemoryStore() });
  const scanner = await open(alice);
  await scanner.sync();
  const builder = new TransactionBuilder({
    keys: alice,
    pool: poolContext,
    scanner,
    prover: stubProver,
    now: () => 1_000n,
  });
  return { pool, scanner, builder, open };
}

const hex = (value: bigint) => getAddress(numberToHex(value, { size: 20 }));

describe('one-time addresses', () => {
  it('gives the CREATE2 address the forwarder deploys at', () => {
    // Worked out with Foundry's cast: abi-encode, keccak and create2.
    expect(
      feeAccountAddress(
        { ...forwarder, accountImplementation: CAST_IMPLEMENTATION },
        {
          recipient: PAYEE,
          token: USDC,
          fee: 1000n,
          sold: 2000n,
          path: PATH,
          salt: `0x${'11'.repeat(32)}`,
        },
      ),
    ).toBe(getAddress('0xA0000F683cdE5A24ED06c4FC0C960CEbFae3E3BD'));
  });

  it('finds the amount entered for every pay-out', () => {
    for (let paidOut = 1n; paidOut < 3_000n; paidOut++) {
      const entered = enteredFor(paidOut);
      expect(entered - moorFeeOf(entered)).toBe(paidOut);
    }
    const large = 123_456_789_012_345_678_901n;
    expect(enteredFor(large) - moorFeeOf(enteredFor(large))).toBe(large);
  });
});

describe('a withdrawal that pays its relayer', () => {
  it('goes to the address of its terms and needs no native note', async () => {
    const { builder } = await setup([100_000_000n]);
    const tx = await builder.withdraw({
      recipient: PAYEE,
      token: USDC,
      amount: 50_000_000n,
      relay,
    });
    expect(tx.terms).toMatchObject({
      recipient: PAYEE,
      token: USDC,
      fee: FEE,
      sold: 2_000_000n,
      path: PATH,
    });
    expect(hex(tx.extData.recipient)).toBe(feeAccountAddress(forwarder, tx.terms!));
    expect(tx.extData).toMatchObject({ extAmount: -49_925_000n, moorFee: 75_000n, relayerFee: 0n });
    expect(tx.fees).toEqual({ moorFee: 75_000n, relayerFee: FEE, refund: 0n });
    expect(tx.spends).toHaveLength(1);
  });

  it('uses a new salt, so a new address, every time', async () => {
    const { builder } = await setup([100_000_000n, 100_000_000n]);
    const params = { recipient: PAYEE, token: USDC, amount: 50_000_000n, relay };
    const [a, b] = [await builder.withdraw(params), await builder.withdraw(params)];
    expect(a.terms!.salt).not.toBe(b.terms!.salt);
    expect(a.extData.recipient).not.toBe(b.extData.recipient);
  });

  it('pays the native coin as it is', async () => {
    const { builder } = await setup([], [10n ** 18n]);
    const tx = await builder.withdraw({
      recipient: PAYEE,
      token: zeroAddress,
      amount: 10n ** 17n,
      relay: { relayerFee: FEE, fromAmount: { forwarder } },
    });
    expect(tx.terms).toMatchObject({ fee: FEE, sold: 0n, path: '0x' });
    expect(tx.spends).toHaveLength(1);
  });

  it('refuses terms the forwarder would refuse, or that leave the recipient nothing', async () => {
    const { builder } = await setup([100_000_000n], [10n ** 18n]);
    const base = { recipient: PAYEE, token: USDC, amount: 50_000_000n };
    const withSale = (sale?: FeeFromAmount['sale']) =>
      builder.withdraw({
        ...base,
        relay: { relayerFee: FEE, fromAmount: sale ? { forwarder, sale } : { forwarder } },
      });
    await expect(builder.withdraw({ ...base, amount: 2_000_000n, relay })).rejects.toThrow(
      'does not cover the relayer fee',
    );
    await expect(withSale()).rejects.toThrow('needs a route');
    await expect(withSale({ sold: 0n, path: PATH })).rejects.toThrow('must be positive');
    const wrongWay = concatHex([WETH, numberToHex(3000, { size: 3 }), USDC]);
    await expect(withSale({ sold: 1n, path: wrongWay })).rejects.toThrow('must lead from');
    await expect(
      builder.withdraw({ ...base, token: zeroAddress, amount: 10n ** 17n, relay }),
    ).rejects.toThrow('as it is');
    await expect(builder.withdraw({ ...base, relay: { ...relay, refund: 1n } })).rejects.toThrow(
      'refund',
    );
  });
});

describe('a send that pays its relayer', () => {
  it('withdraws only the part sold, and the recipient still gets the whole amount', async () => {
    const { pool, scanner, builder, open } = await setup([100_000_000n]);
    const tx = await builder.send({
      to: encodeAddress(newPaymentAddress(bob)),
      token: USDC,
      amount: 40_000_000n,
      relay,
    });
    const entered = feePartOf(FEE, fromUsdc);
    expect(tx.kind).toBe('send');
    expect(tx.terms).toMatchObject({ recipient: zeroAddress, sold: 2_000_000n, fee: FEE });
    expect(tx.extData.extAmount).toBe(-2_000_000n);
    expect(tx.extData.moorFee).toBe(moorFeeOf(entered));
    expect(hex(tx.extData.recipient)).toBe(feeAccountAddress(forwarder, tx.terms!));

    pool.include(tx);
    await scanner.sync();
    expect(scanner.balance(usdcAsset)).toBe(60_000_000n - entered);
    const received = await open(bob);
    await received.sync();
    expect(received.balance(usdcAsset)).toBe(40_000_000n);
  });

  it('withdraws exactly the fee when the native coin is sent', async () => {
    const { builder } = await setup([], [10n ** 18n]);
    const tx = await builder.send({
      to: newPaymentAddress(bob),
      token: zeroAddress,
      amount: 10n ** 17n,
      relay: { relayerFee: FEE, fromAmount: { forwarder } },
    });
    expect(tx.extData.extAmount).toBe(-FEE);
    expect(tx.terms).toMatchObject({ recipient: zeroAddress, fee: FEE, sold: 0n, path: '0x' });
  });

  it('needs the amount and the fee part from the notes', async () => {
    const { builder } = await setup([40_000_000n]);
    const needs = 40_000_000n + feePartOf(FEE, fromUsdc);
    expect(() => builder.planSend({ token: USDC, amount: 40_000_000n, relay })).toThrow(
      InsufficientFundsError,
    );
    const { builder: richer } = await setup([needs]);
    expect(richer.planSend({ token: USDC, amount: 40_000_000n, relay })).toMatchObject({
      needs,
      merges: 0,
    });
  });
});

describe('merges that pay their relayer', () => {
  it('counts the fee of every merge and ends with the payment covered', async () => {
    const { pool, scanner, builder } = await setup([
      30_000_000n,
      30_000_000n,
      30_000_000n,
      30_000_000n,
    ]);
    const part = feePartOf(FEE, fromUsdc);
    const payment = { token: USDC, amount: 100_000_000n, relay };
    let plan = builder.planWithdraw(payment);
    expect(plan).toMatchObject({ notes: 4, merges: 2, needs: 100_000_000n + 2n * part });
    let merges = 0;
    while (plan.merges > 0) {
      const merge = await builder.merge({ token: USDC, amount: plan.needs, relay });
      expect(merge.kind).toBe('merge');
      expect(merge.terms!.recipient).toBe(zeroAddress);
      pool.include(merge);
      await scanner.sync();
      merges += 1;
      plan = builder.planWithdraw(payment);
    }
    expect(merges).toBe(2);
    expect(scanner.balance(usdcAsset)).toBe(120_000_000n - 2n * part);
    await builder.withdraw({ ...payment, recipient: PAYEE });
  });

  it('refuses to merge notes worth less than the fee', async () => {
    const { builder } = await setup([90_000_000n, 500_000n, 400_000n]);
    await expect(builder.merge({ token: USDC, amount: 90_800_000n, relay })).rejects.toThrow(
      'worth less than the relayer fee',
    );
  });
});

describe('handing it to a relayer', () => {
  const listing: RelayerListing = { address: PAYEE, url: '', stake: 1n, feeByChain: {} };

  it('puts the terms in the request, and nothing extra when there are none', async () => {
    const { builder } = await setup([100_000_000n, 100_000_000n]);
    const tx = await builder.withdraw({
      recipient: PAYEE,
      token: USDC,
      amount: 50_000_000n,
      relay,
    });
    const body = relayBody(31337, tx) as { terms?: Record<string, string> };
    expect(body.terms).toEqual({
      recipient: PAYEE,
      token: USDC,
      fee: FEE.toString(),
      sold: '2000000',
      path: PATH,
      salt: tx.terms!.salt,
    });
    const plain = await builder.withdraw({ recipient: PAYEE, token: USDC, amount: 50_000_000n });
    expect(relayBody(31337, plain)).not.toHaveProperty('terms');
  });

  it('dry-runs the router from the relayer with the agreed fee as the minimum', async () => {
    const { builder } = await setup([100_000_000n]);
    const tx = await builder.withdraw({
      recipient: PAYEE,
      token: USDC,
      amount: 50_000_000n,
      relay,
    });
    const calls: { account?: Address; to: Address; data: Hex }[] = [];
    const client = { call: (c: (typeof calls)[0]) => (calls.push(c), Promise.resolve({})) };
    await poolReader(client as never, POOL, ROUTER).simulate!(tx, listing);
    expect(calls[0]).toMatchObject({ account: PAYEE, to: ROUTER });
    const { functionName, args } = decodeFunctionData({
      abi: moorRelayAbi,
      data: calls[0]!.data,
    });
    expect(functionName).toBe('withdraw');
    expect(args[3]).toEqual(tx.terms);
    expect(args[4]).toBe(FEE);
    expect(args[5]).toBe(maxUint256);
    await expect(poolReader(client as never, POOL).simulate!(tx, listing)).rejects.toThrow(
      'router',
    );
  });

  it("names the router's own errors", async () => {
    const { builder } = await setup([100_000_000n]);
    const tx = await builder.withdraw({
      recipient: PAYEE,
      token: USDC,
      amount: 50_000_000n,
      relay,
    });
    const data = encodeErrorResult({
      abi: moorRelayAbi,
      errorName: 'FeeBelowMinimum',
      args: [FEE, 1n],
    });
    const cause = new RawContractError({ data });
    const client = {
      call: () => Promise.reject(new CallExecutionError(cause, {})),
    };
    await expect(
      poolReader(client as never, POOL, ROUTER).simulate!(tx, listing),
    ).rejects.toMatchObject({ code: 'simulation_failed', reason: 'FeeBelowMinimum' });
  });
});
