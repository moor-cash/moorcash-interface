import type { CSSProperties, ReactNode } from 'react';

import { useAllVaultFacts } from '../lib/earn';
import type { EarnNext } from '../lib/earnVaults';
import { usdOf, usdText, type ChainId, type Symbol } from '../lib/market';
import { EarnCoin } from './EarnCoins';
import { standing, type EarnHolding } from './holdings';
import { listed } from './text';
import './earn.css';

/** The overview's way into the Earn view: each coin, and what lending it pays. */
export function EarnEntry({
  holdings,
  next,
  mask,
  onOpen,
  style,
  id,
}: {
  holdings: readonly EarnHolding[];
  next: readonly EarnNext[];
  mask: (s: string) => string;
  onOpen: () => void;
  style?: CSSProperties;
  id: string;
}) {
  const facts = useAllVaultFacts();
  if (holdings.length + next.length === 0) return null;

  return (
    <section className="pfd__card pfd__sec pfd__earn" style={style} aria-labelledby={id}>
      <header className="pfd__card-head">
        <h2 id={id}>
          <span className="pfd__sec-mark" aria-hidden="true" />
          Earn
        </h2>
      </header>
      <ul className="earn-rows">
        {holdings.map((holding) => {
          const { asset, chain, symbol } = holding.vault;
          const known = facts.get(symbol) ?? null;
          const { worth } = standing(holding, known);
          return (
            <Row key={symbol} asset={asset} chain={chain} onOpen={onOpen}>
              <Apy rate={listed(holding.vault, known).rate} />
              {!holding.locked && holding.shares > 0 && (
                <small>{worth === null ? '—' : mask(usdText(usdOf(worth, asset)))} in</small>
              )}
            </Row>
          );
        })}
        {next.map((vault) => (
          <Row key={vault.name} asset={vault.asset} chain={vault.chain} onOpen={onOpen}>
            <Apy rate={listed(vault).rate} />
          </Row>
        ))}
      </ul>
      <button type="button" className="pfd__more" onClick={onOpen}>
        View all Earn
      </button>
    </section>
  );
}

function Apy({ rate }: { rate: string }) {
  return <span className="earnd__apy">{rate} APY</span>;
}

function Row({
  asset,
  chain,
  onOpen,
  children,
}: {
  asset: Symbol;
  chain: ChainId;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <li>
      <button type="button" className="earn-row" onClick={onOpen}>
        <EarnCoin asset={asset} chain={chain} />
        <span className="earn-row__pay">{children}</span>
      </button>
    </li>
  );
}
