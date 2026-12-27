import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

import { nowSeconds } from '../components/chain/useNow';
import { NETWORKS } from '../lib/onchain';
import { chainOf, relayerBand, relayerChoices, type ChainId, type Symbol } from '../lib/market';
import { usePrices } from '../lib/prices';
import { fetchHealth, useRegistry, type FeeDoc, type RelayerHealth } from '../lib/registry';
import { unstakeState } from '../lib/relayers';
import { URL_COPY, hostTaken, probeOk, urlProblem } from '../lib/relayerUrl';
import { feeText } from './rules';
import type { FeeProbe } from './useRelayers';

export type FeeRead = { kind: 'loading' } | { kind: 'ok'; doc: FeeDoc } | { kind: 'fail' };

/** Asks the relayer for its fee list once per URL, as the app does before offering it. */
export function useFeeDoc(url: string, probe: FeeProbe): FeeRead {
  const [read, setRead] = useState<{ url: string; read: FeeRead }>({
    url,
    read: { kind: 'loading' },
  });
  useEffect(() => {
    let live = true;
    void probe(url).then(
      (doc) => live && setRead({ url, read: doc ? { kind: 'ok', doc } : { kind: 'fail' } }),
    );
    return () => {
      live = false;
    };
  }, [url, probe]);
  return read.url === url ? read.read : { kind: 'loading' };
}

export type HealthRead = { kind: 'loading' } | ({ kind: 'ok' } & RelayerHealth) | { kind: 'fail' };

const HEALTH_MS = 30_000;

/** Asks a relayer how it is on `chain`, and again every 30 seconds while the page is in front. */
export function useHealth(url: string | null, chain: ChainId = 'robinhood'): HealthRead {
  const [read, setRead] = useState<HealthRead>({ kind: 'loading' });
  useEffect(() => {
    if (!url) return;
    let live = true;
    const ask = () => fetchHealth(url, NETWORKS[chain].chainId);
    const refresh = async () => {
      // One lost request is more often the visitor's connection than the relayer.
      const health = (await ask()) ?? (await ask());
      if (live) setRead(health ? { kind: 'ok', ...health } : { kind: 'fail' });
    };
    const keepUp = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    const t = setInterval(keepUp, HEALTH_MS);
    document.addEventListener('visibilitychange', keepUp);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', keepUp);
    };
  }, [url, chain]);
  return read;
}

/**
 * Whether the server at a relayer's URL gives the address it is listed under as its own. The listing names the server and
 * the server names the address back, so neither can borrow the other's name. Undefined until it has answered.
 */
export function answersAs(health: HealthRead, address: string): boolean | undefined {
  if (health.kind === 'loading') return undefined;
  return health.kind === 'ok' && health.relayer === address.toLowerCase();
}

/**
 * What each relayer on `chain` charges in the native coin, from the fee lists the app already holds to pick one:
 * undefined while those are being read, null for a relayer it has no fee from.
 */
export function useOfferedFees(chain: ChainId) {
  const { status } = useRegistry();
  const { native } = chainOf(chain);
  const fees = new Map(relayerChoices(chain, native).map((r) => [r.id, r.fee]));
  const missing = status === 'loading' ? undefined : null;
  return { native, feeOf: (address: string) => fees.get(address.toLowerCase()) ?? missing };
}

/**
 * How likely each relayer on `chain` is to be drawn first, from 0 to 1: the same for all that go first, and 0 for one
 * the app asks only after them or not at all. Undefined while the fee lists are being read.
 */
export function useChances(chain: ChainId) {
  const { status } = useRegistry();
  const first = new Set(relayerBand(chain, chainOf(chain).native).map((r) => r.id));
  return (address: string) => {
    if (status === 'loading') return undefined;
    return first.has(address.toLowerCase()) ? 1 / first.size : 0;
  };
}

/** What a relayer charges for one transaction: undefined while it is being asked, null when it names no fee. */
export type RowFeeValue = number | null | undefined;

/** The fee as the row shows it, for its label too; null while there is nothing to say yet. */
export function useFeeText(fee: RowFeeValue, token: Symbol): string | null {
  const { status } = usePrices();
  if (fee === null) return '—';
  // The coin amount would only flash by before its dollar value.
  if (fee === undefined || status === 'loading') return null;
  return feeText(fee, token);
}

export const PROBE_IDLE_MS = 600;

export type ProbeState =
  { kind: 'idle' } | { kind: 'checking' } | { kind: 'ok'; text: string } | { kind: 'fail' };

/**
 * The URL form's checks: the first problem (blocks), a shared-host warning (does not), and an optional fee-list check
 * that never blocks registering. The check runs on request, or once after the field loses focus and sits idle.
 */
export function useUrlCheck({
  url,
  current = null,
  others,
  me,
  allowLocalHttp,
  probe,
}: {
  url: string;
  current?: string | null;
  others: readonly { address: string; host: string | null }[];
  me: string | null;
  allowLocalHttp: boolean;
  probe: FeeProbe;
}) {
  const problem = urlProblem(url, { allowLocalHttp, current });
  const warning = url && !problem && hostTaken(url, others, me) ? URL_COPY.sharedHost : null;
  const [result, setResult] = useState<{ url: string; state: ProbeState }>({
    url,
    state: { kind: 'idle' },
  });
  const state: ProbeState = result.url === url ? result.state : { kind: 'idle' };
  const latest = useRef(url);
  useEffect(() => {
    latest.current = url;
  }, [url]);

  const check = useCallback(() => {
    if (!url || problem) return;
    const target = url;
    setResult({ url: target, state: { kind: 'checking' } });
    void probe(target).then((doc) => {
      if (latest.current !== target) return;
      setResult({
        url: target,
        state: doc ? { kind: 'ok', text: probeOk(doc) } : { kind: 'fail' },
      });
    });
  }, [url, problem, probe]);

  return { problem, warning, probe: state, check, ready: !!url && !problem };
}

export type UrlCheck = ReturnType<typeof useUrlCheck>;

/**
 * A dialog's action button disables itself while it sends, and the browser then drops keyboard focus to the page,
 * where the dialog's own Escape handler can't hear it. While that's the case, Escape still closes and Tab goes back
 * into the dialog: to the action button if it can take focus, otherwise to Close.
 */
export function useDialogKeysWhenFocusLost(
  body: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const root = body.current;
      if (!root || document.activeElement !== document.body) return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const target =
          root.querySelector<HTMLElement>('.vbtn--wide:not(:disabled)') ??
          root.querySelector<HTMLElement>('.vdlg__close');
        target?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [body, open, onClose]);
}

/**
 * Whether an unstake is waiting or ready. It re-renders once, when the unlock time passes, instead of every second;
 * the countdown text ticks in its own small component.
 */
export function useUnstakeState(r: { pending: bigint; unlockAt: number }) {
  const [now, setNow] = useState(nowSeconds);
  const state = unstakeState(r, now);
  useEffect(() => {
    if (state !== 'waiting') return;
    // setTimeout overflows past about 24.8 days, so a longer wait checks again at that cap.
    const ms = Math.min(Math.max(0, (r.unlockAt - nowSeconds()) * 1000 + 50), 2 ** 31 - 1);
    const t = setTimeout(() => setNow(nowSeconds()), ms);
    return () => clearTimeout(t);
  }, [state, r.unlockAt, now]);
  return state;
}
