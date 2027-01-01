import {
  crossingAccount,
  crossingKey,
  crossingSolanaKey,
  deriveShieldedKeys,
  evmChain,
  moorFeeOf,
  newCrossing,
} from '@moor/shielded';
import type { NotedCrossing, PreparedTransaction } from '@moor/shielded';
import { moorAccountsAbi } from '@moor/contracts';
import { decodeFunctionData, erc20Abi, getAddress, pad, zeroAddress, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PricedCrossing, TakenCrossing } from '../src/private/crossingPrice';
import { crossingSide } from '../src/private/crossingSide';
import type { CrossingSideOptions } from '../src/private/crossingSide';
import type { Route } from '../src/private/route';
import givenBack from '../../../packages/shielded/test/fixtures/bridges/mayan-given-back.json';

const ETH = 10n ** 18n;
const at = (tail: string): Address => getAddress(pad(`0x${tail}`, { size: 20 }));
const [CONTRACT, POOL, RESERVE, WETH, USDC] = ['acc0', 'b001', 'c0', 'eeee', 'dc'].map(at) as [
  Address,
  Address,
  Address,
  Address,
  Address,
];
const [ONE, TWO] = [at('01'), at('02')];
const keys = deriveShieldedKeys(new Uint8Array(64).fill(5), evmChain(8453));
const NOW = 2_000_000_000n;
const DEADLINE = NOW + 600n;

type Run = NonNullable<PreparedTransaction['run']>;
const orderOf = (run: Run) => {
  const { args } = decodeFunctionData({ abi: moorAccountsAbi, data: run.data });
  return (
    args as unknown as [
      {
        [k: string]: unknown;
        steps: { target: Address; data: Hex; fills: readonly unknown[] }[];
      },
    ]
  )[0];
};

let proofs: { kind: string; amount: bigint; crossing?: NotedCrossing; validFor?: bigint }[];
let priced: bigint[];
let sent: PreparedTransaction[];
/** What is asked of the build, one relayer after the other. */
let relayers: { fee: bigint; address: Address }[];
let least: bigint;
let noteIsFree: boolean;
let freed: PreparedTransaction[];

const proof = (kind: 'withdraw' | 'deposit', amount: bigint) =>
  ({
    ...{
      kind,
      to: POOL,
      data: '0x1234',
      value: kind === 'deposit' ? amount : 0n,
      nullifiers: [1n],
    },
    ...{ fees: { moorFee: 0n, relayerFee: 0n, refund: 0n }, extData: { deadline: DEADLINE } },
  }) as unknown as PreparedTransaction;

const options = (): CrossingSideOptions => ({
  chainId: 8453,
  contract: CONTRACT,
  venue: { wrappedNative: WETH, router: at('a1') },
  spending: keys.spending,
  prices: {
    price: (wish) => {
      priced.push(wish.fee);
      return Promise.resolve({
        ...{ wish, bridge: 'mayan', give: USDC, arrives: least + 10n, least, fixed: 0n },
        ...{ seconds: 5, ranked: [], answers: [], worth: (wei) => wei * 10n ** 14n, gasPrice: 1n },
      } satisfies PricedCrossing);
    },
    take: (now, to) =>
      Promise.resolve({
        steps: [{ target: at('b21d6e'), value: 0n, data: to.account, fills: [] }],
        ...{ bridge: now.bridge, give: now.give, arrives: least + 10n, least },
        ...{ fixed: 0n, seconds: 5 },
      } satisfies TakenCrossing),
  },
  quoteRoute: (_, to, amount) =>
    Promise.resolve({
      // A dollar coin at 3,000 to the ETH.
      amountOut: to === WETH ? (amount * 10n ** 12n) / 3_000n : (amount * 3_000n) / 10n ** 12n,
      ...{ via: [], label: '', hops: [{ version: 3, fee: 500 }] as unknown as Route['hops'] },
    }),
  withdraw: ({ amount, crossing }) => {
    proofs.push({ kind: 'withdraw', amount, crossing });
    return Promise.resolve({ ...proof('withdraw', amount), crossing });
  },
  hold: () => noteIsFree,
  release: (tx) => void freed.push(tx),
  deposit: ({ amount, validFor }) => {
    proofs.push({ kind: 'deposit', amount, ...(validFor && { validFor }) });
    return Promise.resolve(proof('deposit', amount));
  },
  decimalsOf: () => 6,
  reserveOf: () => Promise.resolve(RESERVE),
  chainTime: () => Promise.resolve(NOW),
});
const side = (more: Partial<CrossingSideOptions> = {}) => crossingSide({ ...options(), ...more });
type Leave = Parameters<ReturnType<typeof crossingSide>['leave']>[0];
/** A swap from there, through a crossing of its own. */
const leaveFrom = (
  from: ReturnType<typeof crossingSide>,
  { receiver, ...params }: Omit<Leave, 'crossing'> & { receiver?: Hex },
) => {
  const { toChain, take } = params;
  const crossing = newCrossing({
    ...{ contract: CONTRACT, toChain, takeToken: take },
    ...(receiver && { receiver }),
  });
  return from.leave({ ...params, crossing });
};
/** Runs a build as the relay client does: for one relayer, then the next. */
const relayed = async (build: ReturnType<ReturnType<typeof side>['leave']>['build']) => {
  for (const { fee, address } of relayers) sent.push(await build({ relayerFee: fee }, { address }));
  return sent.at(-1)!;
};
const wish = {
  ...{ token: USDC, entered: 200_000_000n, toChain: 56, take: pad('0x8ac7'), takeDecimals: 18 },
  ...{ slippage: 0.005, wallet: null },
};

beforeEach(() => {
  [proofs, priced, sent, least, noteIsFree, freed] = [[], [], [], 190n * ETH, true, []];
  relayers = [{ fee: 1_000n, address: ONE }];
});

describe('leaving', () => {
  const agreed = async (fee = 1_000n) => (await side().quote({ ...wish, fee }))!;

  // deBridge calls an order back from its 302nd second on. An order signed for a relayer that did not send it would then
  // find that money at the account, and could send it off again.
  it('gives a relayer no longer than the first bridge takes to give money back', async () => {
    const { build } = leaveFrom(side(), { ...wish, agreed: await agreed() });
    expect(orderOf((await relayed(build)).run!)).toMatchObject({ deadline: NOW + 300n });
  });

  it('goes by the time of the chain, so a device whose clock is off can send as well', async () => {
    vi.useFakeTimers({ now: Number(NOW - 3_600n) * 1_000, toFake: ['Date'] });
    try {
      const { build } = leaveFrom(side(), { ...wish, agreed: await agreed() });
      expect(orderOf((await relayed(build)).run!)).toMatchObject({ deadline: NOW + 300n });
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the connected wallet its time to confirm', async () => {
    const { build } = leaveFrom(side(), { ...wish, wallet: ONE, agreed: await agreed(0n) });
    expect(orderOf((await build()).run!)).toMatchObject({ deadline: NOW + 600n });
  });

  it('withdraws to the crossing’s own account, whose order pays the relayer', async () => {
    const { build, crossing } = leaveFrom(side(), { ...wish, agreed: await agreed() });
    const tx = await relayed(build);
    expect(crossing).toMatchObject({ contract: CONTRACT, toChain: 56, receiver: zeroHash });
    expect(proofs).toEqual([{ kind: 'withdraw', amount: wish.entered, crossing }]);
    expect(tx.run).toMatchObject({ contract: CONTRACT, feeTo: ONE });
    expect(tx.fees.relayerFee).toBe(1_000n);
    const order = orderOf(tx.run!);
    expect(order).toMatchObject({ fee: 1_000n, feeTo: ONE });
    expect(order.key).toBe(crossingKey(keys.spending, crossing.salt, 'departure').address);
    // The fake bridge puts the account it was given into its step.
    const account = crossingAccount(CONTRACT, keys.spending, crossing.salt, 'departure');
    expect(getAddress(order.steps[0]!.data)).toBe(account);
  });

  it('has it arrive at a key of its own where the other chain is Solana', async () => {
    const ends: { arrival: Hex; receiver: Hex }[] = [];
    const { prices } = options();
    const to = side({
      prices: {
        ...prices,
        take: (now, end) => {
          ends.push(end);
          return prices.take(now, end);
        },
      },
    });
    const { build, crossing } = leaveFrom(to, { ...wish, toChain: 101, agreed: await agreed() });
    await relayed(build);
    const { key } = crossingSolanaKey(keys.spending, crossing.salt, 'arrival');
    expect(ends).toMatchObject([{ arrival: key, receiver: key }]);
  });

  it('knows what comes back from the order it signed and what the chain logged', async () => {
    const [back] = givenBack as unknown as [
      { order: Hex; home: string; logs: { address: Address; topics: [Hex]; data: Hex }[] },
    ];
    const { prices } = options();
    const to = crossingSide({
      ...options(),
      prices: {
        ...prices,
        take: async (now, end) => {
          const taken = await prices.take(now, end);
          return { ...taken, steps: [{ ...taken.steps[0]!, data: back.order }] };
        },
      },
    });
    const { build, ends } = leaveFrom(to, { ...wish, agreed: await agreed() });
    await relayed(build);
    const { arrives, returns } = ends(back.logs);
    // 910,421 in the eight decimals Mayan counts in: what the order says, and not what the price did.
    expect(arrives).toEqual([910_421n * 10n ** 10n]);
    expect(returns[0]!.amounts).toContain(BigInt(back.home));
  });

  it('prices what the Pool pays out, not what was typed', async () => {
    const { wish: asked } = await agreed();
    expect(asked.paidOut).toBe(wish.entered - moorFeeOf(wish.entered));
  });

  it('proves once, and only signs again for another relayer', async () => {
    relayers.push({ fee: 1_000n, address: TWO }, { fee: 1_500n, address: TWO });
    const { build } = leaveFrom(side(), { ...wish, agreed: await agreed() });
    await relayed(build);
    expect(proofs).toHaveLength(1);
    expect(sent.map(({ run }) => orderOf(run!).feeTo)).toEqual([ONE, TWO, TWO]);
    expect(sent.map(({ run }) => orderOf(run!).fee)).toEqual([1_000n, 1_000n, 1_500n]);
    // Two orders of one key are never the same one.
    expect(new Set(sent.map(({ run }) => orderOf(run!).salt)).size).toBe(3);
  });

  it('proves again when its notes went meanwhile', async () => {
    relayers.push({ fee: 1_000n, address: TWO });
    noteIsFree = false;
    await relayed(leaveFrom(side(), { ...wish, agreed: await agreed() }).build);
    expect(proofs).toHaveLength(2);
  });

  it('asks for the price again for another fee, and stops when it fell too far', async () => {
    const was = await agreed();
    relayers = [{ fee: 2_000n, address: ONE }];
    await relayed(leaveFrom(side(), { ...wish, agreed: was }).build);
    expect(priced).toEqual([1_000n, 2_000n]);
    least = (least * 98n) / 100n;
    await expect(relayed(leaveFrom(side(), { ...wish, agreed: was }).build)).rejects.toThrow(
      /price moved/,
    );
    // Nobody was given that one, so its notes can be spent again at once.
    expect(freed).toHaveLength(1);
  });

  it('takes the better price that came in while it was proved', async () => {
    const was = await agreed();
    const best = Promise.resolve({ ...was, give: WETH });
    const { build, taken } = leaveFrom(side(), { ...wish, agreed: { ...was, best } });
    await relayed(build);
    expect(taken()!.give).toBe(WETH);
    expect(priced).toEqual([1_000n]);
  });

  it.each([
    ['lets less arrive', () => Promise.resolve({ least: 1n })],
    ['cannot be had after all', () => Promise.reject(new Error('The bridge has no order.'))],
  ])('keeps the price it was agreed to for when the better one %s', async (_, other) => {
    const was = await agreed();
    const { prices } = options();
    const from = side({
      prices: {
        ...prices,
        take: async (now, to) => {
          const own = await prices.take(now, to);
          return now.give === WETH ? { ...own, ...(await other()) } : own;
        },
      },
    });
    const best = Promise.resolve({ ...was, give: WETH });
    const { build, taken } = leaveFrom(from, { ...wish, agreed: { ...was, best } });
    await relayed(build);
    expect(taken()!.give).toBe(USDC);
  });

  it('bears a higher fee inside the price protection, and asks about one beyond it', async () => {
    const was = await agreed();
    // Half a percent of what it brings at least.
    const most = 1_000n + was.least / 200n / was.worth(1n);
    const { bears, agreeTo, build } = leaveFrom(side(), { ...wish, agreed: was });
    expect([bears(1_000n), bears(most), bears(most + 2n)]).toEqual([true, true, false]);
    // Once somebody said yes to it, what it costs no longer counts as the price moving.
    relayers = [{ fee: most * 2n, address: ONE }];
    least = (least * 99n) / 100n;
    await expect(relayed(build)).rejects.toThrow(/price moved/);
    agreeTo(most * 2n);
    await expect(relayed(build)).resolves.toBeDefined();
  });

  it('leaves nothing at the account without a relayer either', async () => {
    const { build } = leaveFrom(side(), { ...wish, agreed: await agreed(0n), wallet: TWO });
    const { steps, fee } = orderOf((await build()).run!);
    expect(fee).toBe(0n);
    // What was sold for the bridge's own fee can bring a little more, which would pass for money that came back.
    const rest = steps.at(-1)!;
    expect(rest).toMatchObject({ target: TWO, data: '0x' });
    expect(rest.fills).toHaveLength(1);
  });

  it('names whoever the money goes to, when that is not oneself', async () => {
    const receiver = pad('0xb0b');
    const { crossing } = leaveFrom(side(), { ...wish, receiver, agreed: await agreed() });
    expect(crossing.receiver).toBe(receiver);
  });
});

describe('arriving', () => {
  const salt = pad('0x5a17');
  const { secret } = crossingKey(keys.spending, salt, 'arrival');
  const take = (token: Address, amount: bigint) => side().putIn({ secret, token, amount });

  it('deposits all but the fee, out of the account', async () => {
    const tx = await relayed(take(zeroAddress, ETH));
    expect(proofs).toEqual([{ kind: 'deposit', amount: ETH - 1_000n }]);
    const order = orderOf(tx.run!);
    expect(order.steps).toEqual([
      expect.objectContaining({ target: POOL, data: '0x1234', value: ETH - 1_000n }),
    ]);
    expect(tx.fees.relayerFee).toBe(1_000n);
  });

  it('sells a little of a token for the fee, and lets the reserve take the rest', async () => {
    relayers = [{ fee: ETH / 10_000n, address: ONE }];
    const tx = await relayed(take(USDC, 190_000_000n));
    const { amount } = proofs[0]!;
    // About 31 cents.
    expect(190_000_000n - amount).toBeGreaterThan(300_000n);
    expect(190_000_000n - amount).toBeLessThan(330_000n);
    const approve = orderOf(tx.run!).steps.at(-3)!;
    const { args } = decodeFunctionData({ abi: erc20Abi, data: approve.data });
    expect([approve.target, args]).toEqual([USDC, [RESERVE, amount]]);
    // What the sale brought beyond the fee does not stay behind.
    expect(orderOf(tx.run!).steps.at(-1)).toMatchObject({ target: ONE, data: '0x' });
  });

  it('keeps its proof for another relayer at the same fee, and makes a new one for another fee', async () => {
    relayers.push({ fee: 1_000n, address: TWO }, { fee: 1_500n, address: TWO });
    await relayed(take(zeroAddress, ETH));
    expect(proofs.map(({ amount }) => amount)).toEqual([ETH - 1_000n, ETH - 1_500n]);
  });

  it('is refused when the fee is more than what came', async () => {
    await expect(relayed(take(zeroAddress, 900n))).rejects.toMatchObject({
      name: 'NotPossibleError',
    });
  });
});

describe('money that is still on its way', () => {
  const { secret } = crossingKey(keys.spending, pad('0x5a17'), 'arrival');
  const FEES = [1_000n, 3_000n, 10_000n];
  const WEEK = 7n * 24n * 3_600n;
  const waiting = (coins: { token: Address; amounts: bigint[] }[], fees = FEES) =>
    side().waiting({ secret, coins, fees, sender: { address: ONE } });
  const depositIn = (run: Run) => orderOf(run).steps.find(({ target }) => target === POOL);

  it('is signed for every fee there may be, each with what that fee leaves', async () => {
    const round = waiting([{ token: zeroAddress, amounts: [ETH] }]);
    const steps = [await round(0), await round(1), await round(2)].flat();
    expect(steps.map(({ token, needs, tx }) => [token, needs, tx.fees.relayerFee])).toEqual(
      FEES.map((fee) => [zeroAddress, ETH, fee]),
    );
    expect(proofs).toEqual(
      FEES.map((fee) => ({ kind: 'deposit', amount: ETH - fee, validFor: WEEK })),
    );
    expect(orderOf(steps[2]!.tx.run!)).toMatchObject({ fee: 10_000n, feeTo: ONE });
  });

  it('is signed for the least that may come first, and for more than that at the fee of now', async () => {
    const round = waiting([{ token: zeroAddress, amounts: [ETH + 9n, ETH] }]);
    expect((await round(0)).map(({ needs }) => needs)).toEqual([ETH, ETH + 9n]);
    expect((await round(1)).map(({ needs }) => needs)).toEqual([ETH]);
  });

  it('comes back whole when the bridge gives back the native coin it took as well', async () => {
    const fixed = 10n ** 15n;
    const round = waiting([
      { token: USDC, amounts: [200_000_000n] },
      { token: zeroAddress, amounts: [fixed] },
    ]);
    const [coin, native] = await round(0);
    expect(coin).toMatchObject({ token: USDC, needs: 200_000_000n });
    expect(depositIn(coin!.tx.run!)).toMatchObject({ data: '0x1234' });
    // Nothing of the coin is sold, and none of the native coin goes to whoever sends it but the fee.
    expect(orderOf(coin!.tx.run!).steps).toHaveLength(2);
    // Whichever goes first, the other one finds its fee: as much as the highest one is left alone.
    expect(native).toMatchObject({ token: zeroAddress, needs: fixed - 10_000n });
    expect(proofs.map(({ amount }) => amount)).toEqual([200_000_000n, fixed - 11_000n]);
    await round(1);
    // The same proof of the coin does for every fee.
    expect(proofs.map(({ amount }) => amount)).toEqual([
      ...[200_000_000n, fixed - 11_000n],
      fixed - 13_000n,
    ]);
  });

  it('sells a little of the coin where that native coin is not enough', async () => {
    const fee = ETH / 10_000n;
    const round = waiting(
      [
        { token: USDC, amounts: [200_000_000n] },
        { token: zeroAddress, amounts: [fee] },
      ],
      [fee, fee * 3n],
    );
    const steps = await round(0);
    expect(steps.map(({ token }) => token)).toEqual([USDC]);
    expect(proofs[0]!.amount).toBeLessThan(200_000_000n);
  });

  it('is left out at a fee it is not worth', async () => {
    const round = waiting([{ token: zeroAddress, amounts: [5_000n] }]);
    expect(await round(0)).toHaveLength(1);
    expect(await round(2)).toEqual([]);
  });
});
