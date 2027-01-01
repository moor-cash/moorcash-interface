import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRICE_IDS } from '../src/lib/prices';
import {
  chartUrls,
  clearPriceHistory,
  loadPriceHistory,
  parseCharts,
  usePriceHistory,
} from '../src/lib/priceHistory';

const ALL_IDS = [...new Set(Object.values(PRICE_IDS))];
const PRICED = Object.keys(PRICE_IDS).length;

/** An answer holding two prices for every coin the request asked for. */
function answer(url: string, price = 2000) {
  const ids = decodeURIComponent(new URL(url).pathname.replace('/chart/', '')).split(',');
  const coins = Object.fromEntries(
    ids.map((id) => [
      id,
      {
        prices: [
          { timestamp: 1_800_000_000, price },
          { timestamp: 1_800_000_300, price: price + 1 },
        ],
      },
    ]),
  );
  return new Response(JSON.stringify({ coins }), { status: 200 });
}

beforeEach(() => {
  clearPriceHistory();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('price chart requests', () => {
  it('asks for every tracked coin in every range, never more than the service allows', () => {
    for (const range of ['1H', '1D', '1W', '1M', '1Y', 'All'] as const) {
      const urls = chartUrls(range);
      const asked = urls.flatMap((u) => new URL(u).pathname.replace('/chart/', '').split(','));
      expect(asked.sort()).toEqual([...ALL_IDS].sort());
      for (const u of urls) {
        const q = new URL(u).searchParams;
        const coins = new URL(u).pathname.split(',').length;
        expect(coins * Number(q.get('span'))).toBeLessThanOrEqual(500);
      }
    }
  });

  it('reads at each range step', () => {
    const q = (range: '1H' | '1D' | 'All') => new URL(chartUrls(range)[0]!).searchParams;
    expect(q('1H').get('period')).toBe('1m');
    expect(q('1H').get('span')).toBe('61');
    expect(q('1D').get('period')).toBe('5m');
    expect(q('1D').get('span')).toBe('289');
    expect(q('All').get('period')).toBe('5d');
  });

  it('keeps valid prices only, oldest first, in milliseconds', () => {
    const out = parseCharts([
      {
        coins: {
          [PRICE_IDS.ETH]: {
            prices: [
              { timestamp: 20, price: 2 },
              { timestamp: 10, price: 1 },
              { timestamp: 30, price: -1 },
            ],
          },
          [PRICE_IDS.WBTC]: { prices: [{ timestamp: 10, price: 1 }] },
        },
      },
    ]);
    expect(out.ETH).toEqual([
      { t: 10_000, v: 1 },
      { t: 20_000, v: 2 },
    ]);
    expect(out.WBTC).toBeUndefined();
  });
});

describe('loading past prices', () => {
  it('fetches without cookies or referrer and shares the result', async () => {
    const fetchMock = vi.fn((url: string) => Promise.resolve(answer(url)));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => usePriceHistory('1D', true));
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.ETH?.[0]).toEqual({ t: 1_800_000_000_000, v: 2000 });
    expect(fetchMock).toHaveBeenCalledTimes(chartUrls('1D').length);
    for (const [, init] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    }
    expect(sessionStorage.getItem('moor:prices:1D')).toContain('"ETH"');

    // A second reader inside the freshness window reuses the prices.
    const again = renderHook(() => usePriceHistory('1D', true));
    expect(again.result.current?.ETH).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(chartUrls('1D').length);
  });

  it('reuses fresh prices saved in this tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => Promise.resolve(answer(url, 5))),
    );
    await loadPriceHistory('1W');
    clearPriceHistory();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => usePriceHistory('1W', true));
    expect(result.current?.USDC?.[0]?.v).toBe(5);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks again in a minute for the coins a failed request left out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const urls = chartUrls('1D');
    expect(urls.length).toBeGreaterThan(1);
    const ask = vi.fn((url: string) =>
      Promise.resolve(url === chartUrls('1Y')[0] ? new Response('', { status: 503 }) : answer(url)),
    );
    vi.stubGlobal('fetch', ask);
    await loadPriceHistory('1Y');
    vi.setSystemTime(Date.now() + 61_000);
    ask.mockImplementation((url) => Promise.resolve(answer(url)));
    const { result } = renderHook(() => usePriceHistory('1Y', true));
    await waitFor(() => expect(Object.keys(result.current ?? {})).toHaveLength(PRICED));
    vi.useRealTimers();
  });

  it('gives nothing when the service fails, and asks nothing while disabled', async () => {
    const failing = vi.fn(() => Promise.resolve(new Response('busy', { status: 429 })));
    vi.stubGlobal('fetch', failing);
    await loadPriceHistory('1M');
    const { result } = renderHook(() => usePriceHistory('1M', true));
    expect(result.current).toBeNull();

    const off = vi.fn();
    vi.stubGlobal('fetch', off);
    const disabled = renderHook(() => usePriceHistory('1Y', false));
    expect(disabled.result.current).toBeNull();
    expect(off).not.toHaveBeenCalled();
  });
});
