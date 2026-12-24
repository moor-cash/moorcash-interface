import { lazy, Suspense, useState } from 'react';

import { rateOver, useAllVaultFacts, type VaultFacts } from '../lib/earn';
import { EARN_VAULTS, type EarnNext, type EarnVault } from '../lib/earnVaults';
import { COMING_SOON, fmt, usdOf, usdText } from '../lib/market';
import { EarnCoin, EarnCoins } from './EarnCoins';
import { standing, together, type EarnHolding } from './holdings';
import { listed } from './text';
import './earn.css';

// The dialog brings the whole trade engine with it, so it loads once someone reaches for it.
const loadDialog = () => import('./EarnDialog');
const EarnDialog = lazy(loadDialog);
const reach = () => void loadDialog();

/** Portfolio's Earn view: what is deposited and has been earned, then every vault on the chosen networks. */
export function EarnView({
  holdings,
  next,
  network,
  connected,
  mask,
  onConnect,
  onSign,
  onAllNetworks,
}: {
  holdings: readonly EarnHolding[];
  next: readonly EarnNext[];
  /** The one network shown, or null for all of them. */
  network: string | null;
  connected: boolean;
  mask: (s: string) => string;
  onConnect: () => void;
  onSign: () => void;
  onAllNetworks: () => void;
}) {
  const facts = useAllVaultFacts();
  // Kept after closing, so the dialog can play its way out.
  const [chosen, setChosen] = useState<EarnVault | null>(null);
  const [open, setOpen] = useState(false);
  const { worth, interest } = together(holdings, facts);
  const locked = holdings.some((h) => h.locked);
  const used = !locked && (worth !== 0 || !!interest);
  const money = (n: number | null) => (n === null ? '—' : mask(usdText(n)));
  const gate = !connected
    ? { label: 'Connect wallet', run: onConnect }
    : locked
      ? { label: 'Open private balance', run: onSign }
      : null;

  return (
    <div className="pfd__tview">
      {used ? (
        <header className="pfd__thead">
          <div>
            <p className="pfd__total">{money(worth)}</p>
            <p className="pfd__pnl">
              Lifetime earnings <span className="earnd__gain">{money(interest)}</span>
            </p>
          </div>
        </header>
      ) : (
        <Intro facts={facts.get(EARN_VAULTS[0]!.symbol) ?? null} gate={gate} />
      )}
      <div className="pfd__card pfd__card--table pfd__scroll">
        {holdings.length + next.length === 0 ? (
          <div className="pfd__nodata">
            Earn has no vault on {network} yet.
            <button type="button" className="pfd__sign" onClick={onAllNetworks}>
              See all networks
            </button>
          </div>
        ) : (
          <table className="pfd__table pfd__table--earn">
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col">Vault</th>
                <th scope="col">APY</th>
                <th scope="col">Total deposits</th>
                <th scope="col">Your deposit</th>
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            {holdings.length > 0 && (
              <tbody>
                {holdings.map((holding) => (
                  <VaultRow
                    key={holding.vault.symbol}
                    holding={holding}
                    facts={facts.get(holding.vault.symbol) ?? null}
                    quiet={!!gate}
                    mask={mask}
                    onOpen={() => {
                      setChosen(holding.vault);
                      setOpen(true);
                    }}
                  />
                ))}
              </tbody>
            )}
            {next.length > 0 && (
              <tbody>
                <tr className="pfd__group">
                  <th scope="rowgroup" colSpan={6}>
                    <span className="pfd__group-in">{COMING_SOON}</span>
                  </th>
                </tr>
                {next.map((vault) => {
                  const { rate, total } = listed(vault);
                  return (
                    <tr key={vault.name} className="pfd__row">
                      <td>
                        <EarnCoin asset={vault.asset} chain={vault.chain} />
                      </td>
                      <td>{vault.name}</td>
                      <td>
                        <span className="earnd__apy">{rate}</span>
                      </td>
                      <td className="num">{total}</td>
                      <td />
                      <td />
                    </tr>
                  );
                })}
              </tbody>
            )}
          </table>
        )}
      </div>
      {chosen && (
        <Suspense fallback={null}>
          <EarnDialog vault={chosen} open={open} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

/** Shown until something is lent: what Earn is, and the step still missing before a deposit. */
function Intro({
  facts,
  gate,
}: {
  facts: VaultFacts | null;
  gate: { label: string; run: () => void } | null;
}) {
  const rate = facts && rateOver(facts, 7);
  return (
    <section className="earn-intro" aria-labelledby="earn-intro">
      <EarnCoins size={48} />
      <div className="earn-intro__text">
        <h2 id="earn-intro">Earn interest on your private balance</h2>
        <p>
          Lend USDG through a Morpho vault, with{' '}
          <span className="earn-intro__keep">no lock-up</span>.
          {rate !== null &&
            rate > 0 &&
            ` At the rate of the last 7 days, 1,000 USDG earns about ${fmt(rate * 1000, 2)} USDG in a year.`}
        </p>
      </div>
      {gate && (
        <button type="button" className="pfd__sign" onClick={gate.run}>
          {gate.label}
        </button>
      )}
    </section>
  );
}

function VaultRow({
  holding,
  facts,
  quiet,
  mask,
  onOpen,
}: {
  holding: EarnHolding;
  facts: VaultFacts | null;
  /** Another step comes before a deposit, and its button above is the one to press. */
  quiet: boolean;
  mask: (s: string) => string;
  onOpen: () => void;
}) {
  const { vault, shares, locked } = holding;
  const { worth } = standing(holding, facts);
  const { rate, total } = listed(vault, facts);
  const inside = !locked && shares > 0;
  const value = worth === null ? '—' : mask(usdText(usdOf(worth, vault.asset)));
  return (
    // The whole line opens the vault. Its button, which names that for the keyboard, only lets the press through.
    <tr className="pfd__row pfd__row--press" onClick={onOpen} onPointerEnter={reach}>
      <td>
        <EarnCoin asset={vault.asset} chain={vault.chain} />
      </td>
      <td>{vault.name}</td>
      <td>
        <span className="earnd__apy">{rate}</span>
        {/* Phones have no column for it. */}
        {inside && <small className="earn-list__in">{value} in</small>}
      </td>
      <td className="num">{total}</td>
      <td className="num">{inside ? value : <span className="pfd__soft">—</span>}</td>
      <td>
        <button
          type="button"
          className="earn-list__go"
          data-quiet={quiet || undefined}
          data-plain={inside || undefined}
          aria-haspopup="dialog"
          aria-label={`${inside ? 'Manage' : 'Deposit'} ${vault.asset}`}
          onFocus={reach}
        >
          {inside ? 'Manage' : 'Deposit'}
        </button>
      </td>
    </tr>
  );
}
