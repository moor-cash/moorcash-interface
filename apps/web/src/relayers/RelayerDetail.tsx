import { ArrowLeft, ArrowRight, Check, Copy, ShieldWarning } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import type { Address } from 'viem';

import { Link } from '../components/Link';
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
import { CanCant } from './parts';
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
      <ArrowLeft size={16} aria-hidden="true" />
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
        {copied ? (
          <Check size={14} weight="bold" className="ic--ok" aria-hidden="true" />
        ) : (
          <Copy size={14} aria-hidden="true" />
        )}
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
            {pinned && <Check size={16} weight="bold" className="ic--ok" aria-hidden="true" />}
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
      <ExampleChip />
      <p>{EXAMPLE_NOTE}</p>
      {children}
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
          {example && <ExampleChip />}
          <RelayerChip status={row.status} />
          {!row.https && <FlagChip>Not https</FlagChip>}
          {row.bypassing && <FlagChip>Skipped on this device</FlagChip>}
          {meElsewhere && (
            <Link
              className="vlink vlink--sm rl-detail__mine"
              href={`${RELAYERS_PATH}/${meElsewhere}`}
            >
              Go to your relayer
              <ArrowRight size={14} aria-hidden="true" />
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
            <span>Made-up address, not on any chain</span>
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
            <dt>Stake</dt>
            <dd>
              {amountText(row.staked, decimals)} {symbol}
            </dd>
          </div>
          <div>
            <dt>Share of active stake</dt>
            <dd>
              {row.share !== null ? (
                <span className="rl-stats__share">
                  {pctText(row.staked, live.totalActiveStake)}%
                  <ShareBar share={row.share} wide />
                </span>
              ) : (
                'Not active, so never picked'
              )}
            </dd>
          </div>
          <div>
            <dt>Unstaking</dt>
            <dd>
              {unstake === 'none' ? (
                'Nothing'
              ) : (
                <>
                  {amountText(row.pending, decimals)} {symbol} ·{' '}
                  {unstake === 'ready' ? (
                    `Unlocked ${dateText(row.unlockAt)}`
                  ) : (
                    <Countdown to={row.unlockAt} prefix="Unlocks in" />
                  )}
                </>
              )}
            </dd>
          </div>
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
        {row.share !== null && (
          <p className="rl-foot">
            Among relayers whose fees are within 20% of the cheapest, this is its chance of being
            picked first.
          </p>
        )}
      </Card>

      <FeeList read={fees} example={!!example} />

      <Reveal show={row.bypassing}>
        <aside className="vrisk" aria-label="Skipped on this device">
          <ShieldWarning size={20} className="vrisk__icon" aria-hidden="true" />
          <p>
            This device saw this relayer send a transaction around the relay router, skipping the
            stake burn. The app no longer offers it here.
          </p>
        </aside>
      </Reveal>

      <CanCant />
      <Link className="vlink vlink--sm" href="/docs/relayers">
        Read how relayers work
        <ArrowRight size={14} aria-hidden="true" />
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
