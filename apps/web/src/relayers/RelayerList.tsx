import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ArrowRight, MagnifyingGlass, Plus, User } from '@phosphor-icons/react';

import { Link } from '../components/Link';
import { Reveal, Swap } from '../components/Presence';
import { RELAYERS_PATH } from '../content/pages';
import { amountText } from '../lib/format';
import { rowVariants, SPRING, useReducedMotion } from '../lib/motion';
import {
  SORTS,
  filterRows,
  hostOf,
  relayerStatus,
  sortRows,
  unstakeState,
  type LiveRegistry,
  type RelayerAccount,
  type RelayerFilter,
  type RelayerSort,
} from '../lib/relayers';
import { EXAMPLE_REGISTRY, exampleRelayer } from './example';
import { Notes } from './parts';
import { StatusLine } from './PreLaunch';
import { RelayerRow } from './RelayerRow';
import { RelayerChip } from './StatusChip';
import { SummaryGhost, SummaryStrip } from './SummaryStrip';
import { Countdown } from '../components/chain/Countdown';
import { nowSeconds, useNow } from '../components/chain/useNow';

const SUB = 'Independent operators that send private transactions for you. Moor runs none of them.';

function Head({ mine }: { mine: RelayerAccount | null }) {
  return (
    <header className="vhead">
      <div>
        <h1 className="vhead__title">Relayers</h1>
        <p className="vhead__sub">{SUB}</p>
      </div>
      {mine?.registered ? (
        <Link className="act act--sm act--quiet vbtn" href={`${RELAYERS_PATH}/${mine.address}`}>
          <User size={16} aria-hidden="true" />
          Your relayer
        </Link>
      ) : (
        <Link className="act act--sm act--accent vbtn" href={`${RELAYERS_PATH}/join`}>
          <Plus size={16} weight="bold" aria-hidden="true" />
          Run a relayer
        </Link>
      )}
    </header>
  );
}

/** One line about the connected wallet's own listing, above the list. */
function MineStrip({ live, mine }: { live: LiveRegistry; mine: RelayerAccount }) {
  const now = useNow(mine.pending > 0n ? 1000 : 60_000);
  const { symbol, decimals } = live.rules.token;
  const unstake = unstakeState(mine, now);
  return (
    <div className="vcard rl-mine-strip">
      <p className="rl-mine-strip__line">
        <strong>{hostOf(mine.url) ?? 'Your relayer'}</strong>
        <RelayerChip status={relayerStatus(mine, live.rules.minStake)} />
        <span>
          {amountText(mine.staked, decimals)} {symbol} staked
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
        <ArrowRight size={14} aria-hidden="true" />
      </Link>
    </div>
  );
}

/** The illustrative relayer, set apart above the real list and counted nowhere. */
function ExampleRow() {
  const [{ row }] = useState(() => exampleRelayer('waiting', nowSeconds()));
  return (
    <div className="rl-example">
      <p className="rl-example__cap">
        Not a real relayer. It shows what a relayer page looks like and isn&apos;t counted anywhere.
      </p>
      <RelayerRow row={row} token={EXAMPLE_REGISTRY.rules.token} relays={null} example />
    </div>
  );
}

/** The registry's relayers: summary, Active / All filter, sort and search, and one row each. */
export function RelayerList({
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
              {filter === f && (
                <m.span
                  className="vfilter__thumb"
                  layoutId="relayers-filter"
                  transition={SPRING.snappy}
                  aria-hidden="true"
                />
              )}
              <span className="vfilter__label">
                {f === 'active' ? 'Active' : 'All'}
                {live && (
                  <>
                    {' '}
                    <span className="rl-count">
                      <Swap k={String(counts[f])} y={3}>
                        {counts[f]}
                      </Swap>
                    </span>
                  </>
                )}
              </span>
            </button>
          ))}
        </div>
        <div className="rl-toolbar__right">
          <label className="rl-search">
            <MagnifyingGlass size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search relayers"
              placeholder="Search host or address"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select
            className="field field--select rl-sort"
            aria-label="Sort relayers"
            value={sort}
            onChange={(e) => setSort(e.target.value as RelayerSort)}
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {empty && <ExampleRow />}

      {empty ? (
        <div className="vcard vempty rl-empty">
          <p className="vempty__title">No relayers registered yet</p>
          <p>
            {live
              ? 'The registry is live, but nobody has registered. Until someone does, the app sends private transactions from your own wallet.'
              : 'Nobody can register until the registry is deployed. Until a relayer registers, the app sends private transactions from your own wallet.'}
          </p>
          <Link className="act act--sm act--quiet vbtn" href={`${RELAYERS_PATH}/join`}>
            See how to run one
          </Link>
        </div>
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
              <AnimatePresence initial={false} mode="popLayout">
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
                    {live && <RelayerRow row={r} token={live.rules.token} relays={relays} />}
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
              Share of active stake. Among relayers whose fees are within 20% of the cheapest,
              it&apos;s the chance of being picked first. A relayer outside that range isn&apos;t
              picked first, whatever its stake.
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

/** Placeholder summary and rows while the registry is read; they pulse in opacity only. */
export function RelayerListLoading() {
  return (
    <div className="rl-list" aria-busy="true" aria-label="Loading relayers">
      <header className="vhead">
        <div>
          <h1 className="vhead__title">Relayers</h1>
          <p className="vhead__sub">{SUB}</p>
        </div>
      </header>
      <SummaryGhost />
      <ul className="vrows">
        {[0, 1, 2, 3, 4].map((i) => (
          <li key={i} className="vrow vrow--ghost">
            <span className="vghost vghost--title" />
            <span className="vghost vghost--meta" />
          </li>
        ))}
      </ul>
    </div>
  );
}
