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

export function FlipButton({ onClick }: { onClick: () => void }) {
  // Each press turns the arrow one full turn, so it reads as a flip and still points from Sell to Buy when it lands.
  const [turns, setTurns] = useState(0);
  return (
    <div className="flip">
      <button
        type="button"
        className="flip__btn"
        aria-label="Switch tokens"
        style={{ ['--turn' as string]: `${turns * 360}deg` }}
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
          <ClockCircleBold size={16} />
          {eta}
        </span>
      )}
    </div>
  );
}
