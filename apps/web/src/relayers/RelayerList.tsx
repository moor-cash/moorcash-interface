import { useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AddLinear, LayersMinimalisticLinear, MagnifierLinear } from '../components/icons';

import { Link } from '../components/Link';
import { Pager } from '../components/Pager';
import { Reveal, SlideThumb } from '../components/Presence';
import { RollingNumber } from '../components/RollingNumber';
import { RELAYERS_PATH } from '../content/pages';
import { amountText } from '../lib/format';
import { rowVariants, SPRING, useReducedMotion } from '../lib/motion';
import { pageOf, type PageAt } from '../lib/pages';
import {
  SORTS,
  filterRows,
  hostOf,
  randomPlaces,
  relayerStatus,
  runByMoor,
  sortRows,
  type LiveRegistry,
  type RelayerAccount,
  type RelayerFilter,
  type RelayerSort,
} from '../lib/relayers';
import { feesBySymbol, type FirstRelayer } from '../lib/registry';
import { EXAMPLE_CHANCE, EXAMPLE_FEES, EXAMPLE_REGISTRY, exampleRelayer } from './example';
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
import { useChances, useOfferedFees, useUnstakeState } from './hooks';

const PAGE_ROWS = 10;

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
        <RelayerChip status={relayerStatus(mine)} />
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
      <div className="rl-box">
        <RelayerRow
          row={row}
          token={EXAMPLE_REGISTRY.rules.token}
          fee={feesBySymbol(EXAMPLE_FEES).robinhood?.ETH}
          feeToken="ETH"
          chance={EXAMPLE_CHANCE}
          relays={null}
          example
        />
      </div>
    </div>
  );
}

/** Before the registry: Moor's own relayer alone, with what it answers right now. */
function FirstRelayerList({ first }: { first: FirstRelayer }) {
  return (
    <div className="rl-list">
      <Head mine={null} />
      <div className="rl-box">
        <FirstRelayerTable relayer={first} />
      </div>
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
  const [sort, setSort] = useState<RelayerSort>('random');
  const [placeOf] = useState(randomPlaces);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState<PageAt>({ key: '', page: 1 });
  const listTop = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const chain = live?.config.chain ?? 'robinhood';
  const { native, feeOf } = useOfferedFees(chain);
  const chanceOf = useChances(chain);
  const relayers = live?.relayers ?? [];
  const relays = live?.relays ?? null;
  const activeCount = relayers.filter((r) => r.status === 'active').length;
  const matching = filterRows(relayers, filter, query);
  const found = sortRows(matching, sort, (a) => feeOf(a) ?? null, placeOf);
  const pageKey = `${filter}|${sort}|${query.trim().toLowerCase()}`;
  const { page, pages, rows: shown, note } = pageOf(found, PAGE_ROWS, at, pageKey);
  const openPage = (next: number) => {
    setAt({ key: pageKey, page: next });
    listTop.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };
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
          <div className="rl-box" ref={listTop}>
            <div className="rl-table" data-relays={relays ? '' : undefined}>
              <div className="rl-table__head" aria-hidden="true">
                <span>Relayer</span>
                <span>Fee</span>
                <span>Stake</span>
                <span>Chance</span>
                <span>Status</span>
                <span>Verified</span>
                {relays && <span>Last relay</span>}
                <span />
              </div>
              <ul className="rl-rows" data-paged={pages > 1 || undefined}>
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
                          chain={live.config.chain}
                          token={live.rules.token}
                          fee={feeOf(r.address)}
                          feeToken={native}
                          chance={chanceOf(r.address)}
                          relays={relays}
                          moor={runByMoor(live.config, r.address)}
                        />
                      )}
                    </m.li>
                  ))}
                </AnimatePresence>
              </ul>
            </div>
            {pages > 1 && (
              <div className="rl-box__foot">
                <Pager
                  page={page}
                  pages={pages}
                  label="Relayer pages"
                  note={note}
                  onPage={openPage}
                />
              </div>
            )}
          </div>

          <Reveal show={found.length === 0}>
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
              Chance of being picked first. It’s the same for every relayer at the going price, and
              more stake doesn’t raise it. One that asks for more is only tried when the others
              fail.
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
      <div className="rl-box" aria-hidden="true">
        <div className="rl-table">
          <div className="rl-table__head">
            <span>Relayer</span>
            <span>Fee</span>
            <span>Stake</span>
            <span>Chance</span>
            <span>Status</span>
            <span>Verified</span>
            <span />
          </div>
          <ul className="rl-rows rl-rows--ghost">
            {[0, 1, 2, 3, 4].map((i) => (
              <li key={i}>
                <div className="rl-ghostrow">
                  <span className="rl-row__who">
                    <span className="vghost rl-ghostrow__mark" />
                    <span className="vghost vghost--title" />
                    <span className="vghost vghost--meta" />
                  </span>
                  <span className="rl-row__fee">
                    <span className="vghost rl-ghost--fee" />
                  </span>
                  <span className="rl-row__stake">
                    <span className="vghost rl-ghost--stake" />
                  </span>
                  <span className="rl-row__share">
                    <span className="vghost rl-ghost--fee" />
                  </span>
                  <span className="rl-row__status">
                    <span className="vghost vghost--chip" />
                  </span>
                  <span className="rl-row__verified">
                    <span className="vghost rl-ghost--tick" />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <Notes steps={false} />
    </div>
  );
}
