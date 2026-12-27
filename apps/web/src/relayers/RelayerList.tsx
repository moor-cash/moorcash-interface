import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AddLinear, LayersMinimalisticLinear, MagnifierLinear } from '../components/icons';

import { Link } from '../components/Link';
import { Reveal, SlideThumb } from '../components/Presence';
import { RollingNumber } from '../components/RollingNumber';
import { RELAYERS_PATH } from '../content/pages';
import { amountText } from '../lib/format';
import { rowVariants, SPRING, useReducedMotion } from '../lib/motion';
import {
  SORTS,
  filterRows,
  hostOf,
  relayerStatus,
  runByMoor,
  sortRows,
  type LiveRegistry,
  type RelayerAccount,
  type RelayerFilter,
  type RelayerSort,
} from '../lib/relayers';
import type { FirstRelayer } from '../lib/registry';
import { EXAMPLE_REGISTRY, exampleRelayer } from './example';
import { Figure } from './Figure';
import { FirstRelayerTable } from './FirstRelayer';
import { Notes } from './parts';
import { StatusLine } from './PreLaunch';
import { RelayerRow } from './RelayerRow';
import { RelayerChip } from './StatusChip';
import { SortMenu } from './SortMenu';
import { SummaryGhost, SummaryStrip } from './SummaryStrip';
import { Countdown } from '../components/chain/Countdown';
import { nowSeconds } from '../components/chain/useNow';
import { useHealth, useUnstakeState } from './hooks';
import { healthStatus } from './rules';

const SUB =
  'They send private transactions for you. Moor runs one, and anyone can run a Relayer Agent on the same terms.';

function Head({ mine }: { mine: RelayerAccount | null }) {
  return (
    <header className="vhead">
      <div>
        <h1 className="vhead__title">Relayer Agent</h1>
        <p className="vhead__sub">{SUB}</p>
      </div>
      {mine?.registered ? (
        <Link className="act act--sm act--quiet vbtn" href={`${RELAYERS_PATH}/${mine.address}`}>
          <LayersMinimalisticLinear size={16} aria-hidden="true" />
          Your relayer
        </Link>
      ) : (
        <Link className="act act--sm act--accent vbtn" href={`${RELAYERS_PATH}/join`}>
          <AddLinear size={16} aria-hidden="true" />
          Run an agent
        </Link>
      )}
    </header>
  );
}

/** One line about the connected wallet's own listing, above the list. */
function MineStrip({ live, mine }: { live: LiveRegistry; mine: RelayerAccount }) {
  const { symbol, decimals } = live.rules.token;
  const unstake = useUnstakeState(mine);
  return (
    <div className="vcard rl-mine-strip">
      <p className="rl-mine-strip__line">
        <strong>{hostOf(mine.url) ?? 'Your relayer'}</strong>
        <RelayerChip status={relayerStatus(mine, live.rules.minStake)} />
        <span>
          <Figure value={amountText(mine.staked, decimals)} unit={symbol} /> staked
        </span>
      </p>
      {unstake !== 'none' && (
        <p className="rl-mine-strip__pending">
          Unstaking {amountText(mine.pending, decimals)} {symbol}:{' '}
          {unstake === 'ready' ? (
            <RelayerChip status="ready" />
          ) : (
            <Countdown to={mine.unlockAt} prefix="Unlocks in" />
          )}
        </p>
      )}
      <Link className="vlink vlink--sm" href={`${RELAYERS_PATH}/${mine.address}`}>
        Manage
      </Link>
    </div>
  );
}

/** The illustrative relayer, set apart above the real list and counted nowhere. */
function ExampleRow() {
  const [{ row }] = useState(() => exampleRelayer('waiting', nowSeconds()));
  return (
    <div className="rl-example">
      <p className="rl-example__cap">Example relayer, not a real one and not counted anywhere.</p>
      <RelayerRow row={row} token={EXAMPLE_REGISTRY.rules.token} relays={null} example />
    </div>
  );
}

/** Before the registry: Moor's own relayer alone, with what it answers right now. */
function FirstRelayerList({ first }: { first: FirstRelayer }) {
  const health = useHealth(first.url);
  const status = healthStatus(health);
  const working = status === 'online' ? 1 : status === 'stopped' ? 0 : null;
  return (
    <div className="rl-list">
      <StatusLine />
      <Head mine={null} />
      <SummaryStrip live={null} working={working} />
      <FirstRelayerTable relayer={first} health={health} />
      <Notes steps />
    </div>
  );
}

/** What /relayers lists: the registry's relayers, or the one Moor runs while there is no registry. */
export function RelayerList({
  first = null,
  ...list
}: {
  live: LiveRegistry | null;
  account: RelayerAccount | null;
  /** Moor's own relayer, while it is the only one there is. */
  first?: FirstRelayer | null;
}) {
  return !list.live && first ? (
    <FirstRelayerList first={first} />
  ) : (
    <RegisteredRelayers {...list} />
  );
}

/** The registry's relayers: summary, Active / All filter, sort and search, and one row each. */
function RegisteredRelayers({
  live,
  account,
}: {
  /** Null before the registry is deployed: the same layout, with nothing in it the chain hasn't set. */
  live: LiveRegistry | null;
  account: RelayerAccount | null;
}) {
  const [filter, setFilter] = useState<RelayerFilter>('active');
  const [sort, setSort] = useState<RelayerSort>('stake');
  const [query, setQuery] = useState('');
  const reduce = useReducedMotion();
  const relayers = live?.relayers ?? [];
  const relays = live?.relays ?? null;
  const activeCount = relayers.filter((r) => r.status === 'active').length;
  const shown = sortRows(filterRows(relayers, filter, query), sort);
  const mine = live && account?.registered ? account : null;
  const counts: Record<RelayerFilter, number> = { active: activeCount, all: relayers.length };
  const empty = relayers.length === 0;

  return (
    <div className="rl-list">
      {!live && <StatusLine />}
      <Head mine={mine} />
      {live && mine && <MineStrip live={live} mine={mine} />}
      <SummaryStrip live={live} />

      <div className="rl-toolbar">
        <div className="vfilter" role="tablist" aria-label="Filter relayers">
          {(['active', 'all'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              className="vfilter__opt"
              onClick={() => setFilter(f)}
            >
              {filter === f && <SlideThumb className="vfilter__thumb" group="relayers-filter" />}
              <span className="vfilter__label">
                {f === 'active' ? 'Active' : 'All'}
                {live && (
                  <>
                    {' '}
                    <RollingNumber className="rl-count" value={String(counts[f])} />
                  </>
                )}
              </span>
            </button>
          ))}
        </div>
        <div className="rl-toolbar__right">
          <label className="rl-search">
            <MagnifierLinear size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search relayers"
              placeholder="Host or address"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <SortMenu value={sort} options={SORTS} onChange={setSort} label="Sort relayers" />
        </div>
      </div>

      {empty ? (
        <>
          <div className="vcard vempty rl-empty">
            <p className="vempty__title">No relayers registered yet</p>
            <p>The first relayers to stake show up here.</p>
          </div>
          <ExampleRow />
        </>
      ) : (
        <>
          <div className="rl-table" data-relays={relays ? '' : undefined}>
            <div className="rl-table__head" aria-hidden="true">
              <span>Relayer</span>
              <span>Stake</span>
              <span>Share</span>
              <span>Status</span>
              {relays && <span>Last relay</span>}
              <span />
            </div>
            <ul className="rl-rows">
              {/* Rows rise in top to bottom once per visit, landing where the loading rows stood. */}
              <AnimatePresence mode="popLayout">
                {shown.map((r, i) => (
                  <m.li
                    key={r.address}
                    // Motion's reducedMotion setting doesn't cover layout moves; a reordered row just fades.
                    layout={!reduce}
                    transition={SPRING.snappy}
                    custom={i}
                    variants={rowVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  >
                    {live && (
                      <RelayerRow
                        row={r}
                        token={live.rules.token}
                        relays={relays}
                        moor={runByMoor(live.config, r.address)}
                      />
                    )}
                  </m.li>
                ))}
              </AnimatePresence>
            </ul>
          </div>

          <Reveal show={shown.length === 0}>
            <p className="vempty__line">
              No relayers match.{' '}
              {query && (
                <button type="button" className="vlinkbtn" onClick={() => setQuery('')}>
                  Clear search
                </button>
              )}
            </p>
          </Reveal>
          <Reveal show={filter === 'all' && activeCount === 0}>
            <p className="rl-foot">None of them has the minimum stake, so the app offers none.</p>
          </Reveal>
          <Reveal show={activeCount > 0}>
            <p className="rl-foot">
              Share of active stake. Among relayers whose fees are within 20% of the cheapest, it’s
              the chance of being picked first. A relayer outside that range isn’t picked first,
              whatever its stake.
            </p>
          </Reveal>
          {live && live.total > live.scanned && (
            <p className="rl-foot">
              Showing the first {live.scanned} of {live.total} registered. The app reads the same{' '}
              {live.scanned}.
            </p>
          )}
        </>
      )}

      <Notes steps={!live} />
    </div>
  );
}

/**
 * The list's own shape while the registry is read: the header and its button, tiles, toolbar, the table header and rows
 * sit where the real ones land, and the static notes are already below, so the page fills in instead of jumping.
 * Placeholders pulse in opacity only.
 */
export function RelayerListLoading() {
  return (
    <div className="rl-list" aria-busy="true" aria-label="Loading relayers">
      <Head mine={null} />
      <SummaryGhost />
      <div className="rl-toolbar" aria-hidden="true">
        <span className="vghost rl-ghost--filter" />
        <span className="rl-toolbar__right">
          <span className="vghost rl-ghost--search" />
          <span className="vghost rl-ghost--sort" />
        </span>
      </div>
      <div className="rl-table" aria-hidden="true">
        <div className="rl-table__head">
          <span>Relayer</span>
          <span>Stake</span>
          <span>Share</span>
          <span>Status</span>
          <span />
        </div>
        <ul className="rl-rows rl-rows--ghost">
          {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="rl-ghostrow">
              <span className="rl-ghostrow__who">
                <span className="vghost vghost--title" />
                <span className="vghost vghost--meta" />
              </span>
              <span className="vghost rl-ghostrow__stake" />
              <span className="vghost rl-ghostrow__bar" />
              <span className="vghost vghost--chip" />
              <span className="rl-ghostrow__end" />
            </li>
          ))}
        </ul>
      </div>
      <Notes steps={false} />
    </div>
  );
}
