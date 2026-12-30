import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgeRefusal, bridgeQuote, cancelTransaction } from '../src/lib/bridge';
import { unanswered } from '../src/lib/keepAsking';

const SOL = '11111111111111111111111111111111';
const STABLE = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';

const answer = (body: unknown, status = 200) => {
  const asked = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
  vi.stubGlobal('fetch', asked);
  return asked as unknown as { mock: { calls: [string, RequestInit][] } };
};
afterEach(() => vi.unstubAllGlobals());

const quote = (over: Record<string, unknown> = {}) => ({
  estimation: {
    dstChainTokenOut: {
      symbol: 'SOL',
      name: 'Solana',
      decimals: 9,
      amount: '1670000000',
      recommendedAmount: '1665600000',
      recommendedApproximateUsdValue: 99.15,
      ...over,
    },
  },
  order: { approximateFulfillmentDelay: 10 },
});
const ask = () => bridgeQuote({ chainId: 4663, stable: STABLE, amount: 100_000_000n, mint: SOL });

describe('the price of a swap to Solana', () => {
  // The form asks again by itself after silence, and only after silence.
  it('tells a bridge out of reach from one that says no', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    expect(unanswered(await ask().catch((e: unknown) => e))).toBe(true);
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>', { status: 502 })));
    expect(unanswered(await ask().catch((e: unknown) => e))).toBe(true);
    answer({ errorId: 'INVALID_QUERY_PARAMETERS', errorMessage: 'no' }, 400);
    expect(unanswered(await ask().catch((e: unknown) => e))).toBe(false);
  });

  it('is what the bridge recommends to ask for, not the most it could pay', async () => {
    const asked = answer(quote());
    const got = await ask();
    expect(got.out).toBe(1_665_600_000n);
    expect(got.token).toEqual({ mint: SOL, symbol: 'SOL', name: 'Solana', decimals: 9 });
    expect(got.price).toBeCloseTo(59.53, 2);
    expect(got.seconds).toBe(10);
    const [url, init] = asked.mock.calls[0]!;
    expect(new URL(url).searchParams.get('dstChainId')).toBe('7565164');
    expect(init).toMatchObject({ referrerPolicy: 'no-referrer', credentials: 'omit' });
  });

  it('says why the bridge will not take it, and only then', async () => {
    answer({ errorId: 'ERROR_LOW_GIVE_AMOUNT', errorCode: 11 }, 400);
    await expect(ask()).rejects.toThrow(new BridgeRefusal('Too little to send to Solana'));
    answer({ errorId: 'NOT_A_TOKEN', errorCode: 152 }, 400);
    await expect(ask()).rejects.toThrow(new BridgeRefusal('That is not a token on Solana'));
    answer(quote({ recommendedAmount: '0' }));
    await expect(ask()).rejects.toBeInstanceOf(BridgeRefusal);
    for (const [body, status] of [
      [{ errorId: 'INTERNAL_SERVER_ERROR' }, 500],
      [{}, 502],
      [quote({ recommendedAmount: 'lots' }), 200],
      [quote({ decimals: 77 }), 200],
    ] as const) {
      answer(body, status);
      const error: unknown = await ask().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(BridgeRefusal);
    }
  });
});

describe('how an order is cancelled', () => {
  const cancelled = (body: unknown, status = 200) => {
    answer(body, status);
    return cancelTransaction(`0x${'ab'.repeat(32)}`);
  };
  it('is the transaction the bridge prepares, or its refusal', async () => {
    expect(await cancelled({ data: '0x0102' })).toEqual(Uint8Array.of(1, 2));
    await expect(cancelled({ errorId: 'ORDER_ALREADY_FULFILLED' }, 400)).rejects.toThrow(
      'ORDER_ALREADY_FULFILLED',
    );
    for (const data of [undefined, 'AQID', 7, '0xzz'])
      await expect(cancelled({ data })).rejects.toThrow('did not say how');
  });
});
