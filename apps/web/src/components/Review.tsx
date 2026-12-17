import { CloseLinear } from './icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDialogFocus, useExit } from '../lib/hooks';
import { chainOf, fmt, priceOf, usd } from '../lib/market';
import { useSession } from '../lib/session';
import { gasPrice, isUserRejection } from '../lib/onchain';
import { createPortal } from 'react-dom';
import { Shield } from './Shield';
import { InfoTip, Term } from './InfoTip';
import { haptic } from '../lib/haptics';
import { AutoHeight } from './AutoHeight';
import { Reveal, Swap } from './Presence';
import { RunMark } from './RunMark';
import { StepList } from './StepList';
import { useSteps } from './steps';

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

/** How long the green check holds before the sheet closes on its own and the toast carries the result. */
const DONE_MS = 3000;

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
  const { steps, note, clear } = useSteps();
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

  useEffect(() => {
    if (step !== 'done') return;
    const timer = window.setTimeout(() => leaveRef.current(), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [step]);

  const sign = () => {
    setStep('signing');
    clear();
    onConfirm(note)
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

  const running = step === 'signing' || step === 'done';
  const buttonText = blocked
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
              {/* While it works the button holds only a spinner, which closes into a check when it is done. */}
              <button
                type="button"
                className={`act${blocked ? '' : ' act--primary'}${running ? ' act--run' : ''}${step === 'signing' ? ' is-busy' : ''}${step === 'done' ? ' act--done' : ''}`}
                onClick={step === 'done' ? leave : sign}
                disabled={step === 'signing' || blocked}
                autoFocus={!blocked}
                aria-label={step === 'signing' ? 'Working' : undefined}
              >
                <Swap k={running ? 'run' : buttonText} y={3} enter={0.14} exit={0.1}>
                  {running ? (
                    <>
                      <RunMark state={step === 'done' ? 'done' : 'running'} size={24} />
                      {step === 'done' && <span className="sr-only">{doneText}</span>}
                    </>
                  ) : (
                    buttonText
                  )}
                </Swap>
              </button>
              <StepList
                steps={steps}
                state={step === 'done' ? 'done' : step === 'signing' ? 'running' : 'failed'}
              />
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
        </div>
      </div>
    </div>,
    document.body,
  );
}
