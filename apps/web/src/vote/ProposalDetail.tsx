import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { ArrowLeftLinear, HourglassBold } from '../components/icons';

import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { AutoWidth, Reveal, Swap } from '../components/Presence';
import { VOTE_PATH } from '../content/pages';
import {
  amountText,
  dateText,
  decodeCall,
  pctText,
  forVotesOpen,
  shownState,
  supersededBy,
  type AccountGov,
  type LiveGov,
  type ProposalData,
} from '../lib/governance';
import { usePhone } from '../lib/motion';
import { Term } from '../components/InfoTip';
import { CallCard } from './CallCard';
import { TIPS } from './tips';
import { LockHost, type LockRequest } from './LockDialog';
import { Figure, RiskNote } from './parts';
import { useTx } from './useTx';
import { ProposalText } from './ProposalText';
import { ProposalTitle } from './ProposalList';
import { QuorumMeter } from './QuorumMeter';
import { StageTimeline } from './StageTimeline';
import { StatusChip } from './StatusChip';
import { VoteBar } from './VoteBar';
import { VoteDialog } from './VoteDialog';
import { Voters } from './Voters';
import type { GovActions } from './useGovernance';
import { ErrorLine, TxButton, TxSteps } from '../components/chain/parts';
import { ShortWho } from './names';
import { useNow } from '../components/chain/useNow';

function Results({
  live,
  p,
  closed,
  children,
}: {
  live: LiveGov;
  p: ProposalData;
  closed: boolean;
  children?: ReactNode;
}) {
  const { decimals, symbol } = live.token;
  const cast = p.forVotes + p.againstVotes;
  const quorumMet = p.forVotes >= p.quorum;
  const majority = p.forVotes > p.againstVotes;
  // While the vote is open a short count is only pending, so it stays an empty ring until voting closes.
  const check = (ok: boolean) =>
    ok ? (
      <Mark tone="ok" chip={24} />
    ) : closed ? (
      <Mark tone="no" chip={24} />
    ) : (
      <Mark tone="wait" chip={24} icon={HourglassBold} />
    );
  return (
    <section className="vcard vresults" aria-labelledby="vresults-title">
      <h2 id="vresults-title" className="vcard__title">
        Results
      </h2>
      <ul className="vresults__checks">
        <li>
          <Swap k={String(quorumMet)} y={0} scale={0.7}>
            {check(quorumMet)}
          </Swap>
          <span>
            <Term tip={TIPS.quorum}>Quorum</Term>
          </span>
          <span className="vresults__val">
            <Swap k={`${p.forVotes}/${p.quorum}`}>
              {amountText(p.forVotes, decimals)} of {amountText(p.quorum, decimals)}
            </Swap>
          </span>
        </li>
        <li>
          <Swap k={String(majority)} y={0} scale={0.7}>
            {check(majority)}
          </Swap>
          <span>More for than against</span>
          <span className="vresults__val">
            <Swap k={String(majority)}>{majority ? 'Yes' : 'No'}</Swap>
          </span>
        </li>
      </ul>
      <VoteBar forVotes={p.forVotes} againstVotes={p.againstVotes} />
      <dl className="vresults__rows">
        <div>
          <dt>
            <span className="vkey vkey--for" aria-hidden="true" />
            For
          </dt>
          <dd>
            <Figure value={amountText(p.forVotes, decimals)} unit={symbol} />
            <span className="vresults__pct">
              <Figure value={pctText(p.forVotes, cast)} unit="%" />
            </span>
          </dd>
        </div>
        <div>
          <dt>
            <span className="vkey vkey--against" aria-hidden="true" />
            Against
          </dt>
          <dd>
            <Figure value={amountText(p.againstVotes, decimals)} unit={symbol} />
            <span className="vresults__pct">
              <Figure value={pctText(p.againstVotes, cast)} unit="%" />
            </span>
          </dd>
        </div>
      </dl>
      <QuorumMeter votes={p.forVotes} quorum={p.quorum} />
      {children}
    </section>
  );
}

/** Lets the page open the vote dialog without holding its state, so the page does not re-render when it opens. */
type Opener = { open: () => void; listen: (fn: () => void) => () => void };

function createOpener(): Opener {
  let listener: (() => void) | null = null;
  return {
    open: () => listener?.(),
    listen: (fn) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
  };
}

/**
 * Holds the vote dialog's open state away from the page, so opening it re-renders only the dialog and not the whole
 * proposal (its text, calls and voters) in the same tap.
 */
function VoteHost({
  opener,
  ...dialog
}: Omit<ComponentProps<typeof VoteDialog>, 'open' | 'onClose'> & { opener: Opener }) {
  const [open, setOpen] = useState(false);
  // A fresh key per opening starts each vote from a clean dialog.
  const [key, setKey] = useState(0);
  useEffect(
    () =>
      opener.listen(() => {
        setKey((k) => k + 1);
        setOpen(true);
      }),
    [opener],
  );
  // Stable, so the memoised VoteDialog skips renders it does not need.
  const close = useCallback(() => setOpen(false), []);
  return <VoteDialog key={key} open={open} onClose={close} {...dialog} />;
}

/** One proposal: what it changes, how the vote stands, where it is in its stages, and the one action it allows now. */
export function ProposalDetail({
  live,
  proposal: p,
  account,
  connected,
  actions,
  onConnect,
  example = false,
}: {
  live: LiveGov;
  proposal: ProposalData;
  account: AccountGov | null;
  connected: boolean;
  actions: GovActions | null;
  onConnect: () => void;
  /** The illustrative proposal at /vote/example: labelled on screen, and its vote walks through without sending. */
  example?: boolean;
}) {
  const now = useNow(15_000);
  const phone = usePhone();
  const state = shownState(live, p, now);
  const receipt = account?.receipts.get(p.id.toString()) ?? null;
  const calls = p.targets.map((t, i) =>
    decodeCall(t, p.calldatas[i] ?? '0x', { governance: live.config.address, known: live.targets }),
  );
  const hasUpgrade = calls.some((c) => c.kind === 'upgrade');
  const { decimals, symbol } = live.token;
  const amount = (v: bigint) => `${amountText(v, decimals)} ${symbol}`;

  const [voteOpener] = useState(createOpener);
  const [lockReq, setLockReq] = useState<LockRequest | null>(null);
  const [lockOpen, setLockOpen] = useState(false);
  const exec = useTx();

  const openVote = voteOpener.open;
  const openLock = () => {
    setLockReq({ mode: 'lock', n: (lockReq?.n ?? 0) + 1 });
    setLockOpen(true);
  };

  let action: { label: string; run?: () => void; caption?: string; execute?: boolean } | null =
    null;
  const runCaption = p.textOnly
    ? 'Optional. This changes nothing onchain; running it only marks the proposal executed. You pay the gas.'
    : 'Anyone can run a passed proposal once its wait is over. You pay the gas.';
  if (state === 'active' && example) {
    action = { label: 'Try voting', run: openVote };
  } else if (state === 'active') {
    if (!connected) action = { label: 'Connect wallet', run: onConnect };
    else if (account && account.locked === 0n && !receipt)
      action = { label: 'Lock Moor to vote', run: openLock };
    else
      action = {
        label: receipt ? 'Change vote' : 'Vote',
        ...(account && actions ? { run: openVote } : {}),
        ...(forVotesOpen(p, now)
          ? {}
          : { caption: 'Votes for have closed. Votes against are taken until voting ends.' }),
      };
  } else if (state === 'timelocked') {
    action = {
      label: `Runs from ${dateText(p.executableAt)}`,
      caption: p.textOnly
        ? 'This passed. It changes nothing onchain.'
        : 'This passed. Until then, read what it changes and withdraw first if you disagree.',
    };
  } else if (state === 'superseded') {
    action = {
      label: 'Can no longer run',
      caption: `Proposal ${supersededBy(p, live.proposals)} is newer and has already changed the same contract.`,
    };
  } else if (state === 'executable') {
    action = connected
      ? {
          label: p.textOnly ? 'Mark as executed' : 'Execute',
          execute: true,
          caption: runCaption,
          ...(actions ? { run: () => void exec.run((s) => actions.execute(p, s)) } : {}),
        }
      : { label: 'Connect wallet', run: onConnect, caption: runCaption };
  }

  const actionBlock = action && (
    <div className="vaction">
      {action.execute ? (
        <TxButton
          wide={phone}
          phase={exec.phase}
          idle={action.label}
          done="Executed"
          disabled={!action.run}
          onClick={() => action?.run?.()}
        />
      ) : (
        <button
          type="button"
          className={`act act--sm ${action.run ? 'act--accent' : 'act--quiet'} vbtn${phone ? ' vbtn--wide' : ''}`}
          disabled={!action.run}
          onClick={action.run}
        >
          <AutoWidth className="vbtn__label">
            <Swap k={action.label} y={3} enter={0.14} exit={0.1}>
              {action.label}
            </Swap>
          </AutoWidth>
        </button>
      )}
      <ErrorLine text={exec.error} />
      <TxSteps txs={[exec]} />
      <Reveal show={!!action.caption}>
        <p className="vaction__caption">{action.caption}</p>
      </Reveal>
    </div>
  );

  return (
    <article className="vdetail" data-bar={phone && action ? '' : undefined}>
      <Link className="vback" href={VOTE_PATH}>
        <ArrowLeftLinear size={16} aria-hidden="true" />
        All proposals
      </Link>
      {example && (
        <p className="vexbanner" role="note">
          <Mark tone="warn" chip={24} />
          This is an example, not a real proposal. Nothing here is onchain.
        </p>
      )}
      <header className="vdetail__head">
        <span className="vdetail__chips">
          <StatusChip state={state} />
        </span>
        <h1 className="vdetail__title">
          <ProposalTitle p={p} />
        </h1>
        <p className="vdetail__meta">
          {example ? 'Example proposal' : `Proposal ${p.id.toString()}`} · by{' '}
          <ShortWho address={p.proposer} />
          {p.createdAt !== null && ` · proposed ${dateText(p.createdAt)}`}
        </p>
      </header>

      <div className="vdetail__grid">
        <aside className="vdetail__aside">
          <Results live={live} p={p} closed={state !== 'active'}>
            {!phone && actionBlock}
          </Results>
          <section className="vcard" aria-labelledby="vstages-title">
            <h2 id="vstages-title" className="vcard__title">
              Time and stages
            </h2>
            <StageTimeline live={live} proposal={p} state={state} now={now} />
          </section>
          {connected && account && (
            <section className="vcard vyours" aria-labelledby="vyours-title">
              <h2 id="vyours-title" className="vcard__title">
                Your vote
              </h2>
              <Swap k={receipt ? `${receipt.support}:${receipt.votes}` : 'none'} as="div">
                {receipt ? (
                  <p>
                    You voted <strong>{receipt.support ? 'For' : 'Against'}</strong> with{' '}
                    {amount(receipt.votes)}.
                    {state === 'active' && actions && (
                      <>
                        {' '}
                        <button type="button" className="vlinkbtn" onClick={openVote}>
                          Change vote
                        </button>
                      </>
                    )}
                  </p>
                ) : (
                  <p>
                    You haven’t voted yet. You have <strong>{amount(account.locked)}</strong> to
                    vote with.
                  </p>
                )}
              </Swap>
            </section>
          )}
        </aside>

        <div className="vdetail__main">
          <section aria-labelledby="vdesc-title">
            <h2 id="vdesc-title" className="vsection__title">
              Description
            </h2>
            <ProposalText text={p.body} />
          </section>
          <section aria-labelledby="vcalls-title">
            <h2 id="vcalls-title" className="vsection__title">
              What this changes
            </h2>
            {p.textOnly ? (
              <p className="vdesc__empty">No onchain changes. This is a text-only proposal.</p>
            ) : calls.length === 0 ? (
              <p className="vdesc__empty">
                The calls of this proposal could not be read from its event.
              </p>
            ) : (
              <div className="vcalls">
                {calls.map((c, i) => (
                  <CallCard key={i} call={c} index={i} total={calls.length} live={live} />
                ))}
              </div>
            )}
            {hasUpgrade && <RiskNote timelock={live.parameters.timelockDelay} />}
          </section>
          <Voters voters={p.voters} comments={p.comments} token={live.token} />
        </div>
      </div>

      {phone && action && <div className="vbar-sticky">{actionBlock}</div>}

      {actions && account && (
        <VoteHost
          opener={voteOpener}
          proposal={p}
          token={live.token}
          locked={account.locked}
          earlier={receipt}
          actions={actions}
          demo={example}
        />
      )}
      <LockHost
        request={lockReq}
        open={lockOpen}
        onClose={() => setLockOpen(false)}
        token={live.token}
        account={account}
        actions={actions}
      />
    </article>
  );
}

/**
 * A proposal's outline while Governance is read: the head, the Results and stages cards, and the description, each
 * where the real one lands, so opening a proposal link never shows the list first and then jumps.
 */
export function DetailLoading() {
  return (
    <article className="vdetail" aria-busy="true" aria-label="Loading proposal">
      <Link className="vback" href={VOTE_PATH}>
        <ArrowLeftLinear size={16} aria-hidden="true" />
        All proposals
      </Link>
      <div className="vdetail__head" aria-hidden="true">
        <span className="vghost vghost--chip" />
        <span className="vghost vghost--h1" />
        <span className="vghost vghost--meta" />
      </div>
      <div className="vdetail__grid" aria-hidden="true">
        <div className="vdetail__aside">
          {[3, 3].map((rows, card) => (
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
        <div className="vdetail__main">
          <div className="vghostcopy">
            <span className="vghost vghost--section" />
            {[96, 88, 92, 54].map((w) => (
              <span key={w} className="vghost vghost--line" style={{ width: `${w}%` }} />
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}
