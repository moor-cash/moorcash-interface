import {
  NATIVE_FEE_KEY,
  crossingAccount,
  deriveShieldedKeys,
  depositFeeOf,
  evmChain,
} from '@moor/shielded';
import type { PreparedTransaction, RelayerListing } from '@moor/shielded';
import { getAddress, pad, zeroAddress, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { evmCrossings } from '../src/private/crossingEvm';
import { CROSSING_GAS } from '../src/private/crossingSide';
import { feeForGas } from '../src/private/gasShare';
import type { LocalRelay } from '../src/private/localPool';
import type { Route } from '../src/private/route';

const ETH = 10n ** 18n;
const at = (tail: string): Address => getAddress(pad(`0x${tail}`, { size: 20 }));
const word = (address: Address): Hex => pad(address.toLowerCase() as Hex);
const [ACCOUNTS, POOL, WETH, USDC] = [at('acc0'), at('b001'), at('eeee'), at('dc')];
const keys = deriveShieldedKeys(new Uint8Array(64).fill(5), evmChain(8453));
const SALT = pad('0x5a17');
const PUBLISHED = ETH / 1_000n;

const relayer = (tail: string, fee = PUBLISHED): RelayerListing => ({
  ...{ address: at(tail), url: `https://${tail}.example` },
  feeByChain: { '8453': { [NATIVE_FEE_KEY]: fee } },
});
const crossing = {
  ...{ contract: ACCOUNTS, toChain: 56, takeToken: word(USDC), receiver: zeroHash, salt: SALT },
};
/** A proof of nothing but its amount. */
const deposit = ({ amount }: { amount: bigint }) =>
  Promise.resolve({
    ...{ kind: 'deposit', to: POOL, data: '0x1234', value: amount, nullifiers: [] },
    fees: { moorFee: depositFeeOf(amount), relayerFee: 0n, refund: 0n },
    extData: { extAmount: amount, deadline: 2_000_000_000n },
  } as unknown as PreparedTransaction);
let transfers: object[];
let relayers: RelayerListing[];
let ran: { relay: LocalRelay | null; gas: bigint | undefined }[];

const engine = () => {
  return evmCrossings<never>({
    ...{ id: 'base', chainId: 8453, pool: POOL, wrappedNative: WETH, keys },
    at: { accounts: ACCOUNTS, stable: USDC, prices: 'https://quotes.example' },
    router: () => Promise.resolve(at('a1')),
    scanner: { transfers: () => transfers } as never,
    ...{ builder: {} as never, deposit, read: {} as never },
    quoteRoute: (_, to, amount) =>
      Promise.resolve({
        amountOut: to === WETH ? (amount * 10n ** 12n) / 3_000n : (amount * 3_000n) / 10n ** 12n,
        ...{ via: [], label: '', hops: [{ version: 3, fee: 500 }] as unknown as Route['hops'] },
      }),
    usd: (token) => (token === 'ETH' ? 3_000 : token === 'USDC' ? 1 : null),
    tokenAddress: (token) => (token === 'USDC' ? USDC : zeroAddress),
    tokenOf: (address) =>
      address === zeroAddress ? 'ETH' : getAddress(address) === USDC ? 'USDC' : null,
    decimalsOf: (token) => (token === 'USDC' ? 6 : 18),
    listRelayers: () => relayers,
    early: { start: () => undefined, take: () => Promise.resolve(null), drop: () => undefined },
    paying: {
      runOne: (_: unknown, _build: unknown, way: { relay: LocalRelay | null }, gas?: bigint) => {
        ran.push({ relay: way.relay, gas });
        return Promise.resolve({
          ...{ txHash: pad('0x7a'), relayer: null, proofSeconds: 1, proofs: 1 },
          tx: { extData: { extAmount: 1_000n }, fees: { moorFee: 3n } } as PreparedTransaction,
        } as never);
      },
    } as never,
  });
};

beforeEach(() => {
  [transfers, ran, relayers] = [[], [], [relayer('01'), relayer('02')]];
});

describe('the swaps between chains of one EVM chain', () => {
  it('knows its own from the withdrawals the scan found', () => {
    const withdrawal = { token: USDC, amount: 5n, time: 9n, transactionHash: pad('0x1') };
    transfers = [
      { ...withdrawal, crossing },
      // One of another contract, and an ordinary withdrawal.
      { ...withdrawal, crossing: { ...crossing, contract: at('0d') } },
      withdrawal,
    ];
    expect(engine().noted()).toEqual([
      { crossing, token: word(USDC), amount: 5n, time: 9, hash: pad('0x1') },
    ]);
  });

  it('finds both accounts of one from the key and its salt', () => {
    const { accountOf } = engine();
    for (const side of ['departure', 'arrival'] as const)
      expect(accountOf(keys.spending, SALT, side)).toBe(
        word(crossingAccount(ACCOUNTS, keys.spending, SALT, side)),
      );
  });

  it.each([
    // ETH on Robinhood Chain sold for a dollar coin and handed to deBridge, the largest order.
    ['a departure', CROSSING_GAS.leave, 2_012_305n],
    // A dollar coin on Base, sold in part for the fee.
    ['an arrival', CROSSING_GAS.putIn, 1_837_530n],
  ])('pays at once for the gas a relayer sets on %s with a sale', (_, paid, limit) => {
    expect(paid).toBeGreaterThanOrEqual(limit);
    expect(paid).toBeLessThan((limit * 105n) / 100n);
  });

  it('does not take a stranger’s dust for money that arrived', () => {
    const { isWorth } = engine();
    expect(isWorth(word(USDC), 49_999n)).toBe(false);
    expect(isWorth(word(USDC), 50_000n)).toBe(true);
    expect(isWorth(zeroHash, ETH / 100_000n)).toBe(false);
    // Nobody says what this one is worth, so it is not passed over.
    expect(isWorth(word(at('77')), 1n)).toBe(true);
  });

  it('brings money in through a relayer it draws, without asking, unless the fee ran away', async () => {
    const put = { owner: keys.spending, salt: SALT, side: 'arrival' as const };
    const done = await engine().putIn(
      { ...put, held: { token: word(USDC), amount: 1_000n } },
      () => undefined,
    );
    expect(done).toEqual({ txHash: pad('0x7a'), amount: 997n });
    const [{ relay, gas }] = ran as [{ relay: LocalRelay; gas: bigint }];
    expect(gas).toBe(CROSSING_GAS.putIn);
    expect(relay.order.map(({ address }) => address).sort()).toEqual([at('01'), at('02')]);
    const rise = (newFee: number) =>
      relay.confirmFeeIncrease({ previousFee: 10, newFee, relayer: at('02') });
    expect(await Promise.all([rise(20), rise(21)])).toEqual([true, false]);
  });
});

describe('what an arrival leaves', () => {
  const fee = feeForGas(PUBLISHED, CROSSING_GAS.putIn);

  it('is the native coin less the relayer’s and Moor’s fee', async () => {
    const rest = ETH - (fee * 12n) / 10n;
    expect(await engine().left(zeroHash, ETH)).toBe(rest - depositFeeOf(rest));
  });

  it('is less on a network that gets dearer, where the step for that is signed at all', async () => {
    const rest = ETH - fee * 3n;
    expect(await engine().left(zeroHash, ETH, true)).toBe(rest - depositFeeOf(rest));
    const little = fee * 2n;
    expect(await engine().left(zeroHash, little, true)).toBe(await engine().left(zeroHash, little));
  });

  it('is a token less what has to be sold of it for the fee', async () => {
    const left = await engine().left(word(USDC), 100_000_000n);
    const dollars = ((Number(fee) * 1.2) / 1e18) * 3_000;
    expect(Number(left) / 1e6).toBeLessThan(100 - dollars);
    expect(Number(left) / 1e6).toBeGreaterThan(100 - dollars * 1.1 - 0.5);
  });

  it('is not promised while no relayer can bring it in', async () => {
    relayers = [];
    await expect(engine().left(zeroHash, ETH)).rejects.toThrow(/No relayer/);
  });

  it('is refused when the fees take all of it', async () => {
    await expect(engine().left(word(USDC), 1_000n)).rejects.toThrow(/fees are more/);
  });
});

describe('money on its way', () => {
  const fee = feeForGas(PUBLISHED, CROSSING_GAS.putIn);
  const leave = (amount: bigint, tail = '02', chain = 8453) =>
    engine().waiting!({
      ...{ owner: keys.spending, salt: SALT, side: 'arrival' },
      coins: [{ token: zeroHash, amounts: [amount] }],
      by: { chain, relayer: at(tail).toLowerCase(), job: '5f0c' },
    });
  let asked: { url: string; body: { waitsFor: unknown; run: unknown } | null }[];
  let answer: unknown;
  beforeEach(() => {
    [asked, answer] = [[], { id: '77aa', status: 'waiting' }];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const body = JSON.parse(
        (init?.body as string | undefined) ?? 'null',
      ) as (typeof asked)[0]['body'];
      asked.push({ url, body });
      return Promise.resolve(Response.json(answer));
    });
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('is left with the relayer that sent the swap, for a fee with room in it', async () => {
    const [step] = await leave(ETH)(0);
    const waitsFor = { job: '5f0c', token: zeroAddress, amount: String(ETH) };
    expect(asked).toMatchObject([{ url: 'https://02.example/v1/relay', body: { waitsFor } }]);
    const paid = (fee * 12n) / 10n;
    expect(step).toMatchObject({
      ...{ token: zeroHash, amount: ETH - paid - depositFeeOf(ETH - paid) },
    });
    expect(await step!.ran()).toBe(false);
    answer = { id: '77aa', status: 'confirmed' };
    expect(await step!.ran()).toBe(true);
    expect(asked.at(-1)!.url).toBe('https://02.example/v1/status/77aa');
  });

  it('is offered again as it was signed when the relayer missed it or its answer was lost', async () => {
    const answers = vi.fn(fetch);
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      answers.mock.calls.length < 2
        ? answers(url, init).then(() => Promise.reject(new TypeError()))
        : answers(url, init),
    );
    const round = leave(ETH);
    await expect(round(0)).rejects.toThrow(/No relayer/);
    await expect(round(0)).rejects.toThrow(/No relayer/);
    expect(await round(0)).toHaveLength(1);
    expect(asked).toHaveLength(3);
    // The relayer knows the same step again, and has room for only so many of one swap.
    expect(asked[1]).toEqual(asked[0]);
    expect(asked[2]).toEqual(asked[0]);
  });

  it('is signed for a dearer network as well', async () => {
    const round = leave(ETH);
    const amounts = (await Promise.all([1, 2].map(round))).map(([step]) => step!.amount);
    const rest = [fee * 3n, fee * 10n].map((cost) => ETH - cost - depositFeeOf(ETH - cost));
    expect(amounts).toEqual(rest);
  });

  it('stays with the page when that relayer does not serve this chain or the fee takes it all', async () => {
    await expect(leave(ETH, '03')(0)).rejects.toThrow(/No relayer/);
    await expect(leave(fee)(0)).rejects.toThrow(/fees are more/);
    expect(asked).toEqual([]);
    expect(await leave(fee * 2n)(2)).toEqual([]);
  });

  it('from Solana is left with the first relayer whose operator sent it there', async () => {
    const refusal = {
      error: { code: 'unsupported_transaction', reason: 'no_departure', message: '' },
    };
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      asked.push({ url, body: JSON.parse(init?.body as string) as (typeof asked)[0]['body'] });
      return Promise.resolve(
        url.includes('01.example')
          ? Response.json(refusal, { status: 422 })
          : Response.json({ id: '77aa', status: 'waiting' }),
      );
    });
    const round = leave(ETH, 'ff', 101);
    expect(await round(0)).toHaveLength(1);
    expect(await round(1)).toHaveLength(1);
    const waitsFor = { from: 101, job: '5f0c', amount: String(ETH) };
    expect(asked).toMatchObject([
      { url: 'https://01.example/v1/relay', body: { waitsFor } },
      { url: 'https://02.example/v1/relay', body: { waitsFor } },
      { url: 'https://02.example/v1/relay', body: { waitsFor } },
    ]);
    relayers = [relayer('01')];
    await expect(leave(ETH, 'ff', 101)(0)).rejects.toThrow(/No relayer/);
  });

  it('from Solana is offered again when the relayer that knows it did not answer', async () => {
    let isDown = true;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      asked.push({ url, body: JSON.parse(init?.body as string) as (typeof asked)[0]['body'] });
      if (url.includes('02.example'))
        return isDown
          ? Promise.reject(new TypeError())
          : Promise.resolve(Response.json({ id: '77aa', status: 'waiting' }));
      const error = { code: 'unsupported_transaction', reason: 'no_departure', message: '' };
      return Promise.resolve(Response.json({ error }, { status: 422 }));
    });
    const round = leave(ETH, 'ff', 101);
    await expect(round(0)).rejects.toThrow(/No relayer/);
    isDown = false;
    expect(await round(0)).toHaveLength(1);
    expect(asked.map(({ url }) => new URL(url).host)).toEqual([
      ...['01.example', '02.example', '01.example', '02.example'],
    ]);
  });

  it('is known to have come in once the scan found its deposit', () => {
    const account = crossingAccount(ACCOUNTS, keys.spending, SALT, 'arrival');
    const came = { kind: 'deposit', token: USDC, amount: 5n, account };
    transfers = [came, { ...came, account: at('0d') }, { ...came, kind: 'withdrawal' }];
    expect(engine().deposited(word(account))).toEqual([{ token: word(USDC), amount: 5n }]);
  });
});
