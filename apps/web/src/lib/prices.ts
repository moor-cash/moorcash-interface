import { useEffect, useSyncExternalStore } from 'react';
import { NETWORKS } from './onchain';
import { ROBINHOOD_TOKENS, type RobinhoodSymbol } from './robinhoodTokens';
import { priceOf, setPrices, type ListedSymbol, type Symbol } from './market';
import { SOLANA_LISTED } from './bridge';
import { SOLANA_CHAIN } from './solanaChain';

/**
 * Live USD prices from the DefiLlama coins API (public, no key). The request carries only token ids, never a wallet address.
 * One id per symbol: native coins by CoinGecko id, tokens by their Ethereum (or Robinhood Chain) contract.
 */
const token = (chain: 'ethereum' | 'robinhood', s: Symbol) =>
  `${chain}:${NETWORKS[chain].tokens[s]?.address}`;

const onSolana = Object.fromEntries(
  (SOLANA_CHAIN?.tokens ?? []).map((t) => [t.symbol, `solana:${t.base58}`]),
);

export const PRICE_IDS: Record<ListedSymbol, string> = {
  ...onSolana,
  ETH: 'coingecko:ethereum',
  BNB: 'coingecko:binancecoin',
  SOL: 'coingecko:solana',
  USDC: token('ethereum', 'USDC'),
  USDT: token('ethereum', 'USDT'),
  DAI: token('ethereum', 'DAI'),
  WBTC: token('ethereum', 'WBTC'),
  USDG: token('robinhood', 'USDG'),
  ...(Object.fromEntries(
    ROBINHOOD_TOKENS.map((t) => [t.symbol, token('robinhood', t.symbol)]),
  ) as Record<RobinhoodSymbol, string>),
};

const PRICE_URL = `https://coins.llama.fi/prices/current/${[...new Set(Object.values(PRICE_IDS))].join(',')}`;
const REFRESH_MS = 30_000;
/** A swap does not wait longer than this to hear what a token is worth. */
const TOKEN_TIMEOUT_MS = 4_000;

/** 'unavailable': the feed never answered, so the app shows no dollar values rather than made-up ones. */
export type PriceFeed = { status: 'loading' | 'live' | 'unavailable'; updatedAt: number | null };

let feed: PriceFeed = { status: 'loading', updatedAt: null };
const listeners = new Set<() => void>();

function publish(next: PriceFeed) {
  feed = next;
  listeners.forEach((l) => l());
}

let inflight: Promise<void> | null = null;

/** Fetches once; on failure keeps the last good prices, if any arrived. */
export function refreshPrices() {
  inflight ??= (async () => {
    try {
      const res = await fetch(PRICE_URL, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(`Prices ${res.status}`);
      const body = (await res.json()) as { coins: Record<string, { price?: number }> };
      const next: Partial<Record<Symbol, number>> = {};
      for (const [s, id] of Object.entries(PRICE_IDS)) {
        const p = body.coins[id]?.price;
        if (typeof p === 'number' && p > 0) next[s] = p;
      }
      if (!Object.keys(next).length) throw new Error('No prices in response');
      setPrices(next);
      publish({ status: 'live', updatedAt: Date.now() });
    } catch {
      if (feed.status === 'loading') publish({ status: 'unavailable', updatedAt: null });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** A token on Solana by its address, for the swaps that end there (ADR-0058). Null when the feed does not know it. */
export async function solanaTokenPrice(mint: string): Promise<number | null> {
  const listed = SOLANA_LISTED.find((t) => t.mint === mint);
  const known = listed && priceOf(listed.symbol);
  if (known) return known;
  const id = `solana:${mint}`;
  const res = await fetch(`https://coins.llama.fi/prices/current/${id}`, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
  });
  const body = (await res.json()) as { coins?: Record<string, { price?: unknown }> };
  const price = body.coins?.[id]?.price;
  return typeof price === 'number' && price > 0 ? price : null;
}

/** Polls while the tab is visible; mount once near the root. Re-renders nothing by itself. */
export function usePricePolling() {
  useEffect(() => {
    let timer: number | undefined;
    // Bumped on every reschedule so a fetch that resolves after a visibility change cannot start a second timer chain.
    let run = 0;
    const tick = () => {
      window.clearTimeout(timer);
      const mine = ++run;
      if (document.visibilityState !== 'visible') return;
      void refreshPrices().then(() => {
        if (mine === run) timer = window.setTimeout(tick, REFRESH_MS);
      });
    };
    const onVisible = () => {
      window.clearTimeout(timer);
      run++;
      if (document.visibilityState !== 'visible') return;
      if (!feed.updatedAt || Date.now() - feed.updatedAt >= REFRESH_MS) tick();
      else timer = window.setTimeout(tick, REFRESH_MS - (Date.now() - feed.updatedAt));
    };
    tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      run++;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}

/** Re-renders the caller on every price update; use it only where dollar figures are drawn. */
export function usePrices() {
  return useSyncExternalStore(subscribe, () => feed);
}
