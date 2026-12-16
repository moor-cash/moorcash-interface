import {
  ArrowLeftLinear,
  ArrowRightLinear,
  CopyLinear,
  ShieldWarningBold,
} from '../components/icons';
import { Term } from '../components/InfoTip';
import { TIPS } from './tips';
import type { ReactNode } from 'react';
import type { Address } from 'viem';

import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { AutoWidth, Reveal, Swap } from '../components/Presence';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { amountText, dateText, pctText } from '../lib/format';
import { useFlash } from '../lib/hooks';
import {
  isHttps,
  unstakeState,
  type LiveRegistry,
  type RelayerAccount,
  type RelayerRow,
} from '../lib/relayers';
import { useSession } from '../lib/session';
import { EXAMPLE_NOTE, exampleProbe } from './example';
import { FeeList } from './FeeList';
import { useFeeDoc } from './hooks';
import { ShareBar } from './ShareBar';
import { ExampleChip, FlagChip, RelayerChip } from './StatusChip';
import type { FeeProbe, RelayerActions } from './useRelayers';
import { YourRelayer } from './YourRelayer';
import { Addr, Card } from '../components/chain/parts';
import { Countdown } from '../components/chain/Countdown';
import { useNow } from '../components/chain/useNow';

function Back() {
  return (
    <Link className="vback" href={RELAYERS_PATH}>
      <ArrowLeftLinear size={16} aria-hidden="true" />
      All relayers
    </Link>
  );
}

function CopyUrl({ url }: { url: string }) {
  const [copied, flash] = useFlash('');
  return (
    <button
      type="button"
      className="vaddr__btn"
      aria-label={copied ? 'Copied' : 'Copy URL'}
      onClick={() => {
        void navigator.clipboard?.writeText(url);
        flash('yes', 1400);
      }}
    >
      <Swap k={copied ? 'done' : 'copy'} y={0} scale={0.7}>
        {copied ? <Mark tone="ok" size={16} /> : <CopyLinear size={16} aria-hidden="true" />}
      </Swap>
    </button>
  );
}

/** "Use this relayer": pins it in Settings. Choosing automatically stays the default; this is an explicit choice. */
function Pin({ address }: { address: Address }) {
  const { settings, setSettings } = useSession();
  const pinned = settings.relay === 'network' && settings.relayerId === address.toLowerCase();
  const [justPinned, flash] = useFlash(false);
  const label = pinned
    ? justPinned
      ? 'In use · Change in Settings'
      : 'In use'
    : 'Use this relayer';
  return (
    <button
      type="button"
      className="act act--sm act--quiet vbtn"
      aria-pressed={pinned}
      disabled={pinned}
      onClick={() => {
        setSettings({ relay: 'network', relayerId: address.toLowerCase() });
        flash(true, 4000);
      }}
    >
      <AutoWidth className="vbtn__label">
        <Swap k={label} y={3} enter={0.14} exit={0.1}>
          <span className="vbtn__text">
            {pinned && <Mark tone="ok" size={16} />}
            {label}
          </span>
        </Swap>
      </AutoWidth>
    </button>
  );
}

/** Sits on top of the example page the whole time, so no part of it reads as a real relayer. */
function ExampleBanner({ children }: { children: ReactNode }) {
  return (
    <aside className="rl-banner" aria-label="Example">
      <p className="rl-banner__note">
        <ExampleChip />
        <span>{EXAMPLE_NOTE}</span>
      </p>
      <div className="rl-banner__ctl">
        <span className="rl-banner__label">Show the unstake as</span>
        {children}
      </div>
    </aside>
  );
}

/** One relayer: who it is, its stake and share, its own fee list, and what it can and can't do. */
export function RelayerDetail({
  live,
  row,
  account,
  actions,
  probe,
  example,
}: {
  live: LiveRegistry;
  row: RelayerRow;
  account: RelayerAccount | null;
  actions: RelayerActions | null;
  probe: FeeProbe;
  /** The illustrative relayer: a banner with its own controls, made-up fees, and actions that send nothing. */
  example?: { controls: ReactNode };
}) {
  const now = useNow(row.pending > 0n ? 1000 : 60_000);
  const fees = useFeeDoc(row.url, example ? exampleProbe : probe);
  const { symbol, decimals } = live.rules.token;
  const mine = account?.registered && account.address === row.address ? account : null;
  const meElsewhere = account?.registered && !mine ? account.address : null;
  const unstake = unstakeState(row, now);
  const stats = live.relays?.get(row.address.toLowerCase());

  return (
    <article className="rl-detail">
      <Back />
      {example && <ExampleBanner>{example.controls}</ExampleBanner>}
      <header className="vcard rl-detail__head">
        <div className="rl-detail__chips">
          <RelayerChip status={row.status} />
          {!row.https && <FlagChip>Not https</FlagChip>}
          {row.bypassing && <FlagChip>Skipped on this device</FlagChip>}
          {meElsewhere && (
            <Link
              className="vlink vlink--sm rl-detail__mine"
              href={`${RELAYERS_PATH}/${meElsewhere}`}
            >
              Go to your relayer
              <ArrowRightLinear size={16} aria-hidden="true" />
            </Link>
          )}
        </div>
        <h1 className="vdetail__title rl-detail__title">
          {example ? 'Example relayer' : (row.host ?? shortHex(row.address))}
        </h1>
        <p className="rl-detail__url">
          <code>{row.url}</code>
          <CopyUrl url={row.url} />
        </p>
        {example ? (
          <p className="rl-detail__meta">
            <code>{shortHex(row.address)}</code>
          </p>
        ) : (
          <p className="rl-detail__meta">
            <Addr address={row.address} chain={live.config.chain} />
            <span>Registered #{row.index + 1}</span>
          </p>
        )}
        {!example && row.status === 'active' && fees.kind === 'ok' && !row.bypassing && (
          <div className="rl-detail__pin">
            <Pin address={row.address} />
          </div>
        )}
      </header>

      {mine && (
        <YourRelayer
          live={live}
          account={mine}
          https={isHttps(mine.url)}
          actions={actions}
          probe={probe}
          demo={!!example}
        />
      )}

      <Card title="Stake" className="rl-stats">
        <dl className="vlock__rows">
          <div>
            <dt>
              <Term tip={TIPS.stake}>Stake</Term>
            </dt>
            <dd>
              {amountText(row.staked, decimals)} {symbol}
            </dd>
          </div>
          <div>
            <dt>
              <Term tip={TIPS.share} label="What is the share of active stake?">
                Share of active stake
              </Term>
            </dt>
            <dd>
              {row.share !== null ? (
                <span className="rl-stats__share">
                  <ShareBar share={row.share} wide />
                  {pctText(row.staked, live.totalActiveStake)}%
                </span>
              ) : (
                'Not active, so never picked'
              )}
            </dd>
          </div>
          {/* The owner's panel above already shows the unstake; the same line twice reads as noise. */}
          {!mine && (
            <div>
              <dt>
                <Term tip={TIPS.unstake} label="How does unstaking work?">
                  Unstaking
                </Term>
              </dt>
              <dd>
                {unstake === 'none' ? (
                  'Nothing'
                ) : (
                  <>
                    {amountText(row.pending, decimals)} {symbol}
                    {' · '}
                    {unstake === 'ready' ? (
                      `Unlocked ${dateText(row.unlockAt)}`
                    ) : (
                      <Countdown to={row.unlockAt} prefix="Unlocks in" />
                    )}
                  </>
                )}
              </dd>
            </div>
          )}
          {row.status !== 'active' && (
            <div>
              <dt>Below minimum by</dt>
              <dd>
                {amountText(live.rules.minStake - row.staked, decimals)} {symbol}
              </dd>
            </div>
          )}
          {live.relays && (
            <div>
              <dt>Relays (from chain)</dt>
              <dd>
                {stats
                  ? `${stats.count}${stats.last ? ` · last ${dateText(stats.last)}` : ''} · ${amountText(stats.burned, decimals)} ${symbol} burned`
                  : 'None yet'}
              </dd>
            </div>
          )}
        </dl>
      </Card>

      <FeeList read={fees} example={!!example} />

      <Reveal show={row.bypassing}>
        <aside className="vrisk tint--amber" aria-label="Skipped on this device">
          <Mark tone="warn" chip={24} icon={ShieldWarningBold} className="vrisk__icon" />
          <p>
            This device saw this relayer send a transaction around the relay router, skipping the
            stake burn. The app no longer offers it here.
          </p>
        </aside>
      </Reveal>

      <Link className="vlink vlink--sm" href="/docs/relayers">
        Read how relayers work
        <ArrowRightLinear size={16} aria-hidden="true" />
      </Link>
    </article>
  );
}

/** A valid address that never registered, or one past the 500 entries the app reads. */
export function NotRegistered() {
  return (
    <section className="vcard vmissing" aria-labelledby="rl-notreg-title">
      <h1 id="rl-notreg-title" className="vhead__title">
        Not a registered relayer
      </h1>
      <p>This address has never registered in the relayer registry.</p>
      <Link className="act act--sm act--quiet vbtn" href={RELAYERS_PATH}>
        All relayers
      </Link>
    </section>
  );
}
