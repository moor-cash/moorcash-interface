import { useState } from 'react';
import { Term } from '../components/InfoTip';
import { termLabel } from '../components/termLabel';
import { TIPS } from './tips';
import { AltArrowDownLinear } from '../components/icons';
import { AutoHeight } from '../components/AutoHeight';
import { Reveal, Swap } from '../components/Presence';
import { amountText, dateText, type AccountGov, type LiveGov } from '../lib/governance';
import { utcDateTimeText } from './time';
import { usePhone } from '../lib/motion';
import { LockHost, type LockAsk, type LockRequest } from './LockDialog';
import type { GovActions } from './useGovernance';
import { useNow } from '../components/chain/useNow';
import { useNotYet } from './useNotYet';
import { Figure } from './parts';

/**
 * Your voting power: what is locked, what the wallet holds, and what open votes are holding. `live` is null before
 * voting opens: nothing can be locked then, so the panel says so instead of asking for a wallet.
 */
export function LockPanel({
  live,
  account,
  connected,
  actions,
  onConnect,
}: {
  live: LiveGov | null;
  account: AccountGov | null;
  connected: boolean;
  actions: GovActions | null;
  onConnect: () => void;
}) {
  const now = useNow();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<LockRequest | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const notYet = useNotYet();
  const token = live?.token;
  const held = account ? account.unlockAt > now : false;
  const show = (ask: LockAsk) => {
    setRequest({ ...ask, n: (request?.n ?? 0) + 1 });
    setDialogOpen(true);
  };
  const amount = (v: bigint) =>
    token ? `${amountText(v, token.decimals)} ${token.symbol}` : amountText(v, 18);
  const summary = !live
    ? 'Nothing locked'
    : account
      ? amount(account.locked)
      : connected
        ? 'Reading…'
        : 'Not connected';

  const body = !live ? (
    <>
      <dl className="vlock__rows">
        <div>
          <dt>Locked</dt>
          <dd>None yet</dd>
        </div>
        <div>
          <dt>
            <Term tip={TIPS.held} label={termLabel('Held by open votes')}>
              Held by open votes
            </Term>
          </dt>
          <dd>None yet</dd>
        </div>
      </dl>
      <div className="vlock__acts">
        <button
          type="button"
          className="act act--sm act--accent vbtn is-notyet"
          {...notYet.button}
          aria-describedby={notYet.id}
        >
          Lock
        </button>
        <button
          type="button"
          className="act act--sm vbtn vbtn--unlock is-notyet"
          {...notYet.button}
          aria-describedby={notYet.id}
        >
          Unlock
        </button>
      </div>
      {/* Said up front, so the greyed buttons never look broken. */}
      <p id={notYet.id} className="vnotyet">
        Opens once the Moor token is set.
      </p>
    </>
  ) : !connected || !token ? (
    <div className="vlock__guest">
      <p>Connect a wallet to lock Moor and vote.</p>
      <button type="button" className="act act--sm act--accent vbtn" onClick={onConnect}>
        Connect
      </button>
    </div>
  ) : !account ? (
    <div className="vlock__rows" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <span key={i} className="vghostcard__row">
          <span className="vghost vghost--key" />
          <span className="vghost vghost--val" />
        </span>
      ))}
    </div>
  ) : (
    <>
      <dl className="vlock__rows">
        <div>
          <dt>Locked</dt>
          <dd>
            <Figure
              value={amountText(account.locked, token?.decimals ?? 18)}
              unit={token?.symbol}
            />
          </dd>
        </div>
        <div>
          <dt>In your wallet</dt>
          <dd>
            <Figure
              value={amountText(account.wallet, token?.decimals ?? 18)}
              unit={token?.symbol}
            />
          </dd>
        </div>
        <div>
          <dt>
            <Term tip={TIPS.held} label="When can locked tokens be unlocked?">
              Can unlock
            </Term>
          </dt>
          <dd>
            <Swap k={held ? account.unlockAt : 'none'}>
              {held ? `After ${dateText(account.unlockAt)}` : 'Any time'}
            </Swap>
          </dd>
        </div>
      </dl>
      <div className="vlock__acts">
        <button
          type="button"
          className="act act--sm act--accent vbtn"
          disabled={!actions || account.wallet === 0n}
          onClick={() => show({ mode: 'lock' })}
        >
          Lock
        </button>
        <button
          type="button"
          className="act act--sm vbtn vbtn--unlock"
          disabled={!actions || held || account.locked === 0n}
          aria-describedby={held ? 'vlock-held' : undefined}
          onClick={() =>
            show({
              mode: 'unlock',
              token: token.address,
              symbol: token.symbol,
              decimals: token.decimals,
              max: account.locked,
            })
          }
        >
          Unlock
        </button>
      </div>
      <Reveal show={held}>
        <p className="vlock__caption" id="vlock-held">
          Unlocks after {utcDateTimeText(account.unlockAt)}. A vote keeps tokens locked until the
          proposal could run, a proposal until its vote ends.
        </p>
      </Reveal>
      {account.earlier.map((e) => (
        <div className="vlock__old" key={e.token}>
          <span>
            Locked under an earlier token: {amountText(e.locked, e.decimals)} {e.symbol}
          </span>
          <button
            type="button"
            className="vlinkbtn"
            disabled={!actions || held}
            onClick={() =>
              show({
                mode: 'unlock',
                token: e.token,
                symbol: e.symbol,
                decimals: e.decimals,
                max: e.locked,
              })
            }
          >
            Unlock
          </button>
        </div>
      ))}
    </>
  );

  return (
    <section className="vcard vlock" aria-labelledby="vlock-title">
      {phone ? (
        <button
          type="button"
          className="vlock__toggle"
          aria-expanded={open}
          aria-controls="vlock-body"
          onClick={() => setOpen(!open)}
        >
          <span id="vlock-title" className="vcard__title">
            Your voting power
          </span>
          <span className="vlock__sum">
            {/* Once the balance is known it rolls to each new amount instead of crossfading the whole line. */}
            <Swap k={account && live ? 'amount' : summary}>
              {account && live ? (
                <Figure
                  value={amountText(account.locked, live.token.decimals)}
                  unit={live.token.symbol}
                />
              ) : (
                summary
              )}
            </Swap>
            <AltArrowDownLinear
              size={16}
              className="vlock__caret"
              data-open={open || undefined}
              aria-hidden="true"
            />
          </span>
        </button>
      ) : (
        <h2 id="vlock-title" className="vcard__title">
          Your voting power
        </h2>
      )}
      <AutoHeight>
        {(!phone || open) && (
          <div id="vlock-body" className="vlock__body">
            {body}
            <p className="vlock__foot">
              Votes are public and tied to this wallet address, not to your private balance.
            </p>
          </div>
        )}
      </AutoHeight>
      {token && (
        <LockHost
          request={request}
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          token={token}
          account={account}
          actions={actions}
        />
      )}
    </section>
  );
}
