import { type MouseEvent, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { decimalsOf, floorTo, fmt, toInput, usdText, type Symbol, type Token } from '../lib/market';
import { TokenSelect } from './TokenSelect';
import { TokenIcon } from './Logos';
import { useMask, useSession } from '../lib/session';
import { DURATION, EASE_OUT, SPRING } from '../lib/motion';
import { Reveal, Swap } from './Presence';

type Props = {
  label: string;
  token: Symbol;
  onToken: (s: Symbol) => void;
  exclude?: Symbol | undefined;
  amount: string;
  onAmount?: (v: string) => void;
  /** Null while the price is unknown. */
  usdValue: number | null;
  usdNote?: ReactNode;
  balance?: number | undefined;
  /** What the 50% and Max shortcuts may use when part of the balance is held back for a fee; defaults to the balance. */
  spendable?: number | undefined;
  aside?: ReactNode;
  /** The balance is still being read from the chain. */
  loading?: boolean;
  /** Token list and picker note passed to the token picker. */
  tokens?: Token[] | undefined;
  tokenNote?: string | undefined;
  /** Passed to the token pill: which way a new token rolls in. */
  roll?: number;
  /** No token chosen yet (the Buy side before a pick). */
  emptyToken?: boolean;
  /** Tokens offered as one-click picks when the pointer is over the well. */
  quickPicks?: Symbol[];
  /** The figure shown is the last quote while the next one is on its way: it stays put, faded, until replaced. */
  pending?: boolean;
};

// A chip comes in from 4px above at 97% and leaves faster than it came, so a quick change never waits on an exit.
const chipMotion = {
  initial: { opacity: 0, y: -4, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: DURATION.pop, ease: EASE_OUT } },
  exit: { opacity: 0, y: -4, scale: 0.97, transition: { duration: DURATION.fast, ease: EASE_OUT } },
  transition: SPRING.snappy,
};

/**
 * A figure the app fills in (a quote, its dollar value). With `arrive` it rises in once when it first shows up; later
 * changes swap in place, so a quote that follows each keystroke never flickers. A plain span with a CSS keyframe:
 * nothing here re-mounts or runs JS when the value changes.
 */
function Figure({
  value,
  className,
  arrive = false,
}: {
  value: string;
  className?: string;
  /** Rise in on mount: the figure is new on screen, not part of the first paint. */
  arrive?: boolean;
}) {
  const cls = [className, arrive && 'fig-in'].filter(Boolean).join(' ');
  return <span className={cls || undefined}>{value}</span>;
}

const PRESETS: [string, string, number][] = [
  ['25', '25%', 0.25],
  ['50', '50%', 0.5],
  ['75', '75%', 0.75],
  ['max', 'Max', 1],
];

type Chip = { key: string; label: string; onClick: () => void } | null;

/** The amount shortcuts under a well (Clear, 50%, Max): each fades in and out, and the others slide to make room. */
export function Chips({ items }: { items: Chip[] }) {
  // Only a change in which chips show moves the others. Without a dependency, motion measures the layout on every
  // render of the well, which is every keystroke.
  const shown = items.map((c) => c?.key ?? '').join();
  return (
    <div className="well__chips">
      <AnimatePresence initial={false} mode="popLayout">
        {items.map(
          (c) =>
            c && (
              <m.button
                key={c.key}
                layout="position"
                layoutDependency={shown}
                type="button"
                className="chip chip--sm"
                onClick={c.onClick}
                {...chipMotion}
              >
                {c.label}
              </m.button>
            ),
        )}
      </AnimatePresence>
    </div>
  );
}

/** One side of a trade: label, amount, USD value, token pill, and for the paying side the shortcuts and balance. */
export function Well({
  label,
  token,
  onToken,
  exclude,
  amount,
  onAmount,
  usdValue,
  usdNote,
  balance,
  spendable,
  aside,
  loading = false,
  tokens,
  tokenNote,
  roll,
  emptyToken = false,
  quickPicks,
  pending = false,
}: Props) {
  const editable = !!onAmount;
  const mask = useMask();
  const { connected } = useSession();
  const set = (v: string) => onAmount?.(v);
  const usable = Math.min(spendable ?? balance ?? 0, balance ?? 0);
  // A share of what may be spent: Max takes all of it, the others round down so the amount never exceeds it.
  const shareOf = (share: number) =>
    share === 1 && usable >= (balance ?? 0)
      ? toInput(balance ?? 0, 8)
      : toInput(floorTo(usable * share, decimalsOf(token)), decimalsOf(token));

  // The Buy side has no field to type in, so a click anywhere on it opens the token picker, as its token button does.
  const openPicker = (e: MouseEvent<HTMLDivElement>) => {
    if (editable || (e.target as HTMLElement).closest('button, a, input, [role="dialog"]')) return;
    e.currentTarget.querySelector<HTMLButtonElement>('.tsel__btn')?.click();
  };

  return (
    <div className={editable ? 'well' : 'well well--pick'} onClick={openPicker}>
      <div className="well__top">
        <span className="well__label">{label}</span>
        {aside}
        {editable && connected && usable > 0 && balance !== undefined && (
          <div className="well__reveal" role="group" aria-label="Amount shortcuts">
            {PRESETS.map(([key, text, share]) => (
              <button
                key={key}
                type="button"
                className="chip chip--sm"
                onClick={() => set(shareOf(share))}
              >
                {text}
              </button>
            ))}
          </div>
        )}
        {!editable && quickPicks && quickPicks.length > 0 && (
          <div className="well__reveal" role="group" aria-label="Popular tokens">
            {quickPicks.map((s) => (
              <button
                key={s}
                type="button"
                className="well__pick"
                aria-label={`Buy ${s}`}
                title={s}
                onClick={() => onToken(s)}
              >
                <TokenIcon symbol={s} size={28} />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="well__main">
        <div className="well__num" data-pending={pending && amount ? '' : undefined}>
          {editable ? (
            <input
              className="well__input"
              name={`${label.toLowerCase()}-amount`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              aria-label={`${label} amount`}
              value={amount}
              onChange={(e) => {
                const v = e.target.value.replace(',', '.');
                if (/^\d*\.?\d*$/.test(v)) set(v);
              }}
            />
          ) : (
            <output
              className="well__input well__input--out"
              data-empty={amount ? undefined : ''}
              aria-busy={pending || undefined}
              aria-label={`${label} amount`}
            >
              {amount ? <Figure value={amount} className="well__val" arrive /> : '0'}
            </output>
          )}
          <span className="well__usd">
            {editable ? usdText(usdValue) : <Figure value={usdText(usdValue)} />}
            {usdNote}
          </span>
        </div>
        <TokenSelect
          value={token}
          onChange={onToken}
          exclude={exclude}
          label={`${label} token`}
          tokens={tokens}
          note={tokenNote}
          empty={emptyToken}
          {...(roll === undefined ? {} : { roll })}
        />
      </div>
      {/* The balance line belongs to a connected wallet. */}
      <Reveal show={editable && connected && balance !== undefined} gap={8}>
        <div className="well__foot">
          {connected && balance !== undefined && (
            <span className="well__bal">
              Balance:{' '}
              <Swap k={loading ? 'loading' : 'value'} className="well__balval" y={0} enter={0.16}>
                {loading ? (
                  <span className="skel skel--sm" aria-label="Loading" />
                ) : (
                  mask(`${fmt(balance)} ${token}`)
                )}
              </Swap>
            </span>
          )}
        </div>
      </Reveal>
    </div>
  );
}
