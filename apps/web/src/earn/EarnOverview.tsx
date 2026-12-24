import { useContext, useId, useState, type ReactNode } from 'react';

import { InfoTip } from '../components/InfoTip';
import { Link } from '../components/Link';
import { ChainMark, TokenIcon } from '../components/Logos';
import { Reveal, SlideThumb } from '../components/Presence';
import { interestOf, rateOver, type VaultFacts } from '../lib/earn';
import type { EarnVault } from '../lib/earnVaults';
import { chainOf, FEE, feePct, fmt, poolAction, usd, usdOf, usdText } from '../lib/market';
import { usePoolLive } from '../lib/pool';
import { useMask, useSession } from '../lib/session';
import { OpenConnect, useOpenSign } from '../swap/connect';
import { CollateralMark, LendingMark } from './CollateralMark';
import { Head, MoreToggle, Rows, VaultLink } from './pieces';
import { slicesOf } from './slices';
import { bigUsd, rateText } from './text';
import { useFocusIn } from './useFocusIn';

const HELP = '/docs/earn';

function Stat({ label, tip, children }: { label: string; tip?: ReactNode; children: ReactNode }) {
  return (
    <div className="earnd__stat">
      <dt>
        {label}
        {tip}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The logos of the largest collateral, and behind the (?) how much stands on each. */
function Exposure({ vault, facts }: { vault: EarnVault; facts: VaultFacts | null }) {
  const lending = facts?.lending;
  if (!lending) return <Stat label="Exposure">—</Stat>;
  const slices = slicesOf(lending, vault.asset);
  return (
    <Stat
      label="Exposure"
      tip={
        <InfoTip label="What does the vault lend against?" className="earnd__tip">
          <span className="backing">
            <span className="backing__bar" aria-hidden="true">
              {slices.map((s) => (
                <span key={s.key} data-hue={s.hue} style={{ flexGrow: s.amount }} />
              ))}
            </span>
            {slices.map((s) => (
              <span key={s.key} className="backing__row">
                <span className="backing__name">
                  {s.of.length > 0 ? (
                    <span className="backing__marks">
                      {s.of.slice(0, 4).map((c) => (
                        <span key={c.address}>
                          <CollateralMark vault={vault} of={c} size={20} />
                        </span>
                      ))}
                    </span>
                  ) : (
                    <TokenIcon symbol={vault.asset} size={20} />
                  )}
                  {s.name}
                </span>
                <span className="num">{bigUsd(s.amount, vault.asset)}</span>
                <span className="backing__dot" data-hue={s.hue} aria-hidden="true" />
              </span>
            ))}
          </span>
        </InfoTip>
      }
    >
      <span className="earnd__stack">
        {slices
          .flatMap((s) => (s.of.length === 1 ? s.of : []))
          .slice(0, 4)
          .map((c) => (
            <CollateralMark key={c.address} vault={vault} of={c} size={24} />
          ))}
      </span>
    </Stat>
  );
}

function Details({ vault, facts }: { vault: EarnVault; facts: VaultFacts | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const fee = feePct(FEE.privateSwap);
  return (
    <>
      <dl className="earnd__grid">
        <Stat
          label="Current APY"
          tip={
            <InfoTip label="What is the current APY?">
              What the vault paid over the last 7 days, as a yearly rate. It moves with what
              borrowers pay. Moor’s fees are not taken off.
            </InfoTip>
          }
        >
          <span className="earnd__apy">{rateText(facts && rateOver(facts, 7))}</span>
        </Stat>
        <Exposure vault={vault} facts={facts} />
        <Stat label="Total deposits">{bigUsd(facts?.totalAssets, vault.asset)}</Stat>
        <Stat label="Liquidity">{bigUsd(facts?.lending?.liquidity, vault.asset)}</Stat>
      </dl>
      <div className="earnd__fold">
        <MoreToggle open={open} controls={id} onToggle={() => setOpen((v) => !v)} />
        <div id={id}>
          <Reveal show={open}>
            <Rows
              items={[
                {
                  key: 'curator',
                  label: 'Curator',
                  value: (
                    <span className="earnd__net">
                      <LendingMark name={vault.curatorLogo} size={16} />
                      {vault.curator}
                    </span>
                  ),
                },
                { key: 'vault', label: 'Vault', value: <VaultLink vault={vault} /> },
                {
                  key: 'network',
                  label: 'Network',
                  value: (
                    <span className="earnd__net">
                      <ChainMark id={vault.chain} size={16} />
                      {chainOf(vault.chain).name}
                    </span>
                  ),
                },
                {
                  key: 'month',
                  label: 'APY over 30 days',
                  value: rateText(facts && rateOver(facts, 30)),
                },
                { key: 'fee', label: 'Moor fee', value: `${fee} in, ${fee} out` },
              ]}
            />
            <p className="earnd__small">
              Moor does not run this vault or set its rate. If a loan is not repaid, everyone in the
              vault shares the loss. Read{' '}
              <Link className="earnd__inline" href={HELP}>
                how Earn works
              </Link>{' '}
              and the{' '}
              <Link className="earnd__inline" href="/terms-of-use">
                Terms of Use
              </Link>
              .
            </p>
          </Reveal>
        </div>
      </div>
    </>
  );
}

/** What stands between the visitor and a deposit, one press at a time; null once nothing does. */
function useGate(vault: EarnVault): { label: string; run: () => void; busy?: boolean } | null {
  const { connected, unlocked, chain, setChain, switchingTo } = useSession();
  const openConnect = useContext(OpenConnect);
  const openSign = useOpenSign();
  if (!connected) return { label: 'Connect wallet', run: () => openConnect?.() };
  const { name } = chainOf(vault.chain);
  if (chain !== vault.chain)
    return {
      label: switchingTo ? 'Switching…' : `Switch to ${name}`,
      run: () => void setChain(vault.chain),
      busy: !!switchingTo,
    };
  return unlocked ? null : { label: 'Open private balance', run: openSign };
}

const TABS = ['balance', 'details'] as const;

/** The first view: the vault in four figures, or what the private balance has in it, and the way in and out. */
export function EarnOverview({
  vault,
  facts,
  onDeposit,
  onWithdraw,
  onClose,
}: {
  vault: EarnVault;
  facts: VaultFacts | null;
  onDeposit: () => void;
  onWithdraw: () => void;
  onClose: () => void;
}) {
  const { privateByChain, privateMoves, unlocked } = useSession();
  const mask = useMask();
  const live = usePoolLive(vault.chain);
  const gate = useGate(vault);
  const [tab, setTab] = useState<(typeof TABS)[number]>('balance');
  const uid = useId();
  const heading = useFocusIn<HTMLHeadingElement>();
  const shares = unlocked ? (privateByChain[vault.chain]?.[vault.symbol] ?? 0) : 0;
  const worth = facts && shares * facts.now.price;
  const moves = privateMoves[vault.chain] ?? null;
  const interest = facts && moves && interestOf(vault, moves, facts);
  const money = (n: number | null) => (n === null ? '—' : mask(usdText(usdOf(n, vault.asset))));
  const rate = facts && rateOver(facts, 7);
  const yearlyUsd = worth === null || rate === null ? null : usdOf(worth * rate, vault.asset);
  const yearly = yearlyUsd === null ? '—' : mask(`+${usd(yearlyUsd)}`);
  const first = poolAction(live, gate?.label ?? 'Deposit', gate?.busy);
  const start = gate?.run ?? onDeposit;

  return (
    <div className="earnd__view">
      <Head
        aside={
          <Link className="earnd__help" href={HELP}>
            Help
          </Link>
        }
        onClose={onClose}
      />
      <div className="earnd__intro">
        <TokenIcon symbol={vault.asset} size={48} />
        <h2 ref={heading} tabIndex={-1}>
          Earn with {vault.asset}
        </h2>
        <p>Earn interest on your private {vault.asset} with no lock-up</p>
      </div>
      {shares > 0 && (
        <div className="modes earnd__tabs" role="tablist" aria-label="Your balance or the vault">
          {TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`${uid}-${id}`}
              aria-selected={tab === id}
              aria-controls={`${uid}-panel`}
              tabIndex={tab === id ? 0 : -1}
              className="modes__tab"
              onClick={() => setTab(id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const next = tab === 'balance' ? 'details' : 'balance';
                setTab(next);
                document.getElementById(`${uid}-${next}`)?.focus();
              }}
            >
              {tab === id && <SlideThumb className="modes__pill" group={`${uid}-tabs`} />}
              <span className="modes__label">{id === 'balance' ? 'Balance' : 'Details'}</span>
            </button>
          ))}
        </div>
      )}
      {shares > 0 && tab === 'balance' ? (
        <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-balance`}>
          <Rows
            items={[
              { key: 'worth', label: 'Deposited', value: money(worth) },
              {
                key: 'earned',
                label: 'Lifetime earnings',
                value: (
                  <span className="earnd__gain">
                    {interest === null
                      ? '—'
                      : mask(`${fmt(interest, interest < 1 ? 4 : 2)} ${vault.asset}`)}
                  </span>
                ),
              },
              {
                key: 'rate',
                label: 'Rate',
                value: <span className="earnd__apy">{rateText(rate)} APY</span>,
              },
              {
                key: 'yearly',
                label: 'Projected earnings',
                value: (
                  <>
                    <span className="earnd__gain">{yearly}</span> /year
                  </>
                ),
              },
              {
                key: 'total',
                label: 'Vault size',
                value: bigUsd(facts?.totalAssets, vault.asset),
              },
              {
                key: 'vault',
                label: 'Vault',
                value: (
                  <span className="earnd__net">
                    <LendingMark name={vault.curatorLogo} size={16} />
                    {vault.name}
                  </span>
                ),
              },
              {
                key: 'network',
                label: 'Network',
                value: (
                  <span className="earnd__net">
                    <ChainMark id={vault.chain} size={16} />
                    {chainOf(vault.chain).name}
                  </span>
                ),
              },
            ]}
          />
        </div>
      ) : shares > 0 ? (
        <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-details`}>
          <Details vault={vault} facts={facts} />
        </div>
      ) : (
        <Details vault={vault} facts={facts} />
      )}
      <div className="earnd__acts">
        {shares > 0 && !gate && (
          <button type="button" className="act act--quiet" disabled={!live} onClick={onWithdraw}>
            Withdraw
          </button>
        )}
        <button
          type="button"
          className="act act--primary"
          disabled={first.disabled}
          onClick={start}
        >
          {first.label}
        </button>
      </div>
      <p className="earnd__by">
        Powered by <LendingMark name="morpho" size={16} /> Morpho
      </p>
    </div>
  );
}
