import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { NO_ROUTE, NO_SOLANA_ROUTE, TOO_LARGE, type Symbol } from '../lib/market';
import { unlessUnanswered, untilAnswered } from '../lib/keepAsking';
import { localToken, useLocalAction } from '../lib/localAction';
import { useSession } from '../lib/session';
import type { LocalQuote } from '../private/localPool';

/** How often an idle quote refreshes. */
export const QUOTE_REFRESH_MS = 60_000;

/** Reasons a quote gives that the button can say as they are. */
const KNOWN = new Set<string>([NO_ROUTE, NO_SOLANA_ROUTE, TOO_LARGE]);

/**
 * A price for what is typed, asked for again when `input` changes or `refresh` is called. `pair` names what is traded,
 * so the last price stays on screen while only the amount moves. `ask` is null while there is nobody to ask; `source` is
 * who it asks.
 */
export function useQuote<Q>(
  source: unknown,
  pair: string,
  input: string,
  value: number,
  /** May tell a first price before the best one is known. */
  ask: ((onFirst: (quote: Q) => void) => Promise<Q | null>) | null,
  known: (e: Error) => boolean,
) {
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    pair: string;
    quote: Q | null;
    failed: string | null;
  } | null>(null);
  const [silent, setSilent] = useState('');
  const key = `${pair}:${input}:${tick}`;
  const asks = !!ask && value > 0;
  const read = useEffectEvent(
    (onFirst: (quote: Q) => void) => ask?.(onFirst) ?? Promise.resolve(null),
  );
  const words = useEffectEvent((e: unknown) =>
    e instanceof Error && known(e) ? e.message : 'quote-failed',
  );
  useEffect(() => {
    if (!asks) return;
    let live = true;
    let isSettled = false;
    const show = (quote: Q | null) => {
      if (live) setResult({ key, pair, quote, failed: null });
    };
    const timer = window.setTimeout(() => {
      const askOnce = () =>
        read((first) => !isSettled && show(first)).catch((e: unknown) => {
          unlessUnanswered(e);
          throw e;
        });
      untilAnswered(askOnce, { wanted: () => live, onMiss: () => live && setSilent(key) })
        .then((quote) => {
          isSettled = true;
          show(quote);
        })
        .catch((e: unknown) => {
          if (live) setResult({ key, pair, quote: null, failed: words(e) });
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [source, asks, key, pair]);
  const current = result?.key === key ? result : null;
  // No pool, no router: nothing is on its way, so the Buy side stays empty instead of spinning.
  const loading = asks && !current;
  // Stable, so the refresh ring's timer is not restarted by every keystroke's render.
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  // While the next quote loads, the last one for the same pair stays on screen, faded. Blanking it would empty the
  // Buy side and fold the details away on every keystroke, then open them again a moment later.
  const previous = loading && result?.pair === pair ? result.quote : null;
  // Nobody answers. The price is asked for again until somebody does, and an old one cannot be used until then.
  const missed = loading && silent === key;
  const waiting = missed ? 'Waiting for the network…' : 'Getting a quote…';
  return {
    quote: current?.quote ?? null,
    previous,
    failed: current?.failed ?? null,
    loading,
    /** What the button says while there is no price to use. */
    waiting: loading && (missed || !previous) ? waiting : null,
    refresh,
  };
}

/** The router's price for what is typed. */
export function useLocalQuote(from: Symbol, to: Symbol, amount: string, relayFee: number) {
  const { pool } = useLocalAction();
  const { chain } = useSession();
  return useQuote<LocalQuote>(
    pool,
    `${chain}:${from}>${to}`,
    `${amount}:${relayFee}`,
    parseFloat(amount) || 0,
    pool && (() => pool.quoteSwap(localToken(from), localToken(to), amount, relayFee)),
    (e) => KNOWN.has(e.message),
  );
}
