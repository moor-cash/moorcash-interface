import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

import type { FeeDoc } from '../lib/registry';
import { URL_COPY, hostTaken, probeOk, urlProblem } from '../lib/relayerUrl';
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
