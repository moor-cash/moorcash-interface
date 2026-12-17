import { useEffect, useState } from 'react';
import {
  AltArrowDownLinear,
  ArrowRightUpBold,
  DownloadMinimalisticBold,
  RefreshLinear,
  ShieldCheckBold,
  ShieldWarningBold,
  TransferHorizontalBold,
  UploadMinimalisticBold,
  type Icon,
} from '../components/icons';
import {
  CHAINS,
  chainOf,
  COMING_SOON,
  TOKENS,
  fmt,
  poolLive,
  usd,
  usdOf,
  usdText,
  type Balances,
  type Symbol,
} from '../lib/market';
import { useMask, useSession } from '../lib/session';
import { RollingNumber } from '../components/RollingNumber';
import { ChainMark, TokenIcon } from '../components/Logos';
import { IconChip } from '../components/IconChip';
import { InfoTip } from '../components/InfoTip';
import { SlideThumb } from '../components/Presence';
import type { Tab } from '../components/navItems';
import '../ux-portfolio.css';

/** Dollar value of a set of balances; null while any held token has no live price. */
function value(b: Balances): number | null {
  let sum = 0;
  for (const k of Object.keys(b) as Symbol[]) {
    if (!b[k]) continue;
    const v = usdOf(b[k], k);
    if (v === null) return null;
    sum += v;
  }
  return sum;
}

const sumOrNull = (list: (number | null)[]) =>
  list.some((v) => v === null) ? null : list.reduce<number>((s, v) => s + (v ?? 0), 0);

type Scope = 'all' | 'private' | 'public';

const SCOPES: { value: Scope; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'private', label: 'Private' },
  { value: 'public', label: 'Public' },
];

/** A track filled to `part` (0 to 1) by scaling, so a new figure never lays the row out again. */
function ShareBar({ part, privatePart }: { part: number; privatePart?: number | undefined }) {
  return (
    <span className="pfd__bar" aria-hidden="true">
      <span className="pfd__fill" style={{ transform: `scaleX(${part})` }} />
      {privatePart !== undefined && (
        <span
          className="pfd__fill pfd__fill--private"
          style={{ transform: `scaleX(${privatePart})` }}
        />
      )}
    </span>
  );
}

const pct = (n: number) => (n > 0 && n < 0.01 ? '<1%' : `${Math.round(n * 100)}%`);

/** Everything the wallet holds across Moor's networks, with the private balance and the public wallet side by side. */
export function Portfolio({
  onOpenPrivate,
  onConnect,
  onTab,
  onMoveIn,
}: {
  onOpenPrivate: () => void;
  onConnect: () => void;
  onTab: (t: Tab) => void;
  onMoveIn: () => void;
}) {
  const {
    connected,
    unlocked,
    publicByChain,
    privateByChain,
    loadAllChains,
    allLoading,
    settings,
    chain,
  } = useSession();
  // The local test chain is kept out of CHAINS; while the app runs on it, it counts here too, so this page and the
  // wallet pill in the header read the same balances.
  const chains = chain === 'local' ? [chainOf('local'), ...CHAINS] : CHAINS;
  const mask = useMask();
  const [scope, setScope] = useState<Scope>('all');
  // Until the first read starts nothing is known, which is still loading rather than an empty wallet.
  const [readStarted, setReadStarted] = useState(allLoading);
  if (allLoading && !readStarted) setReadStarted(true);

  // The wallet is read on every network once when the page opens.
  useEffect(() => {
    if (connected) loadAllChains();
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!connected) {
    return (
      <section className="pf pf--empty">
        <h1>Portfolio</h1>
        <p>Connect a wallet to see what it holds on every network, in public and in private.</p>
        <button type="button" className="act act--accent act--sm" onClick={onConnect}>
          Connect wallet
        </button>
        {/* The two balances the page shows once connected and what sets them apart. No figures until then. */}
        <div className="pf__ghost">
          <div className="pf__ghost-tile tint">
            <span className="pf__ghost-head">
              <IconChip icon={ShieldWarningBold} hue="amber" size={24} />
              Public wallet
            </span>
            <small>What the wallet holds outside Moor. Anyone can look it up onchain.</small>
          </div>
          <div className="pf__ghost-tile tint">
            <span className="pf__ghost-head">
              <IconChip icon={ShieldCheckBold} hue="green" size={24} />
              Private balance
            </span>
            <small>What you hold in the Moor pool. Your own key reads it from the chain.</small>
          </div>
        </div>
      </section>
    );
  }

  const loading = allLoading || (!readStarted && !chains.some((c) => publicByChain[c.id]));

  // A network not read yet (or unreachable) shows no figure instead of a zero.
  const pub = chains.map((c) => {
    const b = publicByChain[c.id];
    return { c, v: b ? value(b) : null, read: !!b };
  });
  const privChains = chains.filter((c) => poolLive(c.id));
  const anyPrivate = privChains.length > 0;
  const priv = chains.map((c) => {
    const b = privateByChain[c.id];
    return { c, v: unlocked && b && poolLive(c.id) ? value(b) : 0 };
  });
  const pubTotal = sumOrNull(pub.map((x) => x.v));
  const privTotal = unlocked ? sumOrNull(priv.map((x) => x.v)) : 0;
  const grand = pubTotal === null || privTotal === null ? null : pubTotal + privTotal;

  const total = scope === 'all' ? grand : scope === 'private' ? privTotal : pubTotal;
  // The private view has nothing to show until the pool is live here and the balance is opened.
  const privateBlocked = scope === 'private' && (!anyPrivate || !unlocked);

  const tokens = TOKENS.map((t) => {
    const pubAmt = chains.reduce((s, c) => s + (publicByChain[c.id]?.[t.symbol] ?? 0), 0);
    const privAmt = unlocked
      ? privChains.reduce((s, c) => s + (privateByChain[c.id]?.[t.symbol] ?? 0), 0)
      : 0;
    const amt = scope === 'all' ? pubAmt + privAmt : scope === 'private' ? privAmt : pubAmt;
    return {
      t,
      amt,
      v: usdOf(amt, t.symbol),
      inPrivate: scope !== 'public' && privAmt > 0,
      inPublic: scope !== 'private' && pubAmt > 0,
      privV: usdOf(privAmt, t.symbol),
    };
  })
    .filter((x) => x.amt > 0)
    .sort((a, b) => (b.v ?? 0) - (a.v ?? 0));

  // Shares are of what is priced in the list, so one unreachable network does not blank every bar.
  const listed = tokens.reduce((s, x) => s + (x.v ?? 0), 0);
  const partOf = (n: number | null) => (listed && n !== null ? Math.min(1, n / listed) : 0);
  const privShare = grand && privTotal ? privTotal / grand : 0;

  const actions: [string, Icon, string, () => void][] = [
    ['Deposit', DownloadMinimalisticBold, '', onMoveIn],
    ['Swap', TransferHorizontalBold, 'ic--sky', () => onTab('swap')],
    ['Send', ArrowRightUpBold, 'ic--blue', () => onTab('send')],
    ['Withdraw', UploadMinimalisticBold, 'ic--sky', () => onTab('withdraw')],
  ];

  let headline;
  if (loading) headline = <span className="skel skel--lg" aria-label="Loading" />;
  else if (privateBlocked)
    headline = !anyPrivate ? (
      <span className="pfd__muted">{COMING_SOON}</span>
    ) : (
      <button type="button" className="pfd__sign" onClick={onOpenPrivate}>
        Sign to see your private balance
      </button>
    );
  else if (total === null || settings.hideBalances) headline = mask(usdText(total));
  else headline = <RollingNumber value={usd(total)} />;

  return (
    <section className="pf pfd" aria-label="Portfolio">
      <header className="pfd__top">
        <h1>Portfolio</h1>
        <div className="seg pfd__scope" role="radiogroup" aria-label="Balance to show">
          {SCOPES.map((s) => (
            <label key={s.value} className="seg__opt">
              {scope === s.value && <SlideThumb className="seg__thumb" group="portfolio-scope" />}
              <input
                type="radio"
                name="portfolio-scope"
                className="sr-only"
                value={s.value}
                checked={scope === s.value}
                onChange={() => setScope(s.value)}
              />
              {s.label}
            </label>
          ))}
        </div>
        <button
          type="button"
          className="pfd__refresh"
          onClick={loadAllChains}
          disabled={allLoading}
          aria-label={allLoading ? 'Reading balances' : 'Refresh'}
        >
          <RefreshLinear size={20} aria-hidden="true" />
        </button>
      </header>

      <div className="pfd__hero">
        <div className="pfd__balance">
          <p className="pfd__total">{headline}</p>
          <div className="pfd__split">
            <ShareBar part={grand ? 1 : 0} privatePart={privShare} />
            <ul className="pfd__legend">
              <li>
                <ShieldCheckBold size={16} className="pfd__glyph ic--green" aria-hidden="true" />
                Private
                <b>{!anyPrivate ? COMING_SOON : unlocked ? mask(usdText(privTotal)) : 'Locked'}</b>
              </li>
              <li>
                <ShieldWarningBold size={16} className="pfd__glyph ic--amber" aria-hidden="true" />
                Public
                <b>{loading ? '…' : mask(usdText(pubTotal))}</b>
              </li>
              <li>
                <InfoTip label="What is private and what is public?">
                  Private is what you hold in the Moor pool: only your own key can read it. Public
                  is what this wallet holds outside Moor: anyone can look it up onchain.
                </InfoTip>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <nav className="pfd__actions" aria-label="Actions">
        {actions.map(([name, Glyph, hue, run]) => (
          <button
            key={name}
            type="button"
            className={hue ? 'pfd__action' : 'pfd__action pfd__action--main'}
            onClick={run}
          >
            <Glyph size={20} className={`pfd__glyph ${hue}`} aria-hidden="true" />
            {name}
          </button>
        ))}
      </nav>

      <section className="pfd__tokens" aria-labelledby="pfd-tokens">
        <h2 id="pfd-tokens" className="sr-only">
          Tokens
        </h2>
        {(loading || (!privateBlocked && tokens.length > 0)) && (
          <div className="pfd__thead" aria-hidden="true">
            <span>Token</span>
            <span>Amount</span>
            <span>Value</span>
            <span>Share</span>
          </div>
        )}
        {loading ? (
          <ul className="pfd__rows" aria-busy="true" aria-label="Loading tokens">
            {[0, 1, 2].map((i) => (
              <li key={i} className="pfd__row">
                <span className="pfd__coin">
                  <span className="skel pfd__skel-dot" />
                  <span className="skel" />
                </span>
                <span className="pfd__amt">
                  <span className="skel skel--sm" />
                </span>
                <span className="pfd__val">
                  <span className="skel skel--sm" />
                </span>
                <span className="pfd__share">
                  <span className="skel pfd__skel-bar" />
                </span>
              </li>
            ))}
          </ul>
        ) : privateBlocked ? (
          <p className="pfd__empty">Your private tokens show here once the balance is open.</p>
        ) : tokens.length === 0 ? (
          <div className="pfd__none">
            <b>Nothing here yet</b>
            <p>
              {scope === 'public'
                ? 'This wallet holds none of the tokens Moor supports.'
                : 'Deposit a token to start your private balance.'}
            </p>
            <button type="button" className="act act--primary act--sm" onClick={onMoveIn}>
              Deposit
            </button>
          </div>
        ) : (
          <ul className="pfd__rows">
            {tokens.map(({ t, amt, v, inPrivate, inPublic, privV }) => {
              const part = partOf(v);
              const where = [inPrivate && 'private', inPublic && 'in public'].filter(Boolean);
              return (
                <li key={t.symbol} className="pfd__row">
                  <span className="pfd__coin">
                    <TokenIcon symbol={t.symbol} size={36} />
                    <span className="pfd__name">
                      <b>{t.name}</b>
                      <small>
                        {t.symbol}
                        <span className="pfd__where" title={`Held ${where.join(' and ')}`}>
                          <span className="sr-only">, held {where.join(' and ')}</span>
                          {inPrivate && (
                            <ShieldCheckBold
                              size={12}
                              className="pfd__glyph ic--green"
                              aria-hidden="true"
                            />
                          )}
                          {inPublic && (
                            <ShieldWarningBold
                              size={12}
                              className="pfd__glyph ic--amber"
                              aria-hidden="true"
                            />
                          )}
                        </span>
                      </small>
                    </span>
                  </span>
                  <span className="pfd__amt">
                    {mask(fmt(amt))} <small>{t.symbol}</small>
                  </span>
                  <span className="pfd__val">{mask(usdText(v))}</span>
                  <span className="pfd__share">
                    <ShareBar
                      part={part}
                      privatePart={scope === 'all' && inPrivate ? partOf(privV) : undefined}
                    />
                    <small>{pct(part)}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <details className="pfd__networks">
        <summary>
          By network
          <AltArrowDownLinear size={16} aria-hidden="true" />
        </summary>
        <ul className="pf__list">
          {pub.map(({ c, v, read }, i) => (
            <li key={c.id}>
              <ChainMark id={c.id} size={32} />
              <span className="pf__name">{c.name}</span>
              <span className="pf__cols">
                <span>
                  <small>Public</small>
                  {allLoading ? <span className="skel skel--sm" /> : read ? mask(usdText(v)) : '—'}
                </span>
                <span>
                  <small>Private</small>
                  {!poolLive(c.id) ? '—' : unlocked ? mask(usdText(priv[i]?.v ?? null)) : '—'}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
