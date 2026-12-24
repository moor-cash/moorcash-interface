import { lazy, Suspense, useState, type CSSProperties } from 'react';

import { ChainMark, TokenIcon } from '../components/Logos';
import { interestOf, rateOver, useVaultFacts, type VaultFacts } from '../lib/earn';
import type { EarnVault } from '../lib/earnVaults';
import { fmt, usdOf, usdText } from '../lib/market';
import type { Move } from '../lib/portfolioHistory';
import { rateText } from './text';
import './earn.css';

// The dialog brings the whole trade engine with it, so it loads once someone reaches for it.
const loadDialog = () => import('./EarnDialog');
const EarnDialog = lazy(loadDialog);

/** Portfolio's Earn card: what is deposited and has been earned, and the vault, which opens the dialog. */
export function EarnSection({
  vault,
  shares,
  moves,
  locked,
  mask,
  style,
  id,
}: {
  vault: EarnVault;
  shares: number;
  /** Null until the private history is read. */
  moves: readonly Move[] | null;
  /** The private balance is not open, so what is deposited is not known. */
  locked: boolean;
  mask: (s: string) => string;
  style?: CSSProperties;
  id: string;
}) {
  const facts = useVaultFacts(vault);
  const [open, setOpen] = useState(false);
  // Mounted from the first press on, so it can play its way out.
  const [used, setUsed] = useState(false);
  const worth = shares === 0 ? 0 : facts && shares * facts.now.price;
  // Nothing ever lent is nothing earned; anything else waits for the past share prices.
  const never = shares === 0 && !!moves && !moves.some((m) => m.symbol === vault.symbol);
  const interest = never ? 0 : facts && moves && interestOf(vault, moves, facts);
  const money = (n: number | null) =>
    n === null ? '—' : mask(usdText(n === 0 ? 0 : usdOf(n, vault.asset)));

  return (
    <section className="pfd__card pfd__sec pfd__earn" style={style} aria-labelledby={id}>
      <header className="pfd__card-head">
        <h2 id={id}>
          <span className="pfd__sec-mark" aria-hidden="true" />
          <span>Earn{!locked && ` · ${money(worth)}`}</span>
        </h2>
        {!locked && (
          <p>
            Lifetime earnings <span className="earnd__gain">{money(interest)}</span>
          </p>
        )}
      </header>
      <VaultRow
        vault={vault}
        facts={facts}
        worth={shares > 0 ? { value: worth } : null}
        mask={mask}
        onOpen={() => {
          setUsed(true);
          setOpen(true);
        }}
      />
      {used && (
        <Suspense fallback={null}>
          <EarnDialog vault={vault} open={open} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </section>
  );
}

function VaultRow({
  vault,
  facts,
  worth,
  mask,
  onOpen,
}: {
  vault: EarnVault;
  facts: VaultFacts | null;
  /** What is in it, in its asset, null inside while unread; null when nothing is. */
  worth: { value: number | null } | null;
  mask: (s: string) => string;
  onOpen: () => void;
}) {
  const value = worth?.value ?? null;
  const reach = () => void loadDialog();
  return (
    <button
      type="button"
      className="earn-row"
      aria-haspopup="dialog"
      onClick={onOpen}
      onPointerEnter={reach}
      onFocus={reach}
    >
      <span className="tchain earn-row__mark">
        <TokenIcon symbol={vault.asset} size={36} />
        <span className="tchain__badge">
          <ChainMark id={vault.chain} size={14} />
        </span>
      </span>
      <span className="earn-row__name">
        <span>{vault.asset}</span>
        <span className="earnd__apy">{rateText(facts && rateOver(facts, 7))} APY</span>
      </span>
      {worth ? (
        <span className="earn-row__worth num">
          <span>{value === null ? '—' : mask(usdText(usdOf(value, vault.asset)))}</span>
          <span>{value === null ? '—' : mask(`${fmt(value, 2)} ${vault.asset}`)}</span>
        </span>
      ) : (
        <span className="earn-row__go">Deposit</span>
      )}
    </button>
  );
}
