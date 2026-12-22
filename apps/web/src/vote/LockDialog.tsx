import { useEffect, useId, useState } from 'react';
import { CloseLinear } from '../components/icons';
import type { Address } from 'viem';

import { AutoHeight } from '../components/AutoHeight';
import { Overlay } from '../components/Overlay';
import { Reveal } from '../components/Presence';
import { amountText } from '../lib/governance';
import { toUnits } from '../lib/units';
import { useTx } from './useTx';
import { approvalStages, CHECK_HOLD_MS } from '../components/chain/useTx';
import type { GovActions } from './useGovernance';
import { ErrorLine, TxButton, TxSteps } from '../components/chain/parts';

type Token = { address: Address; symbol: string; decimals: number };

// Long enough for the button's check to draw in and be seen.
const CLOSE_AFTER_MS = 1500;

/** The amount typed, cleaned to digits and one dot, cut to the token's decimals. */
function cleanAmount(text: string, decimals: number) {
  const t = text.replace(/,/g, '.').replace(/[^\d.]/g, '');
  const [whole = '', ...rest] = t.split('.');
  return rest.length ? `${whole}.${rest.join('').slice(0, decimals)}` : whole;
}

const plain = (v: bigint, decimals: number) => amountText(v, decimals, decimals).replace(/,/g, '');

/**
 * Lock Moor (allow, then lock) or unlock it. An Overlay: a modal on desktop, a sheet on phones. Closes itself a moment
 * after the last step lands.
 */
export function LockDialog({
  open,
  onClose,
  mode,
  token,
  max,
  allowance,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'lock' | 'unlock';
  token: Token;
  /** Wallet balance for a lock, locked balance for an unlock. */
  max: bigint;
  allowance: bigint;
  actions: GovActions;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [allowed, setAllowed] = useState(allowance);
  const approve = useTx();
  const main = useTx();
  const amount = toUnits(text || '0', token.decimals);
  const tooMuch = amount > max;
  const needsAllow = mode === 'lock' && amount > allowed;

  useEffect(() => {
    if (main.phase !== 'done') return;
    const t = setTimeout(onClose, CLOSE_AFTER_MS);
    return () => clearTimeout(t);
  }, [main.phase, onClose]);

  const shown = amount > 0n ? amountText(amount, token.decimals, 6) : '';
  const verb = mode === 'lock' ? 'Lock' : 'Unlock';
  const busy = approve.busy || main.busy;

  const submit = () => {
    if (needsAllow) {
      void approve
        .run(async (s) => {
          await actions.approve(amount, s);
          return true;
        }, approvalStages(token.symbol))
        .then((ok) => ok && window.setTimeout(() => setAllowed(amount), CHECK_HOLD_MS));
      return;
    }
    void main.run((s) =>
      mode === 'lock' ? actions.lock(amount, s) : actions.unlock(token.address, amount, s),
    );
  };

  return (
    <Overlay
      open={open}
      onClose={onClose}
      label={`${verb} ${token.symbol}`}
      desktop="modal"
      className="vdlg vdlg--vote"
    >
      <AutoHeight>
        <div className="vdlg__body">
          <header className="vdlg__head">
            <h2>{`${verb} ${token.symbol}`}</h2>
            <button type="button" className="vdlg__close" aria-label="Close" onClick={onClose}>
              <CloseLinear size={20} aria-hidden="true" />
            </button>
          </header>
          <div className="vfield">
            <label className="vfield__label" htmlFor={`${id}-amt`}>
              Amount
            </label>
            <span className="vfield__box" data-bad={tooMuch || undefined}>
              <input
                id={`${id}-amt`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={text}
                disabled={busy || main.phase === 'done'}
                onChange={(e) => setText(cleanAmount(e.target.value, token.decimals))}
              />
              <span className="vfield__unit">{token.symbol}</span>
              <button
                type="button"
                className="vfield__max"
                disabled={busy || max === 0n}
                onClick={() => setText(plain(max, token.decimals))}
              >
                Max
              </button>
            </span>
            <span className="vfield__hint">
              {mode === 'lock' ? 'In your wallet' : 'Locked'}: {amountText(max, token.decimals)}{' '}
              {token.symbol}
            </span>
          </div>
          <Reveal show={tooMuch}>
            <p className="verr">That is more than you have.</p>
          </Reveal>
          <TxButton
            wide
            phase={needsAllow ? approve.phase : main.phase}
            idle={
              needsAllow
                ? `Allow ${token.symbol}`
                : shown
                  ? `${verb} ${shown} ${token.symbol}`
                  : `${verb} ${token.symbol}`
            }
            done={mode === 'lock' ? 'Locked' : 'Unlocked'}
            disabled={amount === 0n || tooMuch}
            onClick={submit}
          />
          <ErrorLine text={approve.error || main.error} />
          <TxSteps txs={[approve, main]} />
          {mode === 'lock' && (
            <p className="vdlg__note">
              Locked tokens are your voting power. You can unlock them once no vote or proposal of
              yours is still open.
            </p>
          )}
        </div>
      </AutoHeight>
    </Overlay>
  );
}

/** What to open: a lock of the current token, or an unlock of a given token up to its locked balance. */
export type LockAsk =
  | { mode: 'lock' }
  | { mode: 'unlock'; token: Address; symbol: string; decimals: number; max: bigint };
/** `n` changes with every new ask, so the dialog starts fresh each time. */
export type LockRequest = LockAsk & { n: number };

/**
 * Keeps the dialog mounted after it closes so its exit plays; each new request (a new `n`) starts it fresh.
 */
export function LockHost({
  request,
  open,
  onClose,
  token,
  account,
  actions,
}: {
  request: LockRequest | null;
  open: boolean;
  onClose: () => void;
  token: Token;
  account: { wallet: bigint; allowance: bigint } | null;
  actions: GovActions | null;
}) {
  if (!request || !account || !actions) return null;
  return (
    <LockDialog
      key={request.n}
      open={open}
      onClose={onClose}
      mode={request.mode}
      token={
        request.mode === 'lock'
          ? token
          : { address: request.token, symbol: request.symbol, decimals: request.decimals }
      }
      max={request.mode === 'lock' ? account.wallet : request.max}
      allowance={account.allowance}
      actions={actions}
    />
  );
}
