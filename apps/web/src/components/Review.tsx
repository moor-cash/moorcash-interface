import { CheckCircleLinear, CheckLinear, CloseLinear } from './icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDialogFocus, useExit } from '../lib/hooks';
import { chainOf, fmt, priceOf, usd } from '../lib/market';
import { useSession } from '../lib/session';
import { gasPrice, isUserRejection } from '../lib/onchain';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { Shield } from './Shield';
import { InfoTip, Term } from './InfoTip';
import { haptic } from '../lib/haptics';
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

// The sheet keeps one calm line about privacy; the full account of what is public sits behind its (i).
const PRIVACY_HEADLINE = {
  public: 'Visible onchain',
  private: 'Private, with some details onchain',
} as const;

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
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });

  // Escape plays the same short exit as the close button, so the sheet never just vanishes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && step !== 'signing') leaveRef.current();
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
      .then(() => {
        setStep('done');
        haptic('success');
      })
      .catch((e: unknown) => {
        // Saying no in the wallet is a choice, not a failure, so it gets no buzz.
        if (isUserRejection(e)) {
          setStep('rejected');
          return;
        }
        setError(plainError(e));
        setStep('failed');
        haptic('error');
      });
  };

  // The first figure, when it is a headline one, leads the sheet in large type; the rest read as one even list.
  const [first, ...others] = rows;
  const hero = first?.strong ? first : null;
  const listed = hero ? others : rows;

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
        {/* When the progress list arrives beside it, the panel glides to its new place instead of jumping. */}
        <m.div
          layout="position"
          transition={{ layout: { duration: DURATION.med, ease: EASE_OUT } }}
          className="sheet__panel"
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-step={step}
        >
          <AutoHeight>
            <div className="sheet__body">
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
              {hero && (
                <div className="sheet__hero">
                  <span>{hero.label}</span>
                  <b>{hero.value}</b>
                </div>
              )}
              <dl className="sheet__rows">
                {listed.map((r) => (
                  <div key={r.label} className={r.strong ? 'is-strong' : undefined}>
                    <dt>
                      {r.tip ? (
                        <Term tip={r.tip} tone={r.tone} label={`About ${r.label.toLowerCase()}`}>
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
                <p className={`expo expo--${privacy.kind} expo--line`}>
                  <Shield kind={privacy.kind} size={20} />
                  <span>{PRIVACY_HEADLINE[privacy.kind]}</span>
                  <InfoTip label="What is public">{privacy.text}</InfoTip>
                </p>
              )}
              {blocked && (
                <p className="expo expo--link" role="note">
                  <Shield kind="public" size={20} />
                  <span>{fromWallet.warning}</span>
                </p>
              )}
              {/* The result lands on the button itself: green, ticked, and one press closes the sheet. */}
              <button
                type="button"
                className={`act${blocked ? '' : ' act--primary'}${step === 'signing' ? ' is-busy' : ''}${step === 'done' ? ' act--done' : ''}`}
                onClick={step === 'done' ? leave : sign}
                disabled={step === 'signing' || blocked}
                autoFocus={!blocked}
                aria-live="polite"
              >
                <Swap k={step === 'done' ? 'done' : buttonText} y={3} enter={0.14} exit={0.1}>
                  {step === 'done' ? (
                    <span className="act__done">
                      <CheckCircleLinear size={20} aria-hidden="true" />
                      <span>{doneText}</span>
                    </span>
                  ) : step === 'signing' ? (
                    <span className="act__busy">
                      <span className="spin" aria-hidden="true" />
                      {buttonText}
                    </span>
                  ) : (
                    buttonText
                  )}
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
              {footnote && step !== 'done' && <p className="sheet__gas">{footnote}</p>}
            </div>
          </AutoHeight>
        </m.div>
        <AnimatePresence>
          {trail.length > 0 && (
            <m.aside
              key="trail"
              className="sheet__trail"
              aria-label="Progress"
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0, transition: { duration: DURATION.med, ease: EASE_OUT } }}
              exit={{ opacity: 0, transition: { duration: DURATION.fast, ease: EASE_OUT } }}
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
