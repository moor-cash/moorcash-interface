import {
  RelayError,
  deriveShieldedKeys,
  evmChain,
  moorFeeOf,
  solanaOrderAddress,
} from '@moor/shielded';
import { moorSolanaOrdersAbi } from '@moor/contracts';
import { decodeFunctionData, zeroAddress } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { roughly, settledOrders } from '../src/private/solanaOrders';
import {
  ETH,
  HASH,
  SENDER,
  SOL,
  DAI,
  USDG,
  asked,
  at,
  bridge,
  keys,
  orders,
  resetBridge,
  setup,
} from './fakeBridge';

const BRIDGE_FEE = 10n ** 15n;
/** The amounts the bridge was asked a price for. */
const amounts = () => asked.map((url) => BigInt(url.searchParams.get('srcChainTokenInAmount')!));

beforeEach(resetBridge);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a swap to Solana', () => {
  it('takes every fee out of ETH and asks the bridge about a rounded amount only', async () => {
    const { engine } = setup();
    const quote = (await engine.quote('ETH', '1', SOL, 0.005, 0.0002))!;
    const left = ETH - moorFeeOf(ETH) - 2n * 10n ** 14n - BRIDGE_FEE;
    const give = (left * 3_000n) / 10n ** 12n;
    expect(amounts()).toEqual([2_900_000_000n]);
    expect(amounts()[0]).toBe(roughly(give));
    expect(quote.priced.minStable).toBe((give * 9_950n) / 10_000n);
    expect(quote.priced.feeSale).toBeUndefined();
    // Scaled back from the rounded question to the real amount.
    expect(quote.out).toBeCloseTo(Number(give) * 6.66e-9, 6);
    expect(quote.least / quote.out).toBeCloseTo(0.995, 4);
    expect([quote.bridgeFee, quote.seconds]).toEqual([0.001, 3]);
  });

  it('sells a little of another token for the fees, and none of the stablecoin twice', async () => {
    const { engine } = setup();
    const dai = (await engine.quote('DAI', '1000', SOL, 0.005, 0.0002))!.priced;
    // 0.0012 ETH is 3.6 DAI, plus a little to spare.
    expect(dai.feeSale!.sold).toBeGreaterThanOrEqual(36n * 10n ** 17n);
    expect(dai.feeSale!.sold).toBeLessThan(38n * 10n ** 17n);
    expect(dai.stablePath).toBeDefined();
    const usdg = (await engine.quote('USDG', '1000', SOL, 0.005, 0.0002))!.priced;
    expect(usdg.stablePath).toBeUndefined();
    // Nothing is traded for the stablecoin itself, so its minimum is exact.
    expect(usdg.minStable).toBe(1_000_000_000n - moorFeeOf(1_000_000_000n) - usdg.feeSale!.sold);
  });

  it('says so when the fees eat all of it', async () => {
    const { engine } = setup();
    await expect(engine.quote('ETH', '0.001', SOL, 0.005, 0.0002)).rejects.toMatchObject({
      name: 'NotPossibleError',
    });
    expect(await engine.quote('ETH', '0', SOL, 0.005)).toBeNull();
  });

  it('sends a token whose only market is a launchpad through ETH', async () => {
    const { engine } = setup({ hops: [{ version: 'calls', route: new Uint8Array(320) }] });
    await expect(engine.quote('DAI', '1000', SOL, 0.005, 0)).rejects.toMatchObject({
      name: 'NotPossibleError',
      message: 'Swap it for ETH first',
    });
  });

  const swap = async (s: ReturnType<typeof setup>, relayFee = 0) => s.swap(await s.quote(relayFee));

  it('places what was quoted and remembers that it arrived', async () => {
    const s = setup();
    const quoted = (await s.engine.quote('ETH', '1', SOL, 0.005, 0))!;
    const done = await swap(s);
    const [terms] = s.made;
    expect(terms).toMatchObject({
      token: zeroAddress,
      fee: 0n,
      maxBridgeFee: BRIDGE_FEE,
      maxBridgeBps: 4n,
      minTake: quoted.priced.minTake,
    });
    expect(done).toMatchObject({ state: 'arrived', txHash: HASH });
    expect(done.bought).toBeCloseTo(quoted.least, 9);
    expect(done.waiting).toBeUndefined();
    expect(s.engine.endOf(solanaOrderAddress(orders, terms!))).toBe('arrived');
  });

  it('prices it again for a relayer with another fee', async () => {
    const s = setup({ charged: 3n * 10n ** 14n });
    await swap(s, 0.0002);
    expect(s.made[0]!.fee).toBe(3n * 10n ** 14n);
    expect(asked).toHaveLength(2);
  });

  it('leaves one the relayer did not place in the list', async () => {
    const s = setup({ placed: false });
    const done = await swap(s);
    expect(done).toMatchObject({ bought: 0, state: 'waiting' });
    expect(done.waiting).toBe(solanaOrderAddress(orders, s.made[0]!));
    expect(s.engine.endOf(done.waiting!)).toBeNull();
  });

  const endsWith = (cause: RelayError) =>
    swap(setup({ fails: new Error('worded for a payment', { cause }) }));

  // Anyone can send the withdrawal in a relayed swap on its own. Its notes are spent then, and no order was placed.
  it('does not call it done when only the withdrawal is known to have gone through', async () => {
    const landed = new RelayError('unknown_outcome', 'landed', 'NullifierAlreadySpent');
    await expect(endsWith(landed)).rejects.toThrow(/may not have started.*note above/);
  });

  it('leaves every other failure as the payment words it', async () => {
    for (const cause of [
      new RelayError('unknown_outcome', 'silent'),
      new RelayError('reverted', 'reverted', 'NullifierAlreadySpent'),
    ])
      await expect(endsWith(cause)).rejects.toThrow('worded for a payment');
  });
});

describe('money that did not arrive', () => {
  it('is told apart from money still on its way', async () => {
    const s = setup();
    bridge.state = 'returned';
    const done = await s.swap(await s.quote());
    expect(done.state).toBe('returned');
    expect(s.engine.endOf(done.waiting!)).toBeNull();
  });

  const swap = async (s: ReturnType<typeof setup>) => s.swap(await s.quote());
  /** The native coin a refund pays, and to whom. */
  const feeOf = (s: ReturnType<typeof setup>, i = 0) => {
    const call = decodeFunctionData({ abi: moorSolanaOrdersAbi, data: s.sent[i]!.data });
    return call.functionName === 'refundToPool' ? call.args.slice(4, 6) : undefined;
  };

  it('puts back what the order gave, not the bridge fee that came back beside it', async () => {
    const s = setup();
    bridge.state = 'returned';
    await swap(s);
    const id = s.later({ native: BRIDGE_FEE, usdg: 2_990_000_000n });
    expect(await s.engine.open()).toMatchObject([
      { id, state: 'returned', from: 'ETH', back: { amount: 2_990, token: 'USDG' } },
    ]);
    await s.engine.takeBack(id, () => undefined);
    expect(s.deposits).toEqual([{ token: USDG, amount: 2_990_000_000n }]);
    // Named in the signature, so nobody gains by sending a copy of it first.
    expect(feeOf(s)).toEqual([BRIDGE_FEE, SENDER]);
    expect(s.engine.endOf(id)).toBe('back');
  });

  it('puts back what was withdrawn when nobody placed the order, whatever else was sent there', async () => {
    const s = setup({ placed: false });
    await swap(s);
    const id = s.later({ native: ETH, usdg: 1n });
    expect(await s.engine.open()).toMatchObject([{ id, state: 'waiting', overdue: false }]);
    await s.engine.takeBack(id, () => undefined);
    expect(s.deposits).toEqual([{ token: zeroAddress, amount: ETH }]);
    expect(feeOf(s)).toEqual([0n, SENDER]);
  });

  it('puts a token that limits its transfers back in parts it lets go', async () => {
    const s = setup({ placed: false });
    await s.swap(await s.quote(0, '1000', 'DAI'), { from: 'DAI', amount: '1000' });
    const id = s.later({ dai: 1_001n, native: BRIDGE_FEE });
    s.limits.set(DAI, 300n);
    await s.engine.takeBack(id, () => undefined);
    expect(s.deposits.map((d) => d.amount)).toEqual([250n, 250n, 250n, 250n, 1n]);
    // What lies beside the token goes with the first part, and there is none left for the others.
    expect(s.sent.map((_, i) => feeOf(s, i)?.[0])).toEqual([BRIDGE_FEE, 0n, 0n, 0n, 0n]);
    expect(s.engine.endOf(id)).toBe('back');
  });

  it('does not take a node that is silent for a token with a limit', async () => {
    const s = setup({ placed: false });
    await s.swap(await s.quote(0, '1000', 'DAI'), { from: 'DAI', amount: '1000' });
    const id = s.later({ dai: 1_001n });
    s.limits.set(DAI, 'silent');
    await s.engine.takeBack(id, () => undefined);
    expect(s.deposits.map((d) => d.amount)).toEqual([1_001n]);
  });

  it('tries the whole of a token that lets nothing go, so that its own reason is seen', async () => {
    const s = setup({ placed: false });
    await s.swap(await s.quote(0, '1000', 'DAI'), { from: 'DAI', amount: '1000' });
    const id = s.later({ dai: 1_001n });
    s.limits.set(DAI, 0n);
    await s.engine.takeBack(id, () => undefined);
    expect(s.deposits.map((d) => d.amount)).toEqual([1_001n]);
  });

  it('can be started again only while its price is still meant', async () => {
    const s = setup({ placed: false });
    await swap(s);
    const id = s.later({ native: ETH });
    await s.engine.place(id, () => undefined);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 601_000 });
    expect(await s.engine.open()).toMatchObject([{ id, state: 'waiting', overdue: true }]);
    await expect(s.engine.place(id, () => undefined)).rejects.toThrow('Take the money back');
    expect(s.sent).toHaveLength(1);
  });

  it('is not listed once it is gone, and is again if a slow node had missed it', async () => {
    const s = setup();
    bridge.state = 'returned';
    await swap(s);
    const id = s.later({ native: 1n });
    expect(await s.engine.open()).toEqual([]);
    expect(s.engine.endOf(id)).toBe('back');
    s.later({ usdg: 5n });
    expect(await s.engine.open()).toMatchObject([{ id, state: 'returned' }]);
    expect(s.engine.endOf(id)).toBeNull();
  });
});

describe('the orders this device has seen end', () => {
  const [A, B] = [at(0xa1), at(0xb1)];
  it('keeps how each ended, under marks that do not name it', () => {
    const mine = settledOrders(keys);
    mine.add(A, 'arrived');
    mine.add(B, 'back');
    const again = settledOrders(keys);
    expect([again.end(A), again.end(B), again.end(at(1))]).toEqual(['arrived', 'back', null]);
    const saved = JSON.stringify({ ...localStorage });
    expect(saved.toLowerCase()).not.toContain(A.slice(2).toLowerCase());
    const other = settledOrders(deriveShieldedKeys(new Uint8Array(64).fill(8), evmChain(31337)));
    expect(other.end(A)).toBeNull();
  });
  it('works without storage', () => {
    localStorage.setItem('moor.orders.settled', '{broken');
    expect(settledOrders(keys).end(A)).toBeNull();
  });
});
