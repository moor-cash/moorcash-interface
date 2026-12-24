import { useCallback, useEffect, useState } from 'react';
import {
  NO_ROUTE,
  TOO_LARGE,
  VAULT_FULL,
  VAULT_SHORT,
  tokenInfo,
  type ChainId,
  type Symbol,
} from '../lib/market';
import { untilAnswered } from '../lib/keepAsking';
import { localToken, useLocalAction } from '../lib/localAction';
import { NETWORKS } from '../lib/onchain';
import { useSession } from '../lib/session';
import type { LocalQuote } from '../private/localPool';

/** How often an idle quote refreshes. */
export const QUOTE_REFRESH_MS = 60_000;

/** Reasons a quote gives that the button can say as they are. */
const KNOWN = new Set<string>([NO_ROUTE, TOO_LARGE, VAULT_FULL, VAULT_SHORT]);

/** A token's base-unit decimals on a chain; market.ts decimals are display places. Native coins have 18. */
export const baseUnits = (chain: ChainId, s: Symbol) =>
  NETWORKS[chain].tokens[s]?.decimals ?? tokenInfo(s).custom?.decimals ?? 18;

/** The router's price for what is typed, read again when the pair or amount changes or the ring runs out. */
export function useLocalQuote(from: Symbol, to: Symbol, amount: string, relayFee: number) {
  const { pool } = useLocalAction();
  const { chain } = useSession();
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    pair: string;
    quote: LocalQuote | null;
    failed: string | null;
  } | null>(null);
  const [silent, setSilent] = useState('');
  const pair = `${chain}:${from}>${to}`;
  const key = `${pair}:${amount}:${relayFee}:${tick}`;
  const value = parseFloat(amount) || 0;
  useEffect(() => {
    if (!pool || !value) return;
    let live = true;
    const timer = window.setTimeout(() => {
      untilAnswered(() => pool.quoteSwap(localToken(from), localToken(to), amount, relayFee), {
        wanted: () => live,
        onMiss: () => live && setSilent(key),
      })
        .then((quote) => {
          if (live) setResult({ key, pair, quote, failed: null });
        })
        .catch((e: unknown) => {
          const known = e instanceof Error && KNOWN.has(e.message);
          if (live)
            setResult({ key, pair, quote: null, failed: known ? e.message : 'quote-failed' });
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [pool, from, to, amount, relayFee, value, key, pair]);
  const current = result?.key === key ? result : null;
  // No pool, no router: nothing is on its way, so the Buy side stays empty instead of spinning.
  const loading = !!pool && value > 0 && !current;
  // Stable, so the refresh ring's timer is not restarted by every keystroke's render.
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return {
    quote: current?.quote ?? null,
    // While the next quote loads, the last one for the same pair stays on screen, faded. Blanking it would empty the
    // Buy side and fold the details away on every keystroke, then open them again a moment later.
    previous: loading && result?.pair === pair ? result.quote : null,
    failed: current?.failed ?? null,
    loading,
    /** No node answers; the price is asked for again until one does. */
    silent: loading && silent === key,
    refresh,
  };
}
