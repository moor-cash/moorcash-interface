import { memo, useEffect, useId, useRef, useState } from 'react';
import { CloseLinear } from '../components/icons';

import { AutoHeight } from '../components/AutoHeight';
import {
  approvalStages,
  CHECK_HOLD_MS,
  DEMO_APPROVAL_STAGES,
  DEMO_STAGES,
  useTx,
} from '../components/chain/useTx';
import { Overlay } from '../components/Overlay';
import { FadeRow } from '../components/Presence';
import { useSettled } from '../lib/hooks';
import { usePhone } from '../lib/motion';
import { amountText } from '../lib/format';
import { relayerStatus, type RegistryRules, type RelayerAccount } from '../lib/relayers';
import { REGISTRY_FAILED } from '../lib/relayersTx';
import { toUnits } from '../lib/units';
import { cleanAmount, plainAmount, unstakeWarnings } from './rules';
import { DemoNote } from './DemoNote';
import { Figure } from './Figure';
import { useDialogKeysWhenFocusLost } from './hooks';
import { ExampleChip, RelayerChip } from './StatusChip';
import type { RelayerActions } from './useRelayers';
import { ErrorLine, TxButton, TxSteps } from '../components/chain/parts';
import { nowSeconds } from '../components/chain/useNow';

// Long enough for the button's check to draw in and be seen.
const CLOSE_AFTER_MS = 1500;
// Input-driven warnings wait for a short pause in typing, so each key does not reflow the dialog.
const SETTLE_MS = 150;

/**
 * Add stake (allow, then stake) or request an unstake. An Overlay: a modal on desktop, a sheet on phones. Closes itself
 * a moment after the last step lands.
 */
export const StakeDialog = memo(function StakeDialog({
  open,
  onClose,
  mode,
  rules,
  account,
  actions,
  demo = false,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'stake' | 'unstake';
  rules: RegistryRules;
  account: RelayerAccount;
  actions: RelayerActions;
  /** On the example page: no auto-close, so the "nothing was sent" line can be read. */
  demo?: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { symbol, decimals } = rules.token;
  const [text, setText] = useState('');
  const [allowed, setAllowed] = useState(account.allowance);
  const [now] = useState(nowSeconds);
  const approve = useTx(REGISTRY_FAILED);
  const main = useTx(REGISTRY_FAILED);
  const amount = toUnits(text || '0', decimals);
  const max = mode === 'stake' ? account.wallet : account.staked;
  const tooMuch = amount > max;
  const needsAllow = mode === 'stake' && amount > allowed;
  const after =
    mode === 'stake' ? account.staked + amount : account.staked - (tooMuch ? 0n : amount);
  // More stake never delists; taking some out does unless a full seat is left.
  const active = after >= rules.minStake || (account.active && after >= account.staked);
  const warnings = mode === 'unstake' ? unstakeWarnings(account, rules, amount, now) : null;
  const showTooMuch = useSettled(tooMuch, SETTLE_MS);
  const showDrop = useSettled(!!warnings?.drop && amount > 0n && !tooMuch, SETTLE_MS);
  const showRestart = useSettled(!!warnings?.restart, SETTLE_MS);
  // A phone sheet already sizes itself to its content; an eased height inside it would only add layout work.
  const phone = usePhone();
  useDialogKeysWhenFocusLost(body, open, onClose);

  useEffect(() => {
    if (demo || main.phase !== 'done') return;
    const t = setTimeout(onClose, CLOSE_AFTER_MS);
    return () => clearTimeout(t);
  }, [demo, main.phase, onClose]);

  const shown = amount > 0n ? amountText(amount, decimals, 6) : '';
  const title = mode === 'stake' ? 'Add stake' : 'Unstake';
  const busy = approve.busy || main.busy;

  const submit = () => {
    if (needsAllow) {
      void approve
        .run(
          async (s) => {
            await actions.approve(amount, s);
            return true;
          },
          demo ? DEMO_APPROVAL_STAGES : approvalStages(symbol),
        )
        .then((ok) => ok && window.setTimeout(() => setAllowed(amount), CHECK_HOLD_MS));
      return;
    }
    void main.run(
      (s) => (mode === 'stake' ? actions.stake(amount, s) : actions.requestUnstake(amount, s)),
      demo ? DEMO_STAGES : undefined,
    );
  };

  return (
    <Overlay
      open={open}
      onClose={onClose}
      label={title}
      desktop="modal"
      className="vdlg"
      initialFocus={field}
    >
      <AutoHeight off={phone}>
        <div className="vdlg__body" ref={body}>
          <header className="vdlg__head">
            <h2 className="rl-dlg__title">
              {title}
              {demo && <ExampleChip />}
            </h2>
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
                ref={field}
                id={`${id}-amt`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={text}
                disabled={busy || main.phase === 'done'}
                onChange={(e) => setText(cleanAmount(e.target.value, decimals))}
              />
              <span className="vfield__unit">{symbol}</span>
              <button
                type="button"
                className="vfield__max"
                disabled={busy || max === 0n}
                onClick={() => setText(plainAmount(max, decimals))}
              >
                Max
              </button>
            </span>
            <span className="vfield__hint">
              {mode === 'stake' ? 'In your wallet' : 'Staked'}: {amountText(max, decimals)} {symbol}
            </span>
          </div>
          <FadeRow show={showTooMuch}>
            <p className="verr">
              {mode === 'stake'
                ? 'That is more than your wallet holds.'
                : 'That is more than you have staked.'}
            </p>
          </FadeRow>
          <p className="vdlg__row rl-after">
            Stake after
            <span className="rl-after__val">
              <strong>
                <Figure value={amountText(after, decimals)} unit={symbol} />
              </strong>
              <RelayerChip status={relayerStatus({ active, pending: 0n })} />
            </span>
          </p>
          {warnings && (
            <div className="rl-warns">
              <FadeRow show={showDrop}>
                <p className="rl-warn">{warnings.drop}</p>
              </FadeRow>
              <FadeRow show={showRestart}>
                <p className="rl-warn">{warnings.restart}</p>
              </FadeRow>
              <p className="vdlg__note">{warnings.when}</p>
            </div>
          )}
          <TxButton
            wide
            phase={needsAllow ? approve.phase : main.phase}
            idle={
              needsAllow
                ? `Allow ${shown} ${symbol}`
                : mode === 'stake'
                  ? 'Add stake'
                  : 'Request unstake'
            }
            done={demo ? 'Nothing sent' : mode === 'stake' ? 'Stake added' : 'Requested'}
            disabled={amount === 0n || tooMuch}
            onClick={submit}
          />
          <ErrorLine text={approve.error || main.error} />
          <TxSteps txs={[approve, main]} />
          {demo && <DemoNote show={main.phase === 'done'} />}
        </div>
      </AutoHeight>
    </Overlay>
  );
});
