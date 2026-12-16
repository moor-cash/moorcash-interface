import { useCallback, useState } from 'react';

import { useTx } from '../components/chain/useTx';
import { Pop, Reveal } from '../components/Presence';
import { amountText } from '../lib/format';
import {
  relayerStatus,
  unstakeState,
  type LiveRegistry,
  type RelayerAccount,
} from '../lib/relayers';
import { REGISTRY_FAILED } from '../lib/relayersTx';
import { DemoNote } from './DemoNote';
import { StakeDialog } from './StakeDialog';
import { relayerWarnings } from './rules';
import { ExampleChip, RelayerChip } from './StatusChip';
import { UrlDialog } from './UrlDialog';
import type { FeeProbe, RelayerActions } from './useRelayers';
import { ErrorLine, TxButton } from '../components/chain/parts';
import { Countdown } from '../components/chain/Countdown';
import { useNow } from '../components/chain/useNow';

type Ask = { kind: 'stake' | 'unstake' | 'url'; n: number };

/** The connected wallet's own listing: its stake, any unstake in progress, and every action on it. */
export function YourRelayer({
  live,
  account,
  https,
  actions,
  probe,
  demo = false,
}: {
  live: LiveRegistry;
  account: RelayerAccount;
  https: boolean;
  actions: RelayerActions | null;
  probe: FeeProbe;
  /** The example page: actions walk their steps and send nothing. */
  demo?: boolean;
}) {
  const now = useNow(account.pending > 0n ? 1000 : 60_000);
  const { symbol, decimals } = live.rules.token;
  const status = relayerStatus(account, live.rules.minStake);
  const unstake = unstakeState(account, now);
  const warn = relayerWarnings(account, live, https);
  const withdraw = useTx(REGISTRY_FAILED);
  const cancel = useTx(REGISTRY_FAILED);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [open, setOpen] = useState(false);
  const show = (kind: Ask['kind']) => {
    setAsk((a) => ({ kind, n: (a?.n ?? 0) + 1 }));
    setOpen(true);
  };
  const close = useCallback(() => setOpen(false), []);
  const pending = `${amountText(account.pending, decimals)} ${symbol}`;

  return (
    <section className="vcard rl-mine" aria-labelledby="rl-mine-title">
      <h2 id="rl-mine-title" className="vcard__title rl-mine__title">
        Your relayer
        {demo && <ExampleChip />}
      </h2>
      {demo && (
        <p className="rl-mine__demo">
          What the owner of a relayer sees. Try the buttons: each one walks through its steps and
          sends nothing.
        </p>
      )}
      <dl className="vlock__rows">
        <div>
          <dt>Stake</dt>
          <dd>
            {amountText(account.staked, decimals)} {symbol}
          </dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <RelayerChip status={status} />
          </dd>
        </div>
        <div>
          <dt>Wallet</dt>
          <dd>
            {amountText(account.wallet, decimals)} {symbol}
          </dd>
        </div>
      </dl>
      <Reveal show={unstake !== 'none'}>
        <div className="rl-mine__pending">
          <span>Unstaking {pending}</span>
          {unstake === 'ready' ? (
            <RelayerChip status="ready" />
          ) : (
            <Countdown to={account.unlockAt} prefix="Unlocks in" />
          )}
        </div>
      </Reveal>
      <div className="rl-warns">
        <Reveal show={!!warn.below}>
          <p className="rl-warn">{warn.below}</p>
        </Reveal>
        <Reveal show={!!warn.headroom}>
          <p className="rl-warn">{warn.headroom}</p>
        </Reveal>
        <Reveal show={!!warn.https}>
          <p className="rl-warn">{warn.https}</p>
        </Reveal>
      </div>
      {actions && (
        <div className="rl-mine__acts">
          <button
            type="button"
            className="act act--sm act--accent vbtn"
            onClick={() => show('stake')}
          >
            Add stake
          </button>
          <button type="button" className="act act--sm act--quiet vbtn" onClick={() => show('url')}>
            Change URL
          </button>
          <button
            type="button"
            className="act act--sm act--quiet vbtn"
            disabled={account.staked === 0n}
            onClick={() => show('unstake')}
          >
            Unstake
          </button>
          <Pop show={unstake === 'ready' || withdraw.phase === 'done'}>
            <TxButton
              phase={withdraw.phase}
              idle={`Withdraw ${pending}`}
              sending="Withdrawing…"
              done={demo ? 'Nothing sent' : 'Withdrawn'}
              onClick={() => void withdraw.run((s) => actions.withdraw(s))}
            />
          </Pop>
          <Pop show={(unstake !== 'none' && !withdraw.busy) || cancel.phase === 'done'}>
            <TxButton
              tone="quiet"
              phase={cancel.phase}
              idle="Cancel unstake"
              sending="Cancelling…"
              done={demo ? 'Nothing sent' : 'Back in stake'}
              onClick={() => void cancel.run((s) => actions.cancelUnstake(s))}
            />
          </Pop>
        </div>
      )}
      <ErrorLine text={withdraw.error || cancel.error} />
      {demo && <DemoNote show={withdraw.phase === 'done' || cancel.phase === 'done'} />}
      {ask && actions && ask.kind !== 'url' && (
        <StakeDialog
          key={ask.n}
          open={open}
          onClose={close}
          mode={ask.kind}
          rules={live.rules}
          account={account}
          actions={actions}
          demo={demo}
        />
      )}
      {ask && actions && ask.kind === 'url' && (
        <UrlDialog
          key={ask.n}
          open={open}
          onClose={close}
          current={account.url}
          others={live.relayers}
          me={account.address}
          allowLocalHttp={live.config.chain === 'local'}
          probe={probe}
          actions={actions}
          demo={demo}
        />
      )}
    </section>
  );
}
