import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { RefreshLinear } from '../components/icons';

import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { PresenceBoundary } from '../components/Presence';
import { VOTE_PATH, type VoteView } from '../content/pages';
import { DURATION, EASE_OUT } from '../lib/motion';
import { useSession } from '../lib/session';
import { OpenConnect } from '../swap/connect';
import { LockPanel } from '../vote/LockPanel';
import { DEMO_ACTIONS, EXAMPLE_NAMES, exampleGov } from '../vote/example';
import { AddressNames } from '../vote/addressNames';
import { RiskNote, RulesCard } from '../vote/parts';
import { draftGov, pendingOf } from '../vote/pending';
import { DetailLoading, ProposalDetail } from '../vote/ProposalDetail';
import {
  ListHead,
  ProposalList,
  ProposalListLoading,
  ProposeButton,
  SideLoading,
} from '../vote/ProposalList';
import { ProposeFlow } from '../vote/ProposeFlow';
import { useGovernance } from '../vote/useGovernance';
import '../vote/vote.css';

// The view only fades as a whole; its header, content and side cards rise in their own short cascade
// (premium/vote.css), so a second rise here would double the travel.
const viewMotion = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
};

function Missing() {
  return (
    <section className="vcard vmissing" aria-labelledby="vmissing-title">
      <h1 id="vmissing-title" className="vhead__title">
        No proposal here
      </h1>
      <p>The link may be old, or the proposal number has a typo.</p>
      <Link className="act act--sm act--quiet vbtn" href={VOTE_PATH}>
        All proposals
      </Link>
    </section>
  );
}

/** /vote/example: the real detail page fed the illustrative fixture, with its vote walking through and sending nothing. */
function ExampleProposal() {
  const [example] = useState(() => exampleGov(Math.floor(Date.now() / 1000)));
  return (
    <AddressNames.Provider value={EXAMPLE_NAMES}>
      <ProposalDetail
        live={example.live}
        proposal={example.proposal}
        account={example.account}
        connected
        actions={DEMO_ACTIONS}
        onConnect={() => {}}
        example
      />
    </AddressNames.Provider>
  );
}

function ReadError({ customRpc, onRetry }: { customRpc: boolean; onRetry: () => void }) {
  return (
    <section className="vcard verror" role="alert">
      <Mark tone="no" chip={32} />
      <p>
        Couldn’t read Governance from Robinhood Chain.
        {customRpc && ' You’re using a custom RPC from Settings.'}
      </p>
      <button type="button" className="act act--sm act--quiet vbtn" onClick={onRetry}>
        <RefreshLinear size={16} aria-hidden="true" />
        Try again
      </button>
    </section>
  );
}

/**
 * /vote, /vote/{id}, /vote/new and /vote/example. Every state is read from Governance onchain. Before voting opens the
 * same pages show, empty, with a line that says why nothing can be sent yet.
 */
export default function VotePage({
  view,
  onTitle,
}: {
  view: VoteView;
  /** Hands the shell a title only the chain knows: "Proposal 3: Raise the quorum". */
  onTitle: (title: string | null) => void;
}) {
  const { connected } = useSession();
  const openConnect = useContext(OpenConnect) ?? (() => {});
  const { status, account, actions, reload, codeCheck } = useGovernance();
  const named =
    view.view === 'proposal' && status.kind === 'live'
      ? status.proposals.find((p) => p.id === view.id)?.title
      : undefined;
  const fullTitle = view.view === 'proposal' && named ? `Proposal ${view.id}: ${named}` : null;
  useEffect(() => {
    onTitle(fullTitle);
  }, [fullTitle, onTitle]);
  const timelock =
    status.kind === 'live' || status.kind === 'noToken' ? status.parameters.timelockDelay : null;
  const pending = useMemo(
    () => (status.kind === 'off' || status.kind === 'noToken' ? pendingOf(status) : null),
    [status],
  );
  const draft = useMemo(() => pending && draftGov(pending), [pending]);

  let key: string;
  let content: ReactNode;
  if (view.view === 'missing') {
    key = 'missing';
    content = <Missing />;
  } else if (view.view === 'example') {
    key = 'example';
    content = <ExampleProposal />;
  } else if (status.kind === 'off' || status.kind === 'noToken') {
    const pend = pending ?? pendingOf(status);
    key = `pending:${view.view}`;
    content =
      view.view === 'new' ? (
        <ProposeFlow
          live={draft ?? draftGov(pend)}
          account={null}
          connected={connected}
          actions={null}
          codeCheck={codeCheck}
          onConnect={openConnect}
          draft
        />
      ) : view.view === 'proposal' ? (
        <Missing />
      ) : (
        <>
          <ListHead>
            <ProposeButton live={null} account={null} parameters={pend.parameters} />
          </ListHead>
          <div className="vpage">
            <div className="vpage__main">
              <ProposalList live={null} />
            </div>
            <div className="vpage__side">
              <LockPanel
                live={null}
                account={null}
                connected={connected}
                actions={null}
                onConnect={openConnect}
              />
              <RulesCard
                parameters={pend.parameters}
                executionWindow={pend.executionWindow}
                fromChain={pend.fromChain}
              />
              <RiskNote timelock={timelock} />
            </div>
          </div>
        </>
      );
  } else if (status.kind === 'error') {
    key = 'error';
    content = <ReadError customRpc={status.customRpc} onRetry={reload} />;
  } else if (status.kind === 'loading') {
    key = 'loading';
    content =
      view.view === 'proposal' ? (
        <DetailLoading />
      ) : (
        <>
          <ListHead />
          <div className="vpage">
            <div className="vpage__main">
              <ProposalListLoading />
            </div>
            <SideLoading />
          </div>
        </>
      );
  } else if (view.view === 'proposal') {
    const proposal = status.proposals.find((p) => p.id === view.id);
    key = `proposal:${view.id}`;
    content = proposal ? (
      <ProposalDetail
        live={status}
        proposal={proposal}
        account={account}
        connected={connected}
        actions={actions}
        onConnect={openConnect}
      />
    ) : (
      <Missing />
    );
  } else if (view.view === 'new') {
    key = 'new';
    content = (
      <ProposeFlow
        live={status}
        account={account}
        connected={connected}
        actions={actions}
        codeCheck={codeCheck}
        onConnect={openConnect}
      />
    );
  } else {
    key = 'list';
    content = (
      <>
        <ListHead>
          <ProposeButton live={status} account={account} parameters={status.parameters} />
        </ListHead>
        <div className="vpage">
          <div className="vpage__main">
            <ProposalList live={status} />
          </div>
          <div className="vpage__side">
            <LockPanel
              live={status}
              account={account}
              connected={connected}
              actions={actions}
              onConnect={openConnect}
            />
            <RulesCard
              parameters={status.parameters}
              executionWindow={status.executionWindow}
              fromChain
            />
            <RiskNote timelock={timelock} />
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="vote" data-narrow={view.view === 'new' || undefined}>
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={key} {...viewMotion}>
          <PresenceBoundary>{content}</PresenceBoundary>
        </m.div>
      </AnimatePresence>
    </div>
  );
}
