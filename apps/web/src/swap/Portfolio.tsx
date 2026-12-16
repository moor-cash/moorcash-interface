import { useEffect } from 'react';
import {
  ArrowRightUpBold,
  GlobalBold,
  LockKeyholeMinimalisticBold,
  DownloadMinimalisticBold,
  UploadMinimalisticBold,
  TransferHorizontalBold,
} from '../components/icons';
import {
  CHAINS,
  COMING_SOON,
  TOKENS,
  fmt,
  poolLive,
  usdOf,
  usdText,
  type Balances,
  type Symbol,
} from '../lib/market';
import { useMask, useSession } from '../lib/session';
import { ChainMark, TokenIcon } from '../components/Logos';
import { IconChip } from '../components/IconChip';
import { Term } from '../components/InfoTip';
import type { Tab } from '../components/navItems';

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

const PUBLIC_TIP =
  'What the connected wallet holds outside Moor. Like any wallet, anyone can look it up onchain.';
const PRIVATE_TIP =
  'Tokens you hold inside the Moor pool. Onchain they sit in the pool rather than under your address; moving tokens in or out is public.';

const sumOrNull = (list: (number | null)[]) =>
  list.some((v) => v === null) ? null : list.reduce<number>((s, v) => s + (v ?? 0), 0);

/** Everything the wallet holds across Moor's six networks, wallet and private balance side by side. */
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
  const { connected, unlocked, publicByChain, privateByChain, loadAllChains, allLoading } =
    useSession();
  const mask = useMask();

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
              <IconChip icon={GlobalBold} hue="blue" size={24} />
              Public wallet
            </span>
            <small>What the wallet holds outside Moor. Anyone can look it up onchain.</small>
          </div>
          <div className="pf__ghost-tile tint">
            <span className="pf__ghost-head">
              <IconChip icon={LockKeyholeMinimalisticBold} hue="green" size={24} />
              Private balance
            </span>
            <small>What you hold in the Moor pool. Your own key reads it from the chain.</small>
          </div>
        </div>
      </section>
    );
  }

  // A network not read yet (or unreachable) shows no figure instead of a zero.
  const pub = CHAINS.map((c) => {
    const b = publicByChain[c.id];
    return { c, v: b ? value(b) : null, read: !!b };
  });
  const privChains = CHAINS.filter((c) => poolLive(c.id));
  const anyPrivate = privChains.length > 0;
  const priv = CHAINS.map((c) => {
    const b = privateByChain[c.id];
    return { c, v: unlocked && b && poolLive(c.id) ? value(b) : 0 };
  });
  const pubTotal = sumOrNull(pub.map((x) => x.v));
  const privTotal = unlocked ? sumOrNull(priv.map((x) => x.v)) : 0;
  const grand = pubTotal === null || privTotal === null ? null : pubTotal + privTotal;
  const tokens = TOKENS.map((t) => {
    const pubAmt = CHAINS.reduce((s, c) => s + (publicByChain[c.id]?.[t.symbol] ?? 0), 0);
    const privAmt = unlocked
      ? privChains.reduce((s, c) => s + (privateByChain[c.id]?.[t.symbol] ?? 0), 0)
      : 0;
    const amt = pubAmt + privAmt;
    return { t, amt, v: usdOf(amt, t.symbol) };
  })
    .filter((x) => x.amt > 0)
    .sort((a, b) => (b.v ?? 0) - (a.v ?? 0));
  const share = (part: number | null) =>
    grand && part !== null ? `${(part / grand) * 100}%` : '0%';

  return (
    <section className="pf" aria-label="Portfolio">
      <header className="pf__head">
        <div>
          <h1>Portfolio</h1>
          <p className="pf__total">
            {allLoading ? (
              <span className="skel skel--lg" aria-label="Loading" />
            ) : (
              mask(usdText(grand))
            )}
          </p>
        </div>
        <button type="button" className="chip" onClick={loadAllChains} disabled={allLoading}>
          {allLoading ? 'Reading…' : 'Refresh'}
        </button>
      </header>

      <nav className="pf__acts" aria-label="Actions">
        {(
          [
            ['Deposit', DownloadMinimalisticBold, 'brand', onMoveIn],
            ['Swap', TransferHorizontalBold, 'sky', () => onTab('swap')],
            ['Send', ArrowRightUpBold, 'blue', () => onTab('send')],
            ['Withdraw', UploadMinimalisticBold, 'sky', () => onTab('withdraw')],
          ] as const
        ).map(([name, Icon, hue, run]) => (
          <button key={name} type="button" className="pf__act" onClick={run}>
            <span className={`pf__act-icon ic--${hue}`}>
              <Icon size={24} aria-hidden="true" />
            </span>
            {name}
          </button>
        ))}
      </nav>

      <div className="pf__split">
        <div className="pf__card tint">
          <h2>
            <IconChip icon={GlobalBold} hue="blue" size={24} />
            <Term tip={PUBLIC_TIP}>Public wallet</Term>
          </h2>
          <p className="pf__num">{mask(usdText(pubTotal))}</p>
          <span className="pf__bar">
            <span style={{ width: share(pubTotal) }} />
          </span>
        </div>
        <div className="pf__card tint">
          <h2>
            <IconChip icon={LockKeyholeMinimalisticBold} hue="green" size={24} />
            <Term tip={PRIVATE_TIP}>Private balance</Term>
          </h2>
          {!anyPrivate ? (
            <p className="pf__note">{COMING_SOON}</p>
          ) : unlocked ? (
            <>
              <p className="pf__num">{mask(usdText(privTotal))}</p>
              <span className="pf__bar">
                <span style={{ width: share(privTotal) }} />
              </span>
            </>
          ) : (
            <button type="button" className="linkbtn" onClick={onOpenPrivate}>
              Sign to include it
            </button>
          )}
        </div>
      </div>

      <h2 className="pf__sub">By network</h2>
      <ul className="pf__list">
        {pub.map(({ c, v, read }, i) => (
          <li key={c.id}>
            <ChainMark id={c.id} size={28} />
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

      <h2 className="pf__sub">By token</h2>
      {tokens.length === 0 && !allLoading ? (
        <p className="pf__note">No tokens found on these networks.</p>
      ) : (
        <ul className="pf__list">
          {tokens.map(({ t, amt, v }) => (
            <li key={t.symbol}>
              <TokenIcon symbol={t.symbol} size={28} />
              <span className="pf__name">
                {t.symbol}
                <small>{t.name}</small>
              </span>
              <span className="pf__amt">
                <b>{mask(fmt(amt))}</b>
                <small>{mask(usdText(v))}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
