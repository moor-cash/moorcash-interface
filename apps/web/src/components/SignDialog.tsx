import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { AutoHeight } from './AutoHeight';
import { CloseLinear } from './icons';
import { Overlay } from './Overlay';
import { FadeRow, Swap } from './Presence';
import { isUserRejection } from '../lib/onchain';
import { useSession } from '../lib/session';
import { useLastBalance } from '../swap/lastBalance';
import { OpenSign, OpenTab } from '../swap/connect';
import '../ux-sign.css';

const SIGN_TITLE = 'Open your private balance';

/** Most balances open sooner than this, and then nothing else is worth offering. */
const LONG_WAIT_MS = 3_000;

/** One short line for the dialog; wallet and engine errors can run to several lines of detail. */
function signErrorText(e: unknown) {
  if (isUserRejection(e)) return 'You rejected the signature. Nothing was opened.';
  const text = e instanceof Error ? e.message.split('\n')[0] : '';
  return text || 'Could not open your private balance.';
}

/**
 * Provides OpenSign: the wallet is asked at the press, and a dialog over the page waits for it, then closes itself
 * once the balance is open, so the page under it simply shows the unlocked figures.
 */
export function SignProvider({
  onConnect,
  children,
}: {
  onConnect: () => void;
  children: ReactNode;
}) {
  const { connected, walletAddress, openLocal, opening, deposits } = useSession();
  const openTab = useContext(OpenTab);
  // The session object changes on every balance read; read through a ref, OpenSign stays one function for good and
  // the buttons that use it do not re-render with the figures.
  const latest = useRef({ connected, openLocal, onConnect });
  useEffect(() => {
    latest.current = { connected, openLocal, onConnect };
  });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  // Each press is an attempt; one that was closed or replaced must not close or mark the dialog when it settles.
  const attempt = useRef(0);
  // The wallet's request stays open after the dialog closes; opening again waits on it rather than asking twice.
  const pending = useRef<Promise<void> | null>(null);

  const sign = useCallback(() => {
    const { openLocal } = latest.current;
    if (!openLocal) return;
    const id = ++attempt.current;
    setError('');
    let request = pending.current;
    if (!request) {
      const fresh = openLocal();
      pending.current = request = fresh;
      fresh
        .catch(() => {})
        .finally(() => {
          if (pending.current === fresh) pending.current = null;
        });
    }
    request.then(
      () => {
        if (attempt.current === id) setOpen(false);
      },
      (e: unknown) => {
        if (attempt.current === id) setError(signErrorText(e));
      },
    );
  }, []);

  const start = useCallback(() => {
    const { connected, openLocal, onConnect } = latest.current;
    if (!connected) {
      onConnect();
      return;
    }
    if (!openLocal) return;
    setOpen(true);
    sign();
  }, [sign]);

  const close = useCallback(() => {
    attempt.current++;
    setOpen(false);
  }, []);

  // A wallet that disconnects or changes mid-request takes the dialog with it: that request is not for this one.
  useEffect(
    () => () => {
      attempt.current++;
      pending.current = null;
      setOpen(false);
    },
    [walletAddress],
  );
  if (open && !connected) setOpen(false);

  return (
    <OpenSign.Provider value={start}>
      {children}
      <Overlay open={open} onClose={close} label={SIGN_TITLE} desktop="modal" className="sigdlg">
        <SignBody
          error={error}
          waiting={
            opening === 'silent'
              ? 'Waiting for the network'
              : opening === 'checking'
                ? 'Checking your private balance'
                : opening === 'reading'
                  ? 'Reading your private balance'
                  : 'Confirm in your wallet'
          }
          onRetry={sign}
          onClose={close}
          onDeposit={
            deposits &&
            openTab &&
            (() => {
              close();
              openTab('deposit');
            })
          }
        />
      </Overlay>
    </OpenSign.Provider>
  );
}

function SignBody({
  error,
  waiting,
  onRetry,
  onClose,
  onDeposit,
}: {
  error: string;
  waiting: string;
  onRetry: () => void;
  onClose: () => void;
  /** Goes to the deposit form, which works while the balance is still being read; null before that. */
  onDeposit: (() => void) | null;
}) {
  const failed = !!error;
  const canDeposit = !!onDeposit;
  const last = useLastBalance();
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!canDeposit) return;
    const timer = setTimeout(() => setLong(true), LONG_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [canDeposit]);
  return (
    <AutoHeight>
      <div className="sigdlg__body">
        <button type="button" className="sigdlg__close" aria-label="Close" onClick={onClose}>
          <CloseLinear size={20} aria-hidden="true" />
        </button>
        {/* The Moor app icon, the same tile as the tab and home-screen icon. The spinner below carries the waiting. */}
        <img
          className="sigdlg__seal"
          src="/brand/moor-app-icon.svg"
          width={64}
          height={64}
          alt=""
        />
        <h2 className="sigdlg__title">{SIGN_TITLE}</h2>
        <Swap k={failed ? 'failed' : waiting} as="div" className="sigdlg__status" y={4}>
          {failed ? (
            <p className="sigdlg__err" role="alert">
              {error}
            </p>
          ) : (
            <p className="sigdlg__wait" role="status">
              <span className="spin spin--sm" aria-hidden="true" />
              {waiting}
            </p>
          )}
        </Swap>
        <FadeRow show={!failed && !!last} className="sigdlg__last">
          {last && `${last}. Updating…`}
        </FadeRow>
        <FadeRow show={failed} className="sigdlg__retry">
          <button type="button" className="act act--primary" onClick={onRetry}>
            Try again
          </button>
        </FadeRow>
        <FadeRow show={!failed && long} className="sigdlg__retry">
          <button type="button" className="act act--quiet" onClick={onDeposit ?? undefined}>
            Deposit while it opens
          </button>
        </FadeRow>
      </div>
    </AutoHeight>
  );
}
