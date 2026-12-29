import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountImplementationOf,
  deriveShieldedKeys,
  evmChain,
  moorFeeOf,
  parseSolanaOrderMemos,
  solanaOrderAddress,
  solanaOrderMemos,
  type PreparedTransaction,
  type SolanaOrderTerms,
} from '@moor/shielded';
import { moorPoolAbi, moorSolanaOrdersAbi } from '@moor/contracts';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  getAbiItem,
  getAddress,
  zeroAddress,
  type AbiParameter,
  type Address,
  type Hex,
} from 'viem';

import { roughly, settledOrders, solanaOrdering } from '../src/private/solanaOrders';
import type { Route } from '../src/private/route';

const at = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '0')}`);
const [CONTRACT, WETH, USDG, DAI, DLN] = [at(0xc0), at(0xe1), at(0x5d), at(0xda), at(0xd1)];
const SOL = '1'.repeat(32);
const WALLET = 'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs';
const HASH: Hex = `0x${'77'.repeat(32)}`;
const ORDER_ID: Hex = `0x${'ab'.repeat(32)}`;
const BRIDGE_FEE = 10n ** 15n;
const ETH = 10n ** 18n;
const keys = deriveShieldedKeys(new Uint8Array(64).fill(7), evmChain(31337));
const orders = {
  address: CONTRACT,
  accountImplementation: accountImplementationOf(CONTRACT),
  wrappedNative: WETH,
  stable: USDG,
};
const TOKENS: Record<string, { address: Address; decimals: number }> = {
  ETH: { address: zeroAddress, decimals: 18 },
  USDG: { address: USDG, decimals: 6 },
  DAI: { address: DAI, decimals: 18 },
};

/** ETH at 3,000 USDG and DAI at 1, with no fee and no slip. */
const usd = (token: Address, units: bigint) =>
  token === WETH ? units * 3_000n : token === USDG ? units * 10n ** 12n : units;
const route = (from: Address, to: Address, amountIn: bigint): Route => ({
  hops: [{ version: 3, fee: 500 }],
  via: [],
  label: 'Uniswap v3 0.05%',
  amountOut:
    to === WETH
      ? usd(from, amountIn) / 3_000n
      : to === USDG
        ? usd(from, amountIn) / 10n ** 12n
        : usd(from, amountIn),
});

/** The bridge pays 6.66 SOL for every 1,000 USDG. */
const asked: bigint[] = [];
let bridgeStatus = 'Fulfilled';
beforeEach(() => {
  asked.length = 0;
  bridgeStatus = 'Fulfilled';
  localStorage.clear();
  vi.stubGlobal('fetch', (url: string) => {
    if (url.includes('/status')) return Promise.resolve(Response.json({ status: bridgeStatus }));
    const amount = BigInt(new URL(url).searchParams.get('srcChainTokenInAmount')!);
    asked.push(amount);
    const out = String((amount * 6_660n) / 1_000n);
    return Promise.resolve(
      Response.json({
        estimation: {
          dstChainTokenOut: { symbol: 'SOL', name: 'Solana', decimals: 9, recommendedAmount: out },
        },
        order: { approximateFulfillmentDelay: 3 },
      }),
    );
  });
});
afterEach(() => vi.unstubAllGlobals());

const placedLog = (account: Address, take: bigint) => ({
  address: CONTRACT,
  topics: encodeEventTopics({
    abi: moorSolanaOrdersAbi,
    eventName: 'Placed',
    args: { account, orderId: ORDER_ID, caller: at(9) },
  }),
  data: encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
    [1n, take, 0n],
  ),
});

/** The emptiest value a contract takes for a parameter: what a refund's deposit says inside is not this test's business. */
const blank = (p: AbiParameter): unknown => {
  const list = /^(.*)\[(\d*)\]$/.exec(p.type);
  if (list) return Array.from({ length: Number(list[2]) }, () => blank({ ...p, type: list[1]! }));
  if ('components' in p)
    return Object.fromEntries(p.components.map((c: AbiParameter) => [c.name, blank(c)]));
  if (p.type === 'address') return zeroAddress;
  if (p.type === 'bytes') return '0x';
  return p.type.startsWith('bytes') ? `0x${'00'.repeat(Number(p.type.slice(5)))}` : 0n;
};
const DEPOSIT = encodeFunctionData({
  abi: moorPoolAbi,
  functionName: 'transact',
  args: getAbiItem({ abi: moorPoolAbi, name: 'transact' }).inputs.map(blank) as never,
});

function setup({
  placed = true,
  fee = 0n,
  hops,
}: { placed?: boolean; fee?: bigint; hops?: Route['hops'] } = {}) {
  const made: SolanaOrderTerms[] = [];
  const held = new Map<string, bigint>();
  const transfers: unknown[] = [];
  const sent: { to: Address; data: Hex }[] = [];
  const deposits: { token: Address; amount: bigint }[] = [];
  const read = {
    readContract: ({ functionName, address, args }: Record<string, unknown>) => {
      if (functionName === 'globalFixedNativeFee') return Promise.resolve(BRIDGE_FEE);
      if (functionName === 'orderOf') return Promise.resolve(`0x${'00'.repeat(32)}`);
      return Promise.resolve(held.get(`${String(address)}:${String((args as string[])[0])}`) ?? 0n);
    },
    getBalance: ({ address }: { address: Address }) =>
      Promise.resolve(held.get(`${zeroAddress}:${address}`) ?? 0n),
    simulateContract: () => Promise.resolve({}),
  };
  const engine = solanaOrdering({
    chainId: 31337,
    orders,
    dlnSource: DLN,
    read: read as never,
    keys,
    scanner: { transfers: () => transfers } as never,
    builder: {
      withdrawToSolana: ({ terms }: { terms: SolanaOrderTerms }) => {
        made.push(terms);
        return Promise.resolve({ solanaOrder: { orders, terms } } as PreparedTransaction);
      },
      deposit: (what: { token: Address; amount: bigint }) => {
        deposits.push(what);
        return Promise.resolve({ data: DEPOSIT, extData: { deadline: 99n } });
      },
      release: () => undefined,
    } as never,
    tokenAddress: (t) => TOKENS[t]!.address,
    tokenOf: (a) => Object.keys(TOKENS).find((t) => TOKENS[t]!.address === a) ?? null,
    decimalsOf: (t) => TOKENS[t]!.decimals,
    spendUnits: (t, amount) =>
      BigInt(Math.round(Number(amount) * 1e6)) * 10n ** BigInt(TOKENS[t]!.decimals - 6),
    wei: (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n,
    quoteRoute: (from, to, amount) =>
      Promise.resolve({ ...route(from, to, amount), ...(hops && { hops }) }),
    planPayment: () => ({}) as never,
    pay: async (_progress, _plan, _merge, build) => {
      const tx = await build({} as never, fee ? { relayerFee: fee } : undefined);
      return { tx, txHash: HASH } as never;
    },
    mergeFor: () => () => Promise.reject(new Error('no merges here')),
    firstFee: () => fee,
    wayOf: () => ({ relay: null, wallet: null }),
    beforePaying: () => Promise.resolve(),
    callFromWallet: () => (call) => {
      sent.push(call);
      return Promise.resolve(HASH);
    },
    confirmed: () => {
      const terms = made.at(-1)!;
      const account = solanaOrderAddress(orders, terms);
      return Promise.resolve({ logs: placed ? [placedLog(account, terms.minTake)] : [] } as never);
    },
    isClosed: () => false,
  });
  /** What a later scan finds of the last order, and what is at its address by then. */
  const later = (at: { native?: bigint; usdg?: bigint }) => {
    const terms = made.at(-1)!;
    const account = solanaOrderAddress(orders, terms);
    held.set(`${zeroAddress}:${account}`, at.native ?? 0n);
    held.set(`${USDG}:${account}`, at.usdg ?? 0n);
    transfers.splice(0, transfers.length, {
      kind: 'withdrawal',
      account,
      token: terms.token,
      amount: ETH,
      transactionHash: HASH,
      // A note's memo is always whole, so the last part of the terms is filled up.
      order: parseSolanaOrderMemos(
        solanaOrderMemos(CONTRACT, terms).map((m) =>
          Uint8Array.from({ length: 64 }, (_, i) => m[i] ?? 0),
        ),
      ),
    });
    return account;
  };
  return { engine, made, later, sent, deposits };
}

describe('a swap to Solana', () => {
  it('takes every fee out of ETH and asks the bridge about a rounded amount only', async () => {
    const { engine } = setup();
    const quote = (await engine.quote('ETH', '1', SOL, 0.005, 0.0002))!;
    const left = ETH - moorFeeOf(ETH) - 2n * 10n ** 14n - BRIDGE_FEE;
    const give = (left * 3_000n) / 10n ** 12n;
    expect(asked).toEqual([2_900_000_000n]);
    expect(asked[0]).toBe(roughly(give));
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

  const swap = async (s: ReturnType<typeof setup>, relayFee = 0) => {
    const quote = (await s.engine.quote('ETH', '1', SOL, 0.005, relayFee))!;
    return s.engine.swap(
      { from: 'ETH', amount: '1', to: WALLET, slippage: 0.005, quote },
      () => undefined,
      null,
    );
  };

  it('places what was quoted and remembers that it arrived', async () => {
    const s = setup();
    const quoted = (await s.engine.quote('ETH', '1', SOL, 0.005, 0))!;
    const done = await swap(s);
    const [terms] = s.made;
    expect(terms).toMatchObject({
      token: zeroAddress,
      fee: 0n,
      maxBridgeFee: BRIDGE_FEE,
      minTake: quoted.priced.minTake,
    });
    expect(done).toMatchObject({ state: 'arrived', txHash: HASH });
    expect(done.bought).toBeCloseTo(quoted.least, 9);
    expect(done.waiting).toBeUndefined();
    expect(s.engine.endOf(solanaOrderAddress(orders, terms!))).toBe('arrived');
  });

  it('prices it again for a relayer with another fee', async () => {
    const s = setup({ fee: 3n * 10n ** 14n });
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
});

describe('money that did not arrive', () => {
  it('is told apart from money still on its way', async () => {
    const s = setup();
    bridgeStatus = 'ClaimedOrderCancel';
    const quote = (await s.engine.quote('ETH', '1', SOL, 0.005, 0))!;
    const done = await s.engine.swap(
      { from: 'ETH', amount: '1', to: WALLET, slippage: 0.005, quote },
      () => undefined,
    );
    expect(done.state).toBe('returned');
    expect(s.engine.endOf(done.waiting!)).toBeNull();
  });

  const swap = async (s: ReturnType<typeof setup>) => {
    const quoted = (await s.engine.quote('ETH', '1', SOL, 0.005, 0))!;
    await s.engine.swap(
      { from: 'ETH', amount: '1', to: WALLET, slippage: 0.005, quote: quoted },
      () => undefined,
    );
  };
  /** The native coin a refund gives its sender. */
  const feeOf = (s: ReturnType<typeof setup>) => {
    const call = decodeFunctionData({ abi: moorSolanaOrdersAbi, data: s.sent[0]!.data });
    return call.functionName === 'refundToPool' ? call.args[4] : undefined;
  };

  it('puts back what the order gave, not the bridge fee that came back beside it', async () => {
    const s = setup();
    bridgeStatus = 'ClaimedOrderCancel';
    await swap(s);
    const id = s.later({ native: BRIDGE_FEE, usdg: 2_990_000_000n });
    expect(await s.engine.open()).toMatchObject([
      { id, state: 'returned', from: 'ETH', back: { amount: 2_990, token: 'USDG' } },
    ]);
    await s.engine.takeBack(id, () => undefined);
    expect(s.deposits).toEqual([{ token: USDG, amount: 2_990_000_000n }]);
    expect(feeOf(s)).toBe(BRIDGE_FEE);
    expect(s.engine.endOf(id)).toBe('back');
  });

  it('puts back what was withdrawn when nobody placed the order, whatever else was sent there', async () => {
    const s = setup({ placed: false });
    await swap(s);
    const id = s.later({ native: ETH, usdg: 1n });
    expect(await s.engine.open()).toMatchObject([{ id, state: 'waiting' }]);
    await s.engine.takeBack(id, () => undefined);
    expect(s.deposits).toEqual([{ token: zeroAddress, amount: ETH }]);
    expect(feeOf(s)).toBe(0n);
  });

  it('is not listed once it is gone, and is again if a slow node had missed it', async () => {
    const s = setup();
    bridgeStatus = 'ClaimedOrderCancel';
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
