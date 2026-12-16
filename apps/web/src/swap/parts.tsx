import { useContext, useId, useState } from 'react';
import { chainOf, COMING_SOON, decimalsOf, fmt, type Symbol } from '../lib/market';
import { useSession } from '../lib/session';
import { OpenConnect } from './connect';
import { Reveal, Swap } from '../components/Presence';

/** The up-and-down arrows of the flip control, shared with the home page's picture of the swap box. */
export function FlipArrows() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path
        d="M7 3.5v12M7 15.5l-3-3M7 15.5l3-3M13 16.5v-12M13 4.5l-3 3M13 4.5l3 3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FlipButton({ onClick }: { onClick: () => void }) {
  // Each press turns the arrows half a turn further, so the motion always reads as one flip.
  const [turns, setTurns] = useState(0);
  return (
    <div className="flip">
      <button
        type="button"
        className="flip__btn"
        aria-label="Switch tokens"
        style={{ ['--turn' as string]: `${turns * 180}deg` }}
        onClick={() => {
          setTurns((t) => t + 1);
          onClick();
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
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  primary?: boolean;
}) {
  const openConnect = useContext(OpenConnect);
  const { connected, chain } = useSession();
  const noteId = useId();
  const soon = label === COMING_SOON;
  // On a chain with no pool the next step is still the wallet: connect first, and only then explain the wait.
  const connectFirst = soon && !connected && !!openConnect;
  const text = connectFirst ? 'Connect wallet' : label;
  const where = chain === 'local' ? 'the local test chain' : chainOf(chain).name;
  // Every box falls back to "Connect wallet" before anything else; that one step gets the brand colour.
  const tone = text === 'Connect wallet' ? 'act--accent' : !soon && primary ? 'act--primary' : '';
  return (
    <>
      <button
        type="button"
        className={`act ${tone}`}
        disabled={soon ? !connectFirst : disabled}
        aria-describedby={soon && !connectFirst ? noteId : undefined}
        onClick={connectFirst ? (openConnect ?? undefined) : onClick}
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
}: {
  from: Symbol;
  to: Symbol;
  amountIn: number;
  amountOut: number;
  eta?: string;
}) {
  const rate = amountOut / amountIn;
  // Small rates (1 USDC = 0.000663 ETH) need extra places to keep about five significant figures.
  const places =
    rate > 0 && rate < 1
      ? Math.max(decimalsOf(to), 4 - Math.floor(Math.log10(rate)))
      : decimalsOf(to);
  return (
    <div className="rate">
      <span>
        1 {from} = {fmt(rate, places)} {to} after fees
      </span>
      {eta && (
        <span className="rate__eta">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <circle cx="8" cy="8" r="7" fill="currentColor" />
            <path
              d="M8 4.5V8l2.5 1.5"
              stroke="var(--bg)"
              strokeWidth="1.5"
              fill="none"
              strokeLinecap="round"
            />
          </svg>
          {eta}
        </span>
      )}
    </div>
  );
}
