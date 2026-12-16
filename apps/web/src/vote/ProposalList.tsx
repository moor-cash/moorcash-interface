import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Plus } from '@phosphor-icons/react';

import { Link } from '../components/Link';
import { Reveal } from '../components/Presence';
import { shortHex } from '../lib/address';
import {
  bpsText,
  dateText,
  isOpen,
  stateAt,
  type AccountGov,
  type LiveGov,
  type Parameters,
  type ProposalData,
} from '../lib/governance';
import { rowVariants, SPRING, useReducedMotion } from '../lib/motion';
import { navigate } from '../lib/router';
import { VOTE_PATH } from '../content/pages';
import { StatusChip } from './StatusChip';
import { VoteBar } from './VoteBar';
import { proposalThreshold } from './useGovernance';
import { Countdown } from '../components/chain/Countdown';
import { useNow } from '../components/chain/useNow';
import { NoteChip } from '../components/chain/parts';
import { EXAMPLE_TITLE } from './example';

type Filter = 'all' | 'active' | 'closed';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'closed', label: 'Closed' },
];

function When({ p, live, now }: { p: ProposalData; live: LiveGov; now: number }) {
  const state = stateAt(p, now, live.executionWindow);
  if (state === 'active') return <Countdown to={p.voteEnd} style="short" />;
  if (state === 'timelocked') return <span>Runs from {dateText(p.executableAt)}</span>;
  if (state === 'executable')
    return <span>Open until {dateText(p.executableAt + live.executionWindow)}</span>;
  const ended = state === 'expired' ? p.executableAt + live.executionWindow : p.voteEnd;
  return <span>Ended {dateText(ended)}</span>;
}

export function ProposalTitle({ p }: { p: ProposalData }) {
  return <>{p.title || `Proposal ${p.id}`}</>;
}

/** The way into /vote/example. It sits apart from the real proposals and never counts as one of them. */
function ExampleRow() {
  return (
    <Link className="vrow vrow--example" href={`${VOTE_PATH}/example`}>
      <span className="vrow__top">
        <NoteChip>Example</NoteChip>
        <span className="vrow__when">Not a real proposal</span>
      </span>
      <span className="vrow__title">{EXAMPLE_TITLE}</span>
      <span className="vrow__meta">
        See how a vote reads and works, step by step. Nothing is sent.
      </span>
    </Link>
  );
}

/**
 * The list header, the example, the All / Active / Closed filter and the proposals, newest first. `live` is null
 * before voting opens: the list is empty then, and the rules come from `parameters`.
 */
export function ProposalList({
  live,
  account,
  parameters,
}: {
  live: LiveGov | null;
  account: AccountGov | null;
  parameters: Parameters;
}) {
  const now = useNow();
  const [filter, setFilter] = useState<Filter>('all');
  const reduce = useReducedMotion();
  const canPropose = !live || !account || account.locked >= proposalThreshold(live);
  const proposals = live?.proposals ?? [];
  const shown = proposals.filter((p) => {
    if (filter === 'all' || !live) return true;
    const open = isOpen(stateAt(p, now, live.executionWindow));
    return filter === 'active' ? open : !open;
  });
  const pct = bpsText(parameters.proposalThresholdBps);

  return (
    <div className="vlist">
      <header className="vhead">
        <div>
          <h1 className="vhead__title">Vote</h1>
          <p className="vhead__sub">
            Proposals to upgrade Moor&apos;s contracts or change the voting rules.
          </p>
        </div>
        <span
          className="vtip"
          data-tip={canPropose ? undefined : `Needs ${pct}% of the supply locked`}
        >
          <button
            type="button"
            className="act act--sm act--accent vbtn"
            disabled={!canPropose}
            aria-describedby={canPropose ? undefined : 'vhead-need'}
            onClick={() => navigate(`${VOTE_PATH}/new`)}
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            New proposal
          </button>
          {!canPropose && (
            <span id="vhead-need" className="sr-only">
              Needs {pct}% of the supply locked
            </span>
          )}
        </span>
      </header>

      <ExampleRow />

      <div className="vfilter" role="tablist" aria-label="Filter proposals">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            className="vfilter__opt"
            onClick={() => setFilter(f.id)}
          >
            {filter === f.id && (
              <m.span
                className="vfilter__thumb"
                layoutId="vote-filter"
                transition={SPRING.snappy}
                aria-hidden="true"
              />
            )}
            <span className="vfilter__label">{f.label}</span>
          </button>
        ))}
      </div>
      {live === null || proposals.length === 0 ? (
        <div className="vcard vempty">
          <p className="vempty__title">No proposals yet.</p>
          <p>
            {live
              ? `A proposal appears here the moment someone with ${pct}% of the supply locked makes one.`
              : `Proposals appear here once voting opens. Anyone with ${pct}% of the supply locked can make one.`}
          </p>
          <Link className="act act--sm act--quiet vbtn" href={`${VOTE_PATH}/new`}>
            {live ? 'Make a proposal' : 'Draft a proposal'}
          </Link>
        </div>
      ) : (
        <>
          <ul className="vrows">
            <AnimatePresence initial={false} mode="popLayout">
              {shown.map((p, i) => (
                <m.li
                  key={p.id.toString()}
                  // Motion's reducedMotion setting doesn't cover layout moves; a reordered row just fades.
                  layout={!reduce}
                  custom={i}
                  variants={rowVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <Link className="vrow" href={`${VOTE_PATH}/${p.id}`}>
                    <span className="vrow__top">
                      <StatusChip state={stateAt(p, now, live.executionWindow)} />
                      <span className="vrow__when">
                        <When p={p} live={live} now={now} />
                      </span>
                    </span>
                    <span className="vrow__title">
                      <ProposalTitle p={p} />
                    </span>
                    <span className="vrow__meta">
                      #{p.id.toString()} · by {shortHex(p.proposer)}
                    </span>
                    <VoteBar forVotes={p.forVotes} againstVotes={p.againstVotes} size="mini" />
                  </Link>
                </m.li>
              ))}
            </AnimatePresence>
          </ul>
          <Reveal show={shown.length === 0}>
            <p className="vempty__line">No {filter} proposals.</p>
          </Reveal>
        </>
      )}
    </div>
  );
}

/** Three placeholder rows while Governance is read; they pulse in opacity only. */
export function ProposalListLoading() {
  return (
    <div className="vlist" aria-busy="true" aria-label="Loading proposals">
      <header className="vhead">
        <div>
          <h1 className="vhead__title">Vote</h1>
          <p className="vhead__sub">
            Proposals to upgrade Moor&apos;s contracts or change the voting rules.
          </p>
        </div>
      </header>
      <ul className="vrows">
        {[0, 1, 2].map((i) => (
          <li key={i} className="vrow vrow--ghost">
            <span className="vghost vghost--chip" />
            <span className="vghost vghost--title" />
            <span className="vghost vghost--meta" />
          </li>
        ))}
      </ul>
    </div>
  );
}
