import { AltArrowDownLinear, ArrowDownLinear } from '../components/icons';
import {
  memo,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { cssEase, DURATION, prefersReducedMotion } from '../lib/motion';
import { chainOf, COMING_SOON, decimalsOf, fmt, type Symbol } from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { useSession } from '../lib/session';
import type { InlineRun } from './inlineRun';
import { OpenConnect } from './connect';
import { Reveal, Swap } from '../components/Presence';
import { RunMark } from '../components/RunMark';
import { StepList } from '../components/StepList';
import { UsdAmount } from '../components/figures/UsdAmount';
import { tap } from '../lib/haptics';

/** The flip control's arrow, pointing from Sell to Buy; shared with the home page's picture of the swap box. */
export function FlipArrows() {
  return <ArrowDownLinear size={20} />;
}

/**
 * The two panels' contents pass each other: Sell's new figure rises from where Buy sat and Buy's drops from above, so
 * the eye reads one trade turned over rather than two panels repainting. Transform and opacity only, restarted on
 * every press so quick double flips never queue.
 */
function crossPanels(hinge: HTMLElement | null) {
  if (!hinge || prefersReducedMotion()) return;
  const pairs: [Element | null, number][] = [
    [hinge.previousElementSibling, 1],
    [hinge.nextElementSibling, -1],
  ];
  for (const [well, dir] of pairs) {
    const main = well?.querySelector<HTMLElement>('.well__main');
    if (!main || typeof main.animate !== 'function') continue;
    for (const a of main.getAnimations()) a.cancel();
    main.animate(
      [
        { transform: `translateY(${dir * 14}px)`, opacity: 0.2 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: DURATION.move * 1000, easing: cssEase('settle') },
    );
  }
}

/**
 * Swaps the two sides. The arrow makes a half turn per press and the panels' contents trade places; the swap itself
 * lands on the same frame as the press, so nothing waits on the motion.
 */
export function FlipButton({ onClick }: { onClick: () => void }) {
  const hinge = useRef<HTMLDivElement>(null);
  const [turns, setTurns] = useState(0);
  return (
    <div className="flip" ref={hinge}>
      <button
        type="button"
        className="flip__btn"
        aria-label="Switch tokens"
        style={turns ? ({ '--turn': `${turns * 180}deg` } as CSSProperties) : undefined}
        onClick={() => {
          onClick();
          // Only the live trade card turns; the home page's picture of it keeps its own behaviour.
          if (!hinge.current?.closest('#panel')) return;
          setTurns((t) => t + 1);
          crossPanels(hinge.current);
        }}
      >
        <FlipArrows />
      </button>
    </div>
  );
}

export function ActionButton({
  label,
  disabled,
  onClick,
  primary,
  busy = false,
  run,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  primary?: boolean;
  /** A fresh quote is on its way: the button keeps its look so it does not flash, but ignores presses until it lands. */
  busy?: boolean;
  /**
   * An action running in the card: a spinner on the button while it works, a green check when done, and its steps
   * and any error listed under the button.
   */
  run?: InlineRun;
}) {
  const openConnect = useContext(OpenConnect);
  const { connected, chain } = useSession();
  const noteId = useId();
  const soon = label === COMING_SOON;
  // On a chain with no pool the next step is still the wallet: connect first, and only then explain the wait.
  const connectFirst = soon && !connected && !!openConnect;
  const where = chainOf(chain).name;
  const phase = run?.phase ?? 'idle';

  const after = run && (
    <>
      <InlineError text={run.error} />
      <StepList steps={run.steps} state={phase === 'running' ? 'running' : run.outcome} outside />
    </>
  );

  if (run && phase !== 'idle') {
    const done = phase === 'done';
    return (
      <>
        {/* Still focusable while it works, so focus is not thrown back to the page; presses wait until it is done. */}
        <button
          type="button"
          className={done ? 'act act--run act--done' : 'act act--run act--primary is-busy'}
          aria-disabled={done ? undefined : true}
          aria-label={done ? run.result : 'Working'}
          onClick={done ? run.reset : undefined}
        >
          <Swap k="run" y={0} scale={0.6} enter={0.24} exit={0.12}>
            <RunMark state={phase} size={24} />
          </Swap>
        </button>
        {after}
      </>
    );
  }

  const text = connectFirst ? 'Connect wallet' : label;
  // Every box falls back to "Connect wallet" before anything else; it gets a faint wash of the brand colour.
  const tone =
    text === 'Connect wallet' ? 'act--accent act--soft' : !soon && primary ? 'act--primary' : '';
  return (
    <>
      <button
        type="button"
        className={`act ${tone}`}
        disabled={soon ? !connectFirst : disabled}
        aria-describedby={soon && !connectFirst ? noteId : undefined}
        aria-disabled={busy && !connectFirst ? true : undefined}
        data-busy={busy && !connectFirst ? '' : undefined}
        onClick={
          connectFirst
            ? () => {
                tap();
                openConnect?.();
              }
            : busy
              ? undefined
              : primary
                ? () => {
                    tap();
                    onClick();
                  }
                : onClick
        }
      >
        <Swap k={text} y={8} enter={0.24} exit={0.12}>
          {text}
        </Swap>
      </button>
      {after}
      <Reveal show={soon && !connectFirst}>
        <p className="act__note" id={noteId}>
          Private trading opens here once the Moor pool on {where} is live.
        </p>
      </Reveal>
    </>
  );
}

/** One short line under the main button when the action did not go through. */
export function InlineError({ text }: { text: string }) {
  return (
    <Reveal show={!!text}>
      <p className="rate__note rate__note--warn" role="alert">
        {text}
      </p>
    </Reveal>
  );
}

/**
 * Above the main button when no relayer can send the action. The button only names the action, so this line is what
 * tells the user, before they press it, that their wallet will show as the sender.
 */
export function WalletWarning({ text }: { text: string | null | undefined }) {
  return (
    <Reveal show={!!text}>
      <p className="rate__note rate__note--link" role="note">
        {text}
      </p>
    </Reveal>
  );
}

/** What one unit of the input buys, output over input, so every fee on the way is already in it. A press turns it over. */
export function RateFlip({
  from,
  to,
  amountIn,
  amountOut,
}: {
  from: Symbol;
  to: Symbol;
  amountIn: number;
  amountOut: number;
}) {
  // Either way round reads naturally to someone, so the choice stays for this visit.
  const [inverted, setInverted] = useState(false);
  const [base, quote, rate] =
    inverted && amountOut > 0 ? [to, from, amountIn / amountOut] : [from, to, amountOut / amountIn];
  // Small rates (1 USDC = 0.000663 ETH) need extra places to keep about five significant figures.
  const places =
    rate > 0 && rate < 1
      ? Math.max(decimalsOf(quote), 4 - Math.floor(Math.log10(rate)))
      : decimalsOf(quote);
  return (
    <button
      type="button"
      className="rate__flip"
      title={`Price after fees. Press to show 1 ${plainSymbol(quote)}.`}
      onClick={() => setInverted((v) => !v)}
    >
      1 {plainSymbol(base)} = {fmt(rate, places)} {plainSymbol(quote)}
    </button>
  );
}

/**
 * The one line under the panels: a short lead (the rate, or what arrives) and the total fee with a chevron. Pressing
 * it opens the full list of figures and what is public; nothing in that list is ever dropped, only folded away.
 */
export function TradeSummary({
  lead,
  fee,
  stale = false,
  loading = false,
  children,
}: {
  lead: ReactNode;
  fee: ReactNode;
  /** The figures belong to the last quote while a new one loads. */
  stale?: boolean;
  /** Nothing to show yet: shapes hold the line's place until the first figures land. */
  loading?: boolean;
  children: ReactNode;
}) {
  // Opens on demand and closes again as soon as the user presses anywhere outside it; it never stays open across tabs.
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const root = useRef<HTMLDivElement>(null);
  const toggle = () => setOpen((v) => !v);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  // The whole line is the hit area; a control inside it (the rate) keeps its own press.
  const onRow = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button')) return;
    toggle();
  };
  return (
    <div className="tsum" data-open={open || undefined} ref={root}>
      <div className={stale ? 'tsum__row is-stale' : 'tsum__row'} onClick={onRow}>
        <span className="tsum__lead">
          {loading ? <span className="skel tsum__skel" aria-hidden="true" /> : lead}
        </span>
        <button
          type="button"
          className="tsum__toggle"
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          aria-busy={loading || undefined}
          onClick={toggle}
        >
          <span className="tsum__fee">
            {loading ? (
              <span className="skel skel--sm tsum__skel" aria-label="Loading fees" />
            ) : (
              fee
            )}
          </span>
          <AltArrowDownLinear className="tsum__chev" size={16} aria-hidden="true" />
        </button>
      </div>
      <Reveal show={open && !loading}>
        <div id={bodyId} className="tsum__body">
          {children}
        </div>
      </Reveal>
    </div>
  );
}

/**
 * A fee in its own token with the dollar figure beside it, so the rows add up to the total on the summary line. The
 * dollar part follows the price feed by itself; the row re-renders only when the fee does.
 */
export const FeeCell = memo(function FeeCell({
  amount,
  token,
  from,
}: {
  amount: number;
  token: Symbol;
  from?: number;
}) {
  const ranged = from !== undefined && from < amount;
  return (
    <>
      {ranged ? `${fmt(from, 6)}–${fmt(amount, 6)}` : fmt(amount, 6)} {plainSymbol(token)}
      <UsdAmount
        amount={amount}
        token={token}
        prefix={ranged ? ' · up to ' : ' · '}
        className="sdetails__usd"
      />
    </>
  );
});

export type DetailRow = { key: string; label: ReactNode; value: ReactNode };

/** The opened summary: a few label and figure rows; `false` leaves a row out. */
export function Details({ rows, stale = false }: { rows: (DetailRow | false)[]; stale?: boolean }) {
  // --i staggers the rows as the list opens (ux-swap.css).
  // Only figures belong here; what is public and where the funds came from stay out of the list (owner's call).
  const shown = rows.filter((r): r is DetailRow => !!r && r.key !== 'visible' && r.key !== 'mix');
  return (
    <dl className={stale ? 'sdetails is-stale' : 'sdetails'}>
      {shown.map((r, i) => (
        <div key={r.key} style={{ '--i': i } as CSSProperties}>
          <dt>{r.label}</dt>
          <dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
