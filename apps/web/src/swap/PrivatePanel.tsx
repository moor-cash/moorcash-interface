import { CloseCircleBold, CloseLinear } from '../components/icons';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  stableFor,
  floorTo,
  fmt,
  decimalsOf,
  toInput,
  usdOf,
  usdText,
  type Symbol,
  FEE,
  poolAction,
  chainOf,
} from '../lib/market';
import { usePoolLive } from '../lib/pool';
import { useMask, useSession } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { getAddress } from 'viem';
import { EVM_ADDRESS_HINT, evmAddressProblem, shortHex } from '../lib/address';
import { TokenSelect } from '../components/TokenSelect';
import { InfoTip } from '../components/InfoTip';
import { Review } from '../components/Review';
import { ActionButton } from './parts';
import { AnimatePresence, m } from 'motion/react';
import { DURATION, EASE_OUT } from '../lib/motion';
import { Pop, Reveal } from '../components/Presence';
import { Chips } from '../components/Well';
import { Shield } from '../components/Shield';
import {
  drawRelay,
  fallbackNote,
  feeNote,
  mixedSourcesRow,
  relayRow,
  senderNote,
  type Relay,
  useRelay,
  walletChoice,
} from './privacy';
import { localToken, moorAddressCheck, moorPrefix, useLocalAction } from '../lib/localAction';
import { isUserRejection } from '../lib/onchain';
import { FeeIncrease } from '../components/FeeIncrease';
import type { LocalPlan } from '../private/localPool';
import { swapRelayFees } from '../lib/split';

/**
 * Shown until the connected wallet has signed the Moor key message: the wallet signs it twice, so the
 * engine can check it signs the same way every time, keys are derived in this page and the pool is scanned.
 */
export function PrivateGate({ onConnect }: { onConnect: () => void }) {
  const { connected, openLocal, chain } = useSession();
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (openLocal) void import('../private/localPool').then((m) => setNotice(m.KEY_ROOT_NOTICE));
  }, [openLocal]);
  const sign = () => {
    if (!openLocal) return;
    setSigning(true);
    setError('');
    openLocal()
      .catch((e: unknown) =>
        setError(
          isUserRejection(e)
            ? 'You rejected the signature. Nothing was opened.'
            : e instanceof Error
              ? e.message
              : 'Could not open your private balance.',
        ),
      )
      .finally(() => setSigning(false));
  };
  return (
    <div className="gate">
      <h2 className="gate__title">
        <Shield kind="private" size={24} />
        Open your private balance
      </h2>
      <p className="gate__text">
        {connected
          ? 'Your wallet asks you to sign the Moor message twice. The second signature checks that it signs the same way every time, so your keys can always be rebuilt. No gas, nothing moves.'
          : `Connect your wallet, then sign to open your private balance on ${chain === 'local' ? 'the local test chain' : chainOf(chain).name}.`}
      </p>
      {notice && (
        <ul className="gate__facts">
          <li>Your wallet shows this notice: “{notice}”</li>
        </ul>
      )}
      <ActionButton
        label={!connected ? 'Connect wallet' : signing ? 'Waiting for signatures…' : 'Sign to open'}
        disabled={signing}
        onClick={connected ? sign : onConnect}
        primary
      />
      <Reveal show={!!error}>
        <p className="sheet__err" role="alert">
          {error}
        </p>
      </Reveal>
      {chain === 'local' && (
        <p className="gate__sim">Local test chain on UNSAFE test keys: real proofs, test money.</p>
      )}
    </div>
  );
}

/**
 * A field's hint line. Every message the field can show sits in the same grid cell, invisible except the current
 * one, so the line is always as tall as its longest message: switching hints while typing never moves the form.
 * The current message fades in on its own; `tone` marks a problem, coloured only once the field loses focus.
 */
export function Hint({
  id,
  text,
  reserve,
  tone,
}: {
  id: string;
  text: string;
  reserve: readonly string[];
  tone?: 'error' | undefined;
}) {
  return (
    <span className="field__hint xfer-hint" data-tone={tone}>
      {reserve
        .filter((r) => r !== text)
        .map((r) => (
          <span key={r} className="xfer-hint__ghost" aria-hidden="true">
            {r}
          </span>
        ))}
      <span key={text} id={id} className="xfer-hint__text">
        {text}
      </span>
    </span>
  );
}

const canPaste =
  typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';

type AddressWellProps = {
  id: string;
  label: string;
  /** The top row's right side: a status tag or a shortcut chip. */
  aside?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  invalid: boolean;
  /** The other recipient field is in use, so this one is greyed and read-only. */
  locked?: boolean;
  hint: string;
  /** Every hint this field can show, so its line keeps one height. */
  hints: readonly string[];
  hintTone?: 'error' | undefined;
};

/** A recipient panel: label row, the address with paste or clear at its end, and one hint line. */
export function AddressWell({
  id,
  label,
  aside,
  value,
  onChange,
  placeholder,
  invalid,
  locked = false,
  hint,
  hints,
  hintTone,
}: AddressWellProps) {
  const input = useRef<HTMLInputElement>(null);
  // The whole panel is the field's hit area, like the amount panel; controls inside keep their own clicks.
  const focusField = (e: MouseEvent<HTMLDivElement>) => {
    if (locked || (e.target as Element).closest('button, a, input, label')) return;
    input.current?.focus();
  };
  const paste = () => {
    navigator.clipboard
      .readText()
      .then((text) => {
        onChange(text.trim());
        input.current?.focus();
      })
      .catch(() => input.current?.focus());
  };
  return (
    <div className="well well--field xfer" data-locked={locked} onClick={focusField}>
      <div className="well__top">
        <label className="well__label" htmlFor={id}>
          {label}
        </label>
        {aside}
      </div>
      <div className="xfer-field">
        <input
          ref={input}
          id={id}
          name={id}
          className="field xfer-field__input"
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          value={value}
          disabled={locked}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
          aria-describedby={`${id}-hint`}
        />
        {!locked &&
          (value ? (
            <button
              type="button"
              className="xfer-field__clear"
              aria-label="Clear address"
              onClick={() => {
                onChange('');
                input.current?.focus();
              }}
            >
              <CloseCircleBold size={20} />
            </button>
          ) : (
            canPaste && (
              <button type="button" className="chip chip--xs xfer-field__paste" onClick={paste}>
                Paste
              </button>
            )
          ))}
      </div>
      <Hint id={`${id}-hint`} text={hint} reserve={hints} tone={hintTone} />
    </div>
  );
}

/** `id` keys added rows, so removing one animates that row out rather than the last one. */
export type Recipient = { address: string; amount: string; id?: number };
let nextRow = 1;

const rowMotion = {
  initial: { opacity: 0, y: -4 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.pop, ease: EASE_OUT } },
  exit: {
    opacity: 0,
    height: 0,
    marginTop: -8,
    overflow: 'hidden',
    transition: { duration: DURATION.exit, ease: EASE_OUT },
  },
};

type FanoutProps = {
  on: boolean;
  onToggle: (on: boolean) => void;
  to: Symbol;
  recipients: Recipient[];
  setRecipients: (update: (list: Recipient[]) => Recipient[]) => void;
  placeholder: string;
  isValid: (address: string) => boolean;
  /** How much of the swap's output the addresses take, under the rows. */
  sum: ReactNode;
  /** Under the sum: what the addresses mean for this swap. */
  note?: ReactNode;
};

/** Option A: the swap's output goes to Moor addresses, each an exact amount; the rest stays with the sender. */
export function Fanout({
  on,
  onToggle,
  to,
  recipients,
  setRecipients,
  placeholder,
  isValid,
  sum,
  note,
}: FanoutProps) {
  const setRow = (i: number, patch: Partial<Recipient>) =>
    setRecipients((list) => list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <div className="fanout">
      <div className="toggle-row">
        <label className="toggle">
          <input
            type="checkbox"
            role="switch"
            checked={on}
            onChange={(e) => onToggle(e.target.checked)}
          />
          <span className="toggle__track" aria-hidden="true" />
          <span>Send to a Moor address</span>
        </label>
        <InfoTip label="What is a Moor address?">
          A Moor address receives tokens into a private balance in the pool instead of a public
          wallet, so the transfer does not show who paid whom.
        </InfoTip>
      </div>
      <Reveal show={on} gap={10}>
        <div className="fanout__body">
          <AnimatePresence initial={false}>
            {recipients.map((r, i) => (
              <m.div key={r.id ?? 'first'} className="fanout__row" {...rowMotion}>
                <input
                  className="field"
                  name={`fanout-address-${i + 1}`}
                  placeholder={placeholder}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label={`Moor address ${i + 1}`}
                  value={r.address}
                  aria-invalid={!!r.address.trim() && !isValid(r.address)}
                  onChange={(e) => setRow(i, { address: e.target.value })}
                />
                <input
                  className="field fanout__amt"
                  name={`fanout-amount-${i + 1}`}
                  inputMode="decimal"
                  placeholder={`0 ${to}`}
                  autoComplete="off"
                  aria-label={`Amount of ${to} for address ${i + 1}`}
                  value={r.amount}
                  onChange={(e) => {
                    const v = e.target.value.replace(',', '.');
                    if (/^\d*\.?\d*$/.test(v)) setRow(i, { amount: v });
                  }}
                />
                <Pop show={recipients.length > 1} className="fanout__xwrap">
                  <button
                    type="button"
                    className="chip chip--xs fanout__x"
                    aria-label={`Remove address ${i + 1}`}
                    onClick={() => setRecipients((list) => list.filter((_, k) => k !== i))}
                  >
                    <CloseLinear size={16} />
                  </button>
                </Pop>
              </m.div>
            ))}
          </AnimatePresence>
          <div className="fanout__foot">
            <button
              type="button"
              className="chip chip--xs"
              onClick={() =>
                setRecipients((list) => [...list, { address: '', amount: '', id: nextRow++ }])
              }
            >
              Add address
            </button>
            <span className="fanout__sum">{sum}</span>
          </div>
          <Reveal show={!!note}>
            <p className="fanout__note">{note}</p>
          </Reveal>
          <p className="field__hint">
            Onchain, only the swap shows. Who gets the {to} and how much stays private.
          </p>
        </div>
      </Reveal>
    </div>
  );
}

const WALLET_HINTS = {
  locked: 'Clear the Moor field to send to a wallet instead.',
  empty: 'Lands in an ordinary wallet. Anyone can see it arrive.',
  valid: 'Anyone can see this wallet receive the amount.',
};

export function PrivateSend() {
  const { privateBalance, chain, walletShort, connected } = useSession();
  const local = useLocalAction();
  const prefix = moorPrefix(chain);
  const moorHints = {
    locked: 'Clear the wallet field to send to a Moor address instead.',
    empty: 'Lands in their private balance. Who received it and how much stay hidden.',
    invalid: `A Moor address starts with ${prefix} and looks complete.`,
    valid: 'It shows up in their private balance next time they open Moor.',
  };
  const mask = useMask();
  const [token, setToken] = useState<Symbol>(stableFor(chain));
  const liveRelay = useRelay();
  // Drawn when the review opens and kept until it closes, so the fee shown is the fee charged.
  const [drawn, setDrawn] = useState<Relay | null>(null);
  const relay = drawn ?? liveRelay;
  const [amount, setAmount] = useState('');
  const [toMoor, setToMoor] = useState('');
  const [toWallet, setToWallet] = useState('');
  useChainReset((c) => {
    setToken(stableFor(c));
    setAmount('');
    setToMoor('');
    setToWallet('');
    setDrawn(null);
  });

  const value = parseFloat(amount) || 0;
  const balance = privateBalance[token];
  // Two separate fields: whichever one is filled decides where the money goes; the other is locked meanwhile.
  const moor = toMoor.trim();
  const typedWallet = toWallet.trim();
  const walletProblem = typedWallet ? evmAddressProblem(typedWallet) : null;
  const walletValid = !!typedWallet && !walletProblem;
  // Checksummed, so the review, the toast and the withdrawal all show the address exactly as it is sent.
  const wallet = walletValid ? getAddress(typedWallet) : typedWallet;
  const kind: 'moor' | 'evm' | null = moor ? 'moor' : wallet ? 'evm' : null;
  const target = kind === 'moor' ? moor : wallet;
  const moorValid = moorAddressCheck(chain)(moor);
  const validTo = kind === 'moor' ? moorValid : kind === 'evm' ? walletValid : false;
  // A send that stays inside Moor is free; paying a 0x wallet leaves private and is charged as a withdrawal,
  // taken out of the amount sent. The relayer fee comes out of the private native coin instead.
  const feeRate = kind === 'evm' ? FEE.withdraw : 0;
  const fee = value * feeRate;
  const native = relay.native;
  const received = value - fee;
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  // Planned before the review, with the relay terms: more than two notes means merges first, each with its own
  // relayer fee, and a relayed payment needs a separate private native note for the fee.
  let merge: LocalPlan | null = null;
  let planError = '';
  if (local.pool && value > 0 && value <= balance) {
    try {
      merge =
        kind === 'evm'
          ? local.pool.planWithdraw(localToken(token), amount, relayFee)
          : local.pool.planSend(localToken(token), amount, relayFee);
    } catch (e) {
      planError = e instanceof Error ? e.message : 'Moor could not plan this send.';
    }
  }
  const transactions = (merge?.merges ?? 0) + 1;
  const relayFees = swapRelayFees(relayFee, transactions);
  // Sending the gas coin itself leaves room for the relayer fee, so Max stays sendable.
  const maxSend =
    token === native && relayFee > 0 ? Math.max(balance - swapRelayFees(relayFee, 1), 0) : balance;
  const feeLine = feeNote(relay, { moorRate: feeRate });
  const fallback = fallbackNote(relay);

  let label = 'Review send';
  let disabled = false;
  if (!value) {
    label = 'Enter an amount';
    disabled = true;
  } else if (value > balance) {
    label = 'Insufficient private balance';
    disabled = true;
  } else if (planError) {
    label = planError;
    disabled = true;
  } else if (token === native && value + relayFees > balance + 1e-12) {
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
    disabled = true;
  } else if (relayFees > privateBalance[native] + 1e-12) {
    label = `Not enough private ${native} for the relayer fees`;
    disabled = true;
  } else if (!target) {
    label = 'Add a recipient';
    disabled = true;
  } else if (!validTo) {
    label = kind === 'evm' ? 'Check the wallet address' : 'Check the Moor address';
    disabled = true;
  } else if (received <= 0) {
    label = 'Fees are more than the amount';
    disabled = true;
  }

  const action = poolAction(usePoolLive(), label, disabled);
  const shortTo = kind === 'moor' ? `${moor.slice(0, 9)}…${moor.slice(-4)}` : shortHex(wallet);
  const extra = merge?.merges ?? 0;

  return (
    <>
      <div className="well xfer">
        <div className="well__top">
          <span className="well__label">Send</span>
        </div>
        <div className="well__main">
          <div className="well__num">
            <input
              className="well__input"
              inputMode="decimal"
              placeholder="0"
              name="send-amount"
              autoComplete="off"
              aria-label="Send amount"
              value={amount}
              onChange={(e) => {
                const v = e.target.value.replace(',', '.');
                if (/^\d*\.?\d*$/.test(v)) setAmount(v);
              }}
            />
            <span className="well__usd">{usdText(usdOf(value, token))}</span>
          </div>
          <TokenSelect value={token} onChange={setToken} label="Send token" />
        </div>
        <Reveal show={connected || !!amount || maxSend > 0} gap={8}>
          <div className="well__foot">
            <Chips
              items={[
                amount ? { key: 'clear', label: 'Clear', onClick: () => setAmount('') } : null,
                maxSend > 0
                  ? {
                      key: 'half',
                      label: '50%',
                      onClick: () =>
                        setAmount(
                          toInput(
                            floorTo(Math.min(balance / 2, maxSend), decimalsOf(token)),
                            decimalsOf(token),
                          ),
                        ),
                    }
                  : null,
                maxSend > 0
                  ? {
                      key: 'max',
                      label: 'Max',
                      onClick: () =>
                        setAmount(toInput(floorTo(maxSend, decimalsOf(token)), decimalsOf(token))),
                    }
                  : null,
              ]}
            />
            {connected && (
              <span className="well__bal">Private balance: {mask(`${fmt(balance)} ${token}`)}</span>
            )}
          </div>
        </Reveal>
      </div>

      <AddressWell
        id="send-to-moor"
        label="To Moor address"
        aside={
          <span className="kind-row">
            <span className="kind kind--moor">
              <Shield kind="private" size={16} />
              Stays private
            </span>
          </span>
        }
        placeholder={`${prefix}…`}
        value={toMoor}
        onChange={setToMoor}
        locked={kind === 'evm'}
        invalid={!!moor && !moorValid}
        hint={
          kind === 'evm'
            ? moorHints.locked
            : !moor
              ? moorHints.empty
              : !moorValid
                ? moorHints.invalid
                : moorHints.valid
        }
        hints={Object.values(moorHints)}
        hintTone={kind !== 'evm' && !!moor && !moorValid ? 'error' : undefined}
      />

      <AddressWell
        id="send-to-wallet"
        label="To wallet"
        aside={
          <span className="kind-row">
            <span className="kind kind--evm">
              <Shield kind="public" size={16} />
              Arrives publicly
            </span>
          </span>
        }
        placeholder="0x…"
        value={toWallet}
        onChange={setToWallet}
        locked={kind === 'moor'}
        invalid={!!wallet && !walletValid}
        hint={
          kind === 'moor'
            ? WALLET_HINTS.locked
            : !wallet
              ? WALLET_HINTS.empty
              : walletProblem
                ? EVM_ADDRESS_HINT[walletProblem]
                : WALLET_HINTS.valid
        }
        hints={[...Object.values(WALLET_HINTS), ...Object.values(EVM_ADDRESS_HINT)]}
        hintTone={kind !== 'moor' && walletProblem ? 'error' : undefined}
      />

      <Reveal show={value > 0} gap={6} className="xfer-details">
        <dl className="costs costs--inline">
          <div>
            <dt>Recipient gets</dt>
            <dd>
              {fmt(Math.max(received, 0))} {token}
            </dd>
          </div>
          <div>
            <dt>Network gas</dt>
            <dd className={relay.noPool ? 'costs__note' : undefined}>
              {relay.noPool
                ? 'Paid by a relayer once this chain has a Moor pool.'
                : relay.relay === 'network'
                  ? 'Paid by the relayer'
                  : 'Estimated in the review'}
            </dd>
          </div>
        </dl>
        <p className="rate__note">{feeLine}</p>
        <Reveal show={!!fallback}>
          <p className="rate__note">{fallback}</p>
        </Reveal>
      </Reveal>

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        onClick={() => setDrawn(drawRelay(liveRelay))}
      />

      {drawn && (
        <Review
          title={kind === 'evm' ? 'Review send to wallet' : 'Review private send'}
          rows={[
            { label: 'You send', value: `${fmt(value, decimalsOf(token))} ${token}`, strong: true },
            {
              label: 'They receive',
              value: `${fmt(received)} ${token}`,
              strong: true,
            },
            { label: 'To', value: <span className="mono">{shortTo}</span> },
            ...(extra > 0
              ? [
                  {
                    label: 'Before it sends',
                    value: `Combine ${merge?.notes} notes first: ${extra} extra transaction${extra > 1 ? 's' : ''}${relay.relay === 'network' ? `, ${fmt(relay.fee * extra, 6)} ${native} more in relayer fees` : ''}`,
                  },
                ]
              : []),
            ...mixedSourcesRow(merge?.mixesLabels),
            relayRow(relay),
          ]}
          privacy={
            kind === 'evm'
              ? {
                  kind: 'public',
                  text:
                    'The receiving wallet, the token and the amount are public, like any withdrawal from the pool.' +
                    senderNote(relay.relay),
                }
              : {
                  kind: 'private',
                  text:
                    'Amount, token, sender and recipient stay private. Onchain, only the transfer itself is visible.' +
                    senderNote(relay.relay),
                }
          }
          footnote={feeLine}
          gasUnits={450_000}
          relayed={relay.relay === 'network'}
          fromWallet={walletChoice(relay, walletShort)}
          confirmLabel={kind === 'evm' ? 'Send to wallet' : 'Send privately'}
          doneText={
            (kind === 'evm'
              ? `Sent ${fmt(received)} ${token} to ${shortTo}.`
              : `Sent ${fmt(received)} ${token} privately to ${shortTo}.`) + local.proofNote
          }
          onConfirm={(progress) =>
            local.run(
              (pool) =>
                kind === 'evm'
                  ? pool.withdraw(
                      wallet,
                      localToken(token),
                      amount,
                      progress,
                      local.relayFor(relay),
                    )
                  : pool.send(moor, localToken(token), amount, progress, local.relayFor(relay)),
              // A private send shows in History from the engine's sent history; a payout to a wallet is recorded here.
              kind === 'evm'
                ? {
                    scope: 'private',
                    kind: 'Send',
                    title: `To ${shortTo}`,
                    amount: `−${fmt(value)} ${token}`,
                    status: 'Completed',
                  }
                : null,
            )
          }
          onFinished={() => {
            setAmount('');
            setToMoor('');
            setToWallet('');
          }}
          onClose={() => setDrawn(null)}
        />
      )}
      {local.feeAsk && (
        <FeeIncrease
          native={native}
          previousFee={local.feeAsk.previousFee}
          newFee={local.feeAsk.newFee}
          relayer={local.feeAsk.relayer}
          onContinue={() => local.feeAsk?.answer(true)}
          onCancel={() => local.feeAsk?.answer(false)}
        />
      )}
    </>
  );
}
