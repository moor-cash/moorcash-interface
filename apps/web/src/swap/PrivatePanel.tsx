import { CloseCircleBold, CloseLinear } from '../components/icons';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  stableFor,
  fmt,
  decimalsOf,
  usdOf,
  type Symbol,
  FEE,
  feePct,
  poolAction,
  chainOf,
} from '../lib/market';
import { usePoolLive } from '../lib/pool';
import { useSession } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { getAddress } from 'viem';
import { EVM_ADDRESS_HINT, evmAddressProblem, shortHex } from '../lib/address';
import { InfoTip } from '../components/InfoTip';
import { Review } from '../components/Review';
import { ActionButton, Details, FeeCell, TradeSummary } from './parts';
import { relayerRow, useDepositFirst, visibleRow } from './rows';
import { AnimatePresence, m } from 'motion/react';
import { DURATION, EASE_OUT } from '../lib/motion';
import { Pop, Reveal } from '../components/Presence';
import { Well } from '../components/Well';
import { Shield } from '../components/Shield';
import {
  drawRelay,
  feeSummary,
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
  /** Shown only once something is typed; empty for none. */
  hint: string;
  /** Every hint this field can show, so its line keeps one height. */
  hints: readonly string[];
  hintTone?: 'error' | undefined;
  /** A short form of a complete address ("0xf39F…2266 · You"), shown while the field is not being edited. */
  display?: string | undefined;
};

/** A recipient panel: label row, the address with paste or clear at its end, and a hint once something is typed. */
export function AddressWell({
  id,
  label,
  aside,
  value,
  onChange,
  placeholder,
  invalid,
  hint,
  hints,
  hintTone,
  display,
}: AddressWellProps) {
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const short = !editing && !!display;
  // The whole panel is the field's hit area, like the amount panel; controls inside keep their own clicks.
  const focusField = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button, a, input, label')) return;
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
    <div className="well well--field xfer" onClick={focusField}>
      <div className="well__top">
        <label className="well__label" htmlFor={id}>
          {label}
        </label>
        {aside}
      </div>
      <div className="xfer-field">
        <span className="xfer-field__box">
          <input
            ref={input}
            id={id}
            name={id}
            className={short ? 'field xfer-field__input is-short' : 'field xfer-field__input'}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onFocus={() => setEditing(true)}
            onBlur={() => setEditing(false)}
            aria-invalid={invalid}
            aria-describedby={hint ? `${id}-hint` : undefined}
          />
          {short && (
            <span className="xfer-field__short" aria-hidden="true">
              {display}
            </span>
          )}
        </span>
        {value ? (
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
        )}
      </div>
      <Reveal show={!!hint} gap={4}>
        <Hint id={`${id}-hint`} text={hint} reserve={hints} tone={hintTone} />
      </Reveal>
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

export function PrivateSend() {
  const { privateBalance, chain, walletShort, connected } = useSession();
  const local = useLocalAction();
  const prefix = moorPrefix(chain);
  const hints = {
    unknown: `A Moor address starts with ${prefix}, a wallet with 0x.`,
    moorInvalid: `A Moor address starts with ${prefix} and looks complete.`,
    moorValid: 'Private. Who got it and how much stay hidden.',
    walletValid: 'Public wallet. Anyone can see it arrive.',
  };
  const [token, setToken] = useState<Symbol>(stableFor(chain));
  const liveRelay = useRelay();
  // Drawn when the review opens and kept until it closes, so the fee shown is the fee charged.
  const [drawn, setDrawn] = useState<Relay | null>(null);
  const relay = drawn ?? liveRelay;
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState('');
  useChainReset((c) => {
    setToken(stableFor(c));
    setAmount('');
    setTo('');
    setDrawn(null);
  });

  const value = parseFloat(amount) || 0;
  const balance = privateBalance[token];
  // One field: the prefix says where the money goes, a Moor address (private) or a 0x wallet (public).
  const typed = to.trim();
  const kind: 'moor' | 'evm' | null = /^0x/i.test(typed)
    ? 'evm'
    : typed && (typed.startsWith(prefix) || /^moor/i.test(typed))
      ? 'moor'
      : null;
  const moor = kind === 'moor' ? typed : '';
  const typedWallet = kind === 'evm' ? typed : '';
  const walletProblem = typedWallet ? evmAddressProblem(typedWallet) : null;
  const walletValid = !!typedWallet && !walletProblem;
  // Checksummed, so the review, the toast and the withdrawal all show the address exactly as it is sent.
  const wallet = walletValid ? getAddress(typedWallet) : typedWallet;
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
  const depositFirst = useDepositFirst()(token);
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
    label = `Deposit ${token} first`;
    disabled = !depositFirst;
  } else if (planError) {
    label = planError;
    disabled = true;
  } else if (token === native && value + relayFees > balance + 1e-12) {
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
    disabled = true;
  } else if (relayFees > privateBalance[native] + 1e-12) {
    label = `Not enough private ${native} for the relayer fees`;
    disabled = true;
  } else if (!typed) {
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
      <Well
        label="Send"
        token={token}
        onToken={setToken}
        amount={amount}
        onAmount={setAmount}
        usdValue={usdOf(value, token)}
        balance={connected ? balance : undefined}
        spendable={maxSend}
      />

      <AddressWell
        id="send-to"
        label="To"
        aside={
          <Pop show={kind !== null} className="kind-row">
            {kind === 'evm' ? (
              <span className="kind kind--evm">
                <Shield kind="public" size={16} />
                Arrives publicly
              </span>
            ) : (
              <span className="kind kind--moor">
                <Shield kind="private" size={16} />
                Stays private
              </span>
            )}
          </Pop>
        }
        placeholder={`${prefix}… or 0x…`}
        value={to}
        onChange={setTo}
        display={validTo ? shortTo : undefined}
        invalid={!!typed && !validTo}
        hint={
          !typed
            ? ''
            : kind === 'evm'
              ? walletProblem
                ? EVM_ADDRESS_HINT[walletProblem]
                : hints.walletValid
              : kind === 'moor'
                ? moorValid
                  ? hints.moorValid
                  : hints.moorInvalid
                : hints.unknown
        }
        hints={[...Object.values(hints), ...Object.values(EVM_ADDRESS_HINT)]}
        hintTone={
          !typed
            ? undefined
            : kind === 'evm'
              ? walletProblem
                ? 'error'
                : undefined
              : kind === 'moor' && moorValid
                ? undefined
                : 'error'
        }
      />

      <Reveal show={value > 0} gap={6}>
        <TradeSummary
          lead={
            <>
              They get {fmt(Math.max(received, 0))} {token}
            </>
          }
          fee={feeSummary(
            [
              { amount: fee, token },
              { amount: relayFee, token: native },
            ],
            {
              pending: !!relay.noPool,
              upTo: relay.auto && !relay.order && relay.feeFrom < relayFee,
            },
          )}
        >
          <Details
            rows={[
              {
                key: 'moor',
                label: kind === 'evm' ? `Moor fee (${feePct(FEE.withdraw)})` : 'Moor fee',
                value: kind === 'evm' ? <FeeCell amount={fee} token={token} /> : 'None',
              },
              relayerRow(relay, relayFee, relay.auto && !relay.order ? relay.feeFrom : undefined),
              visibleRow(
                kind === 'evm'
                  ? 'Wallet, token, amount'
                  : kind === 'moor'
                    ? 'Only that a transfer happened'
                    : 'Depends on the recipient',
                kind === 'evm'
                  ? 'The receiving wallet, the token and the amount are public, like any withdrawal from the pool.'
                  : 'To a Moor address, the amount, token, sender and recipient stay private; onchain, only the transfer itself shows. To a 0x wallet, the wallet, token and amount are public.',
              ),
            ]}
          />
        </TradeSummary>
      </Reveal>
      <Reveal show={value > 0 && !!fallback} gap={6}>
        <p className="rate__note">{fallback}</p>
      </Reveal>

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        onClick={
          value > balance && depositFirst ? depositFirst : () => setDrawn(drawRelay(liveRelay))
        }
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
            setTo('');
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
