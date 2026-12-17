import { useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { decimalsOf, floorTo, fmt, toInput, usdText, type Symbol, type Token } from '../lib/market';
import { TokenSelect } from './TokenSelect';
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
};

// Uniswap's hover-reveal presets: 8px up and 95% scale, 200 ms ease-out both ways; neighbours slide on the fast curve.
const chipMotion = {
  initial: { opacity: 0, y: -8, scale: 0.95 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, y: -8, scale: 0.95, transition: { duration: DURATION.med, ease: EASE_OUT } },
  transition: SPRING.snappy,
};

/**
 * A figure the app fills in (a quote, its dollar value): it rises in when it first arrives and dips briefly on each
 * later change, so a refreshed quote reads as new. Typed figures never come through here, so typing stays still.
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
  const [first] = useState(value);
  const [changed, setChanged] = useState(false);
  if (!changed && value !== first) setChanged(true);
  return (
    <m.span
      key={value}
      className={className}
      initial={changed ? { opacity: 0.6 } : arrive ? { opacity: 0, y: 4 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: changed ? 0.12 : 0.18, ease: EASE_OUT }}
    >
      {value}
    </m.span>
  );
}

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
}: Props) {
  const editable = !!onAmount;
  const mask = useMask();
  const { connected } = useSession();
  const set = (v: string) => onAmount?.(v);
  const usable = Math.min(spendable ?? balance ?? 0, balance ?? 0);

  return (
    <div className="well">
      <div className="well__top">
        <span className="well__label">{label}</span>
        {aside}
      </div>
      <div className="well__main">
        <div className="well__num">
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
          {...(roll === undefined ? {} : { roll })}
        />
      </div>
      {/* Shortcuts appear only when they can do something: Clear once there is an amount, 50% and Max once there is
          a balance to spend. The balance line belongs to a connected wallet. */}
      <Reveal show={editable && balance !== undefined && (connected || !!amount)} gap={8}>
        <div className="well__foot">
          <Chips
            items={[
              amount ? { key: 'clear', label: 'Clear', onClick: () => set('') } : null,
              usable > 0 && balance !== undefined
                ? {
                    key: 'half',
                    label: '50%',
                    onClick: () =>
                      set(
                        toInput(
                          floorTo(Math.min(balance / 2, usable), decimalsOf(token)),
                          decimalsOf(token),
                        ),
                      ),
                  }
                : null,
              usable > 0 && balance !== undefined
                ? {
                    key: 'max',
                    label: 'Max',
                    onClick: () =>
                      set(
                        toInput(usable < balance ? floorTo(usable, decimalsOf(token)) : balance, 8),
                      ),
                  }
                : null,
            ]}
          />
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
