import { useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AddLinear } from '../components/icons';

import { Link } from '../components/Link';
import { Reveal, SlideThumb } from '../components/Presence';
import { shortHex } from '../lib/address';
import {
  bpsText,
  dateText,
  isOpen,
  shownState,
  type AccountGov,
  type LiveGov,
  type Parameters,
  type ProposalData,
} from '../lib/governance';
import { rowVariants, useReducedMotion } from '../lib/motion';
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
  const state = shownState(live, p, now);
  if (state === 'active') return <Countdown to={p.voteEnd} style="short" />;
  if (state === 'timelocked') return <span>Runs from {dateText(p.executableAt)}</span>;
  if (state === 'executable')
    return <span>Open until {dateText(p.executableAt + live.executionWindow)}</span>;
  if (state === 'superseded') return <span>Can no longer run</span>;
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
        <NoteChip tone="example">Example</NoteChip>
        <span className="vrow__when">Not a real proposal</span>
      </span>
      <span className="vrow__title">{EXAMPLE_TITLE}</span>
      <span className="vrow__meta">
        See how a vote reads and works, step by step. Nothing is sent.
      </span>
    </Link>
  );
}

const SUB = 'Proposals to upgrade Moor’s contracts or change the voting rules.';

/** The page header. It spans the whole page, above the list and the side panel, with its action on the title's line. */
export function ListHead({ children }: { children?: ReactNode }) {
  return (
    <header className="vhead">
      <div>
        <h1 className="vhead__title">Governance</h1>
        <p className="vhead__sub">{SUB}</p>
      </div>
      {children}
    </header>
  );
}

/** "New proposal", greyed with the reason when the connected wallet hasn't locked enough to propose. */
export function ProposeButton({
  live,
  account,
  parameters,
}: {
  live: LiveGov | null;
  account: AccountGov | null;
  parameters: Parameters;
}) {
  const canPropose = !live || !account || account.locked >= proposalThreshold(live);
  const pct = bpsText(parameters.proposalThresholdBps);
  return (
    <span className="vtip" data-tip={canPropose ? undefined : `Needs ${pct}% of the supply locked`}>
      <button
        type="button"
        className="act act--sm act--accent vbtn"
        disabled={!canPropose}
        aria-describedby={canPropose ? undefined : 'vhead-need'}
        onClick={() => navigate(`${VOTE_PATH}/new`)}
      >
        <AddLinear size={16} aria-hidden="true" />
        New proposal
      </button>
      {!canPropose && (
        <span id="vhead-need" className="sr-only">
          Needs {pct}% of the supply locked to propose.
        </span>
      )}
    </span>
  );
}

/**
 * The All / Active / Closed filter, the proposals newest first, and the example under them. `live` is null before
 * voting opens: the list is empty then and the example stands in for it.
 */
export function ProposalList({ live }: { live: LiveGov | null }) {
  const now = useNow();
  const [filter, setFilter] = useState<Filter>('all');
  const reduce = useReducedMotion();
  const proposals = live?.proposals ?? [];
  const shown = proposals.filter((p) => {
    if (filter === 'all' || !live) return true;
    const open = isOpen(shownState(live, p, now));
    return filter === 'active' ? open : !open;
  });

  return (
    <div className="vlist">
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
            {filter === f.id && <SlideThumb className="vfilter__thumb" group="vote-filter" />}
            <span className="vfilter__label">{f.label}</span>
          </button>
        ))}
      </div>
      {live === null || proposals.length === 0 ? null : (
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
                      <StatusChip state={shownState(live, p, now)} />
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

      <ExampleRow />
    </div>
  );
}

/**
 * Placeholders shaped like the filter and three proposal rows while Governance is read, so the list lands where its
 * outline already sat. They pulse in opacity only.
 */
export function ProposalListLoading() {
  return (
    <div className="vlist" aria-busy="true" aria-label="Loading proposals">
      <span className="vghost vghost--filter" aria-hidden="true" />
      <ul className="vrows">
        {[0, 1, 2].map((i) => (
          <li key={i} className="vrow vrow--ghost">
            <span className="vrow__top">
              <span className="vghost vghost--chip" />
              <span className="vghost vghost--when" />
            </span>
            <span className="vghost vghost--title" />
            <span className="vghost vghost--meta" />
            <span className="vghost vghost--bar" />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The side panel's outline while Governance is read: voting power, then the rules. */
export function SideLoading() {
  return (
    <div className="vpage__side" aria-hidden="true">
      {[3, 5].map((rows, card) => (
        <div key={card} className="vcard vghostcard">
          <span className="vghost vghost--head" />
          <span className="vghostcard__rows">
            {Array.from({ length: rows }, (_, i) => (
              <span key={i} className="vghostcard__row">
                <span className="vghost vghost--key" />
                <span className="vghost vghost--val" />
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}
