import { CheckCircleLinear, CheckLinear, CloseLinear } from './icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDialogFocus, useExit } from '../lib/hooks';
import { chainOf, fmt, priceOf, usd } from '../lib/market';
import { useSession } from '../lib/session';
import { gasPrice, isUserRejection } from '../lib/onchain';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { Shield } from './Shield';
import { Term } from './InfoTip';
import { AutoHeight } from './AutoHeight';
import { Reveal, Swap } from './Presence';
import { DURATION, EASE_OUT } from '../lib/motion';

export type ReviewRow = {
  label: string;
  value: ReactNode;
  strong?: boolean;
  /** Puts a (?) after the label; a caution tone draws (!) for things that cost privacy. */
  tip?: ReactNode;
  tone?: 'info' | 'caution';
};

type Props = {
  title: string;
  rows: ReviewRow[];
  /** One plain sentence on what an onlooker can see; the shield shows whether the action is private or public. */
  privacy?: { kind: 'public' | 'private'; text: string };
  /** Small print under the button, e.g. which fees the quote already includes. */
  footnote?: string | undefined;
  /** Rough gas units for this kind of transaction, used for the cost estimate. */
  gasUnits?: number;
  /** A pool withdrawal that a relayer can submit; the relayer then pays the gas out of its fee. */
  relayed?: boolean;
  /** Shown under the rows. */
  after?: ReactNode;
  /**
   * Set when no relayer can send it: the confirm stays blocked with `reason`, and only the separate "Send from my
   * wallet" control, under `warning`, sends it from the wallet.
   */
  fromWallet?: { reason: string; warning: string } | undefined;
  confirmLabel: string;
  doneText: ReactNode;
  /** Talks to the wallet: reports each step through `progress`, resolves when sent, throws if it failed or was refused. */
  onConfirm: (progress: (note: string) => void) => Promise<void>;
  /** Runs when the user dismisses the success state; the place to clear the form. */
  onFinished?: () => void;
  onClose: () => void;
};

/** One line of the progress list; "Combining notes (2 of 8): Proving…" groups under its prefix. */
type Stage = { name: string; detail: string };
const stageOf = (note: string): Stage => {
  const at = note.indexOf(': ');
  return at > 0 && at < 40
    ? { name: note.slice(0, at), detail: note.slice(at + 2) }
    : { name: note, detail: '' };
};

/** Wallet and node errors carry raw hex and library versions; people need the one line that says what to do. */
const plainError = (e: unknown): string => {
  const err = e as { shortMessage?: string; message?: string } | null;
  const text = err?.shortMessage || err?.message || '';
  if (/insufficient funds/i.test(text))
    return 'Your wallet does not have enough for this amount plus network gas. Nothing was sent.';
  return text ? text.split('\n')[0]! : 'Something went wrong. Nothing was sent.';
};

/** Last look before the wallet signs: amounts, costs, and exactly what becomes public. */
export function Review({
  title,
  rows,
  privacy,
  footnote,
  gasUnits = 200_000,
  relayed,
  after,
  fromWallet,
  confirmLabel,
  doneText,
  onConfirm,
  onFinished,
  onClose,
}: Props) {
  const [step, setStep] = useState<'review' | 'signing' | 'rejected' | 'failed' | 'done'>('review');
  const [trail, setTrail] = useState<Stage[]>([]);
  const [error, setError] = useState('');
  const [walletChosen, setWalletChosen] = useState(false);
  const blocked = !!fromWallet && !walletChosen;
  const { chain, settings } = useSession();
  // Gas cost in the native coin, or null if the RPC failed; converted to dollars at render so it follows live prices.
  const [gasNative, setGasNative] = useState<number | null | undefined>(undefined);

  // Live gas price from the chain's RPC times typical gas units.
  useEffect(() => {
    let live = true;
    gasPrice(chain, settings.rpc || undefined)
      .then((p) => {
        if (live) setGasNative(p * gasUnits);
      })
      .catch(() => {
        if (live) setGasNative(null);
      });
    return () => {
      live = false;
    };
  }, [chain, settings.rpc, gasUnits]);
  const native = chainOf(chain).native;
  const nativePrice = priceOf(native);
  const gas =
    gasNative === undefined
      ? null
      : gasNative === null
        ? 'Shown in your wallet'
        : nativePrice === null
          ? `≈ ${fmt(gasNative, 6)} ${native}`
          : `≈ ${usd(Math.max(gasNative * nativePrice, 0.01))}`;
  const panel = useRef<HTMLDivElement>(null);
  useDialogFocus(panel);
  const close = () => {
    if (step === 'done') onFinished?.();
    onClose();
  };
  const [leaving, leave] = useExit(close);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && step !== 'signing') closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step]);

  const report = (note: string) => {
    const next = stageOf(note);
    setTrail((t) => {
      const last = t[t.length - 1];
      return last?.name === next.name ? [...t.slice(0, -1), next] : [...t, next];
    });
  };
  const sign = () => {
    setStep('signing');
    setTrail([]);
    if (!relayed) report('Confirm in your wallet…');
    onConfirm(report)
      .then(() => setStep('done'))
      .catch((e: unknown) => {
        if (isUserRejection(e)) {
          setStep('rejected');
          return;
        }
        setError(plainError(e));
        setStep('failed');
      });
  };

  const buttonText =
    step === 'signing'
      ? 'Working…'
      : blocked
        ? fromWallet.reason
        : step === 'rejected' || step === 'failed'
          ? 'Try again'
          : confirmLabel;

  return createPortal(
    <div
      className="sheet"
      role="presentation"
      data-leaving={leaving || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && step !== 'signing') leave();
      }}
    >
      <div className="sheet__stack">
        <div
          className="sheet__panel"
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-step={step}
        >
          <AutoHeight>
            <AnimatePresence mode="popLayout" initial={false}>
              {step === 'done' ? (
                <m.div
                  key="done"
                  className="sheet__body sheet__done"
                  role="status"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    transition: { duration: DURATION.med, ease: EASE_OUT },
                  }}
                >
                  <CheckCircleLinear className="moved__icon" size={48} />
                  <p>{doneText}</p>
                  <button type="button" className="act act--primary" onClick={leave} autoFocus>
                    Done
                  </button>
                </m.div>
              ) : (
                <m.div
                  key="review"
                  className="sheet__body"
                  exit={{ opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } }}
                >
                  <header className="sheet__head">
                    <h2>{title}</h2>
                    <button
                      type="button"
                      className="drawer__close"
                      aria-label="Close"
                      onClick={leave}
                      disabled={step === 'signing'}
                    >
                      <CloseLinear size={16} />
                    </button>
                  </header>
                  <dl className="sheet__rows">
                    {rows.map((r) => (
                      <div key={r.label} className={r.strong ? 'is-strong' : undefined}>
                        <dt>
                          {r.tip ? (
                            <Term
                              tip={r.tip}
                              tone={r.tone}
                              label={`About ${r.label.toLowerCase()}`}
                            >
                              {r.label}
                            </Term>
                          ) : (
                            r.label
                          )}
                        </dt>
                        <dd>{r.value}</dd>
                      </div>
                    ))}
                    {relayed ? (
                      <div>
                        <dt>Network gas</dt>
                        <dd>Paid by the relayer</dd>
                      </div>
                    ) : (
                      <div>
                        <dt>Network gas (est.)</dt>
                        <dd>{gas ?? <span className="skel skel--sm" aria-label="Estimating" />}</dd>
                      </div>
                    )}
                  </dl>
                  {after}
                  {privacy && (
                    <p className={`expo expo--${privacy.kind}`}>
                      <Shield kind={privacy.kind} size={20} />
                      <span>{privacy.text}</span>
                    </p>
                  )}
                  {blocked && (
                    <p className="expo expo--link" role="note">
                      <Shield kind="public" size={20} />
                      <span>{fromWallet.warning}</span>
                    </p>
                  )}
                  <button
                    type="button"
                    className={`act${blocked ? '' : ' act--primary'}${step === 'signing' ? ' is-busy' : ''}`}
                    onClick={sign}
                    disabled={step === 'signing' || blocked}
                    autoFocus={!blocked}
                  >
                    <Swap k={buttonText} y={3} enter={0.14} exit={0.1}>
                      {buttonText}
                    </Swap>
                  </button>
                  {blocked && (
                    <button
                      type="button"
                      className="act act--sm act--quiet"
                      onClick={() => {
                        setWalletChosen(true);
                        sign();
                      }}
                    >
                      Send from my wallet
                    </button>
                  )}
                  <Reveal show={step === 'rejected'} gap={16}>
                    <p className="sheet__err" role="alert">
                      You rejected the request in your wallet. Nothing was sent.
                    </p>
                  </Reveal>
                  <Reveal show={step === 'failed'} gap={16}>
                    <p className="sheet__err" role="alert">
                      {error}
                    </p>
                  </Reveal>
                  {footnote && <p className="sheet__gas">{footnote}</p>}
                </m.div>
              )}
            </AnimatePresence>
          </AutoHeight>
        </div>
        <AnimatePresence>
          {trail.length > 0 && (
            <m.aside
              key="trail"
              className="sheet__trail"
              aria-label="Progress"
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0, transition: { duration: DURATION.med, ease: EASE_OUT } }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } }}
            >
              <h3>Progress</h3>
              <ol aria-live="polite">
                {trail.map((s, i) => {
                  const last = i === trail.length - 1;
                  const state =
                    !last || step === 'done'
                      ? 'done'
                      : step === 'failed' || step === 'rejected'
                        ? 'failed'
                        : 'now';
                  return (
                    <li key={i} data-state={state}>
                      <span className="sheet__mark" aria-hidden="true">
                        {state === 'done' ? (
                          <CheckLinear size={12} />
                        ) : state === 'failed' ? (
                          <CloseLinear size={12} />
                        ) : (
                          <span className="spin" />
                        )}
                      </span>
                      <span className="sheet__stage">
                        {state === 'now' ? s.name : s.name.replace(/…$/, '')}
                        {state === 'now' && s.detail && <small>{s.detail}</small>}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </m.aside>
          )}
        </AnimatePresence>
      </div>
    </div>,
    document.body,
  );
}
