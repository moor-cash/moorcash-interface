import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgeRefusal, bridgeQuote, orderState } from '../src/lib/bridge';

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

describe('where an order is', () => {
  const state = (body: unknown, status = 200) => {
    answer(body, status);
    return orderState(`0x${'ab'.repeat(32)}`);
  };
  it('follows it from placed to arrived, or back', async () => {
    expect(await state({ errorId: 'UNKNOWN_ORDER' }, 404)).toBe('open');
    expect(await state({ status: 'Created' })).toBe('open');
    for (const status of ['Fulfilled', 'SentUnlock', 'ClaimedUnlock'])
      expect(await state({ status })).toBe('arrived');
    expect(await state({ status: 'SentOrderCancel' })).toBe('cancelled');
    expect(await state({ status: 'ClaimedOrderCancel' })).toBe('returned');
    await expect(state({ errorId: 'INTERNAL_SERVER_ERROR' }, 500)).rejects.toThrow();
  });
});
