import { type MouseEvent, type ReactNode } from 'react';
import {
  amountLength,
  baseUnits,
  decimalsOf,
  allText,
  floorTo,
  fmt,
  shortAmount,
  shareText,
  usdText,
  type ChainId,
  type Symbol,
  type Token,
} from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { TokenSelect } from './TokenSelect';
import type { OnSolana } from './SolanaToken';
import type { Across } from './TokenSelect';
import { TokenOnChain } from './TokenOnChain';
import { useMask, useSession } from '../lib/session';
import { Swap } from './Presence';
import { RollingNumber } from './RollingNumber';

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
  /** Passed to the token picker: tokens on Solana it may offer as well. */
  onSolana?: OnSolana | undefined;
  /** Lets this side hold a token of another network. */
  across?: Across | undefined;
  /** The balance is still being read from the chain. */
  loading?: boolean;
  /** Token list and picker note passed to the token picker. */
  tokens?: Token[] | undefined;
  tokenNote?: string | undefined;
  /** Whose balances the token picker lists first; the wallet's unless the trade spends the private balance. */
  held?: 'wallet' | 'private';
  /** Passed to the token pill: which way a new token rolls in. */
  roll?: number;
  /** No token chosen yet (the Buy side before a pick). */
  emptyToken?: boolean;
  /** Tokens offered as one-click picks when the pointer is over a side with no token chosen. */
  quickPicks?: Symbol[];
  /** The network those tokens are on; the app's own when left out. */
  picksOn?: ChainId;
  /** The figure shown is the last quote while the next one is on its way: it stays put, faded, until replaced. */
  pending?: boolean;
  /** The first quote for this pair is on its way and there is no earlier figure to hold in place. */
  quoting?: boolean;
};

const PRESETS: [string, string, number][] = [
  ['25', '25%', 0.25],
  ['50', '50%', 0.5],
  ['max', 'Max', 1],
];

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
  onSolana,
  across,
  loading = false,
  tokens,
  tokenNote,
  held = 'wallet',
  roll,
  emptyToken = false,
  quickPicks,
  picksOn,
  pending = false,
  quoting = false,
}: Props) {
  const editable = !!onAmount;
  const mask = useMask();
  const { connected, chain } = useSession();
  const set = (v: string) => onAmount?.(v);
  const whole = balance ?? 0;
  const free = Math.min(spendable ?? whole, whole);
  // Too little to leave anything for fees: the shortcuts then go by the whole balance, and the button says what is short.
  const usable = free > 0 ? free : whole;
  // A share of what may be spent: Max takes all of a private balance to the last unit, the rest round down.
  const shareOf = (share: number) =>
    share === 1 && held === 'private' && usable >= whole
      ? allText(usable)
      : shareText(usable * share, decimalsOf(token), baseUnits(chain, token));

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
        {emptyToken && quickPicks && quickPicks.length > 0 && (
          <div className="well__reveal" role="group" aria-label="Popular tokens">
            {quickPicks.map((s) => (
              <button
                key={s}
                type="button"
                className="well__pick"
                aria-label={`Buy ${s}`}
                onClick={() => onToken(s)}
              >
                <span className="well__coin">
                  <TokenOnChain symbol={s} size={20} chain={picksOn ?? chain} />
                </span>
                <span className="well__tip" aria-hidden="true">
                  {s}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="well__main">
        <div
          className="well__num"
          data-pending={pending && amount ? '' : undefined}
          data-len={amountLength(amount)}
        >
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
              data-empty={amount || quoting ? undefined : ''}
              aria-busy={pending || (quoting && !amount) || undefined}
              aria-label={`${label} amount`}
            >
              {/* The first quote fades in once (fig-in); later ones roll digit by digit. */}
              {amount ? (
                <RollingNumber value={amount} className="well__val fig-in" />
              ) : quoting ? (
                <span className="skel well__skel" aria-label="Getting a quote" />
              ) : (
                '0'
              )}
            </output>
          )}
        </div>
        <TokenSelect
          value={token}
          onChange={onToken}
          exclude={exclude}
          label={`${label} token`}
          tokens={tokens}
          note={tokenNote}
          empty={emptyToken}
          held={held}
          onSolana={onSolana}
          across={across}
          {...(roll === undefined ? {} : { roll })}
        />
      </div>
      {/* One line under the amount: its dollar value on the left, the wallet's balance on the right. */}
      <div className="well__foot">
        <span className="well__usd">
          {usdText(usdValue)}
          {usdNote}
        </span>
        {editable && connected && balance !== undefined && (
          <span
            className="well__bal"
            title={mask(`${fmt(floorTo(balance, 8), 8)} ${plainSymbol(token)}`)}
          >
            <Swap
              k={loading ? 'loading' : 'value'}
              className="well__balval"
              y={0}
              enter={0.16}
              blur={0}
            >
              {loading ? (
                <span className="skel skel--sm" role="img" aria-label="Loading" />
              ) : (
                mask(`${shortAmount(balance)} ${plainSymbol(token)}`)
              )}
            </Swap>
          </span>
        )}
      </div>
    </div>
  );
}
