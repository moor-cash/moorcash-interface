import { ArrowDownLinear, ClockCircleBold } from '../components/icons';
import { useContext, useId, useState } from 'react';
import { chainOf, COMING_SOON, decimalsOf, fmt, type Symbol } from '../lib/market';
import { useSession } from '../lib/session';
import { OpenConnect } from './connect';
import { Reveal, Swap } from '../components/Presence';

/** The flip control's arrow, pointing from Sell to Buy; shared with the home page's picture of the swap box. */
export function FlipArrows() {
  return <ArrowDownLinear size={20} />;
}

/** Swaps the two sides. The panels change at once; the button itself only answers the press, so it never lags. */
export function FlipButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="flip">
      <button type="button" className="flip__btn" aria-label="Switch tokens" onClick={onClick}>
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
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  primary?: boolean;
  /** A fresh quote is on its way: the button keeps its look so it does not flash, but ignores presses until it lands. */
  busy?: boolean;
}) {
  const openConnect = useContext(OpenConnect);
  const { connected, chain } = useSession();
  const noteId = useId();
  const soon = label === COMING_SOON;
  // On a chain with no pool the next step is still the wallet: connect first, and only then explain the wait.
  const connectFirst = soon && !connected && !!openConnect;
  const text = connectFirst ? 'Connect wallet' : label;
  const where = chain === 'local' ? 'the local test chain' : chainOf(chain).name;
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
        onClick={connectFirst ? (openConnect ?? undefined) : busy ? undefined : onClick}
      >
        <Swap k={text} y={3} enter={0.14} exit={0.1}>
          {text}
        </Swap>
      </button>
      <Reveal show={soon && !connectFirst}>
        <p className="act__note" id={noteId}>
          Private trading opens here once the Moor pool on {where} is live.
        </p>
      </Reveal>
    </>
  );
}

/** What one unit of the input actually buys: output over input, so every fee on the way is already in it. */
export function RateLine({
  from,
  to,
  amountIn,
  amountOut,
  eta,
  stale = false,
}: {
  from: Symbol;
  to: Symbol;
  amountIn: number;
  amountOut: number;
  eta?: string;
  /** The figures belong to the last quote while a new one loads. */
  stale?: boolean;
}) {
  // Either way round reads naturally to someone: a click turns the rate over, and it stays turned for this session.
  const [inverted, setInverted] = useState(false);
  const [base, quote, rate] =
    inverted && amountOut > 0 ? [to, from, amountIn / amountOut] : [from, to, amountOut / amountIn];
  // Small rates (1 USDC = 0.000663 ETH) need extra places to keep about five significant figures.
  const places =
    rate > 0 && rate < 1
      ? Math.max(decimalsOf(quote), 4 - Math.floor(Math.log10(rate)))
      : decimalsOf(quote);
  return (
    <div className={stale ? 'rate is-stale' : 'rate'}>
      <button
        type="button"
        className="rate__flip"
        title={`Show the price of 1 ${quote}`}
        onClick={() => setInverted((v) => !v)}
      >
        1 {base} = {fmt(rate, places)} {quote} after fees
      </button>
      {eta && (
        <span className="rate__eta">
          <ClockCircleBold size={16} />
          {eta}
        </span>
      )}
    </div>
  );
}
