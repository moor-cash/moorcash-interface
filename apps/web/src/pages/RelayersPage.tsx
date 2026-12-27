import { useContext, useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { RefreshLinear } from '../components/icons';

import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { PresenceBoundary, SlideThumb } from '../components/Presence';
import { RELAYERS_PATH, type RelayersView } from '../content/pages';
import { chainOf } from '../lib/market';
import { DURATION, EASE_OUT } from '../lib/motion';
import {
  fractionOf,
  hostOf,
  isHttps,
  RELAYER_REGISTRY,
  relayerStatus,
  type LiveRegistry,
  type RelayerAccount,
  type RelayerRow,
} from '../lib/relayers';
import { isBypassing } from '../lib/bypass';
import { FIRST_RELAYER } from '../lib/registry';
import { useSession } from '../lib/session';
import { OpenConnect } from '../swap/connect';
import { JoinFlow } from '../relayers/JoinFlow';
import { FirstRelayerDetail } from '../relayers/FirstRelayer';
import { NotLiveRelayer } from '../relayers/PreLaunch';
import {
  demoActions,
  EXAMPLE_REGISTRY,
  exampleRelayer,
  type ExampleUnstake,
} from '../relayers/example';
import { nowSeconds } from '../components/chain/useNow';
import { NotRegistered, RelayerDetail } from '../relayers/RelayerDetail';
import { RelayerList, RelayerListLoading } from '../relayers/RelayerList';
import { probeFees, useRelayers } from '../relayers/useRelayers';
import '../vote/vote.css';
import '../relayers/relayers.css';

const viewMotion = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } },
};

function Missing() {
  return (
    <section className="vcard vmissing" aria-labelledby="rl-missing-title">
      <h1 id="rl-missing-title" className="vhead__title">
        No relayer here
      </h1>
      <p>The link may be old, or the address has a typo.</p>
      <Link className="act act--sm act--quiet vbtn" href={RELAYERS_PATH}>
        All relayers
      </Link>
    </section>
  );
}

function ReadError({ customRpc, onRetry }: { customRpc: boolean; onRetry: () => void }) {
  return (
    <section className="vcard verror" role="alert">
      <Mark tone="no" chip={32} />
      <p>
        Couldn’t read the relayer registry from{' '}
        {chainOf(RELAYER_REGISTRY?.chain ?? 'robinhood').name}.
        {customRpc && ' You’re using a custom RPC from Settings.'}
      </p>
      <button type="button" className="act act--sm act--quiet vbtn" onClick={onRetry}>
        <RefreshLinear size={16} aria-hidden="true" />
        Try again
      </button>
    </section>
  );
}

const UNSTAKE_STATES: { id: ExampleUnstake; label: string }[] = [
  { id: 'waiting', label: 'Unstake waiting' },
  { id: 'ready', label: 'Ready to withdraw' },
];

/** /relayers/example: the real detail page around a made-up relayer, with a switch between its two unstake states. */
function ExampleRelayer() {
  const [unstake, setUnstake] = useState<ExampleUnstake>('waiting');
  const [now] = useState(nowSeconds);
  const { row, account } = exampleRelayer(unstake, now);
  const controls = (
    <div className="vfilter rl-banner__toggle" role="tablist" aria-label="Show the unstake as">
      {UNSTAKE_STATES.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={unstake === s.id}
          className="vfilter__opt"
          onClick={() => setUnstake(s.id)}
        >
          {unstake === s.id && (
            <SlideThumb className="vfilter__thumb" group="relayer-example-state" />
          )}
          <span className="vfilter__label">{s.label}</span>
        </button>
      ))}
    </div>
  );
  return (
    <RelayerDetail
      live={EXAMPLE_REGISTRY}
      row={row}
      account={account}
      actions={demoActions}
      probe={probeFees}
      example={{ controls }}
    />
  );
}

/** The connected wallet's own listing as a row, for a relayer past the 500 entries the list reads. */
function rowOf(live: LiveRegistry, a: RelayerAccount): RelayerRow {
  const status = relayerStatus(a, live.rules.minStake);
  return {
    address: a.address,
    url: a.url,
    host: hostOf(a.url),
    https: isHttps(a.url),
    staked: a.staked,
    pending: a.pending,
    unlockAt: a.unlockAt,
    index: live.total - 1,
    status,
    share: status === 'active' ? fractionOf(a.staked, live.totalActiveStake + a.staked) : null,
    bypassing: isBypassing(a.address),
  };
}

/** /relayers, /relayers/{address} and /relayers/join: everything read from the registry, honest before it exists. */
export default function RelayersPage({
  view,
  onTitle,
}: {
  view: RelayersView;
  /** Hands the shell a title only the chain knows: "Relayer relay.example.org". */
  onTitle: (title: string | null) => void;
}) {
  const { connected } = useSession();
  const openConnect = useContext(OpenConnect) ?? (() => {});
  const { state, account, actions, reload } = useRelayers();

  const row =
    view.view === 'relayer' && state.kind === 'live'
      ? (state.relayers.find((r) => r.address === view.address) ??
        (account?.registered && account.address === view.address ? rowOf(state, account) : null))
      : null;
  const first =
    view.view === 'relayer' && view.address.toLowerCase() === FIRST_RELAYER?.address.toLowerCase()
      ? FIRST_RELAYER
      : null;
  const host = first ? hostOf(first.url) : row?.host;
  const fullTitle = host ? `Relayer ${host}` : null;
  useEffect(() => {
    onTitle(fullTitle);
  }, [fullTitle, onTitle]);

  let key: string;
  let content: ReactNode;
  if (view.view === 'missing') {
    key = 'missing';
    content = <Missing />;
  } else if (view.view === 'example') {
    key = 'example';
    content = <ExampleRelayer />;
  } else if (state.kind === 'off') {
    if (view.view === 'relayer') {
      key = `off:${view.address}`;
      content = first ? (
        <FirstRelayerDetail relayer={first} probe={probeFees} />
      ) : (
        <NotLiveRelayer address={view.address} />
      );
    } else if (view.view === 'join') {
      key = 'join';
      content = (
        <JoinFlow
          live={null}
          account={null}
          connected={connected}
          actions={null}
          onConnect={openConnect}
          probe={probeFees}
        />
      );
    } else {
      key = 'list';
      content = <RelayerList live={null} account={null} first={FIRST_RELAYER} />;
    }
  } else if (state.kind === 'error') {
    key = 'error';
    content = <ReadError customRpc={state.customRpc} onRetry={reload} />;
  } else if (state.kind === 'loading') {
    // The list's skeleton shares the list's key, so the title holds still and the figures fill in under it.
    key = view.view === 'list' ? 'list' : 'loading';
    content = <RelayerListLoading />;
  } else if (view.view === 'relayer') {
    key = `relayer:${view.address}`;
    content = row ? (
      <RelayerDetail live={state} row={row} account={account} actions={actions} probe={probeFees} />
    ) : (
      <NotRegistered />
    );
  } else if (view.view === 'join') {
    key = 'join';
    content = (
      <JoinFlow
        live={state}
        account={account}
        connected={connected}
        actions={actions}
        onConnect={openConnect}
        probe={probeFees}
      />
    );
  } else {
    key = 'list';
    content = <RelayerList live={state} account={account} />;
  }

  return (
    <div className="vote rl-page">
      <AnimatePresence mode="wait" initial={false}>
        <m.div key={key} {...viewMotion}>
          <PresenceBoundary>{content}</PresenceBoundary>
        </m.div>
      </AnimatePresence>
    </div>
  );
}
