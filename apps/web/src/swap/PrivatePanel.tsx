import { CloseCircleBold, CloseLinear, WalletBold } from '../components/icons';
import { useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  stableFor,
  fmt,
  usdOf,
  type Symbol,
  FEE,
  feePct,
  poolAction,
  paid,
  PRIVATE_BALANCE,
} from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { useSession, type NewActivity } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { getAddress } from 'viem';
import { EVM_ADDRESS_HINT, evmAddressProblem, shortHex } from '../lib/address';
import { InfoTip, Term } from '../components/InfoTip';
import { ActionButton, Details, FeeCell, TradeSummary, WalletWarning } from './parts';
import { resultAmount, useInlineRun } from './inlineRun';
import { relayerRow, useDepositFirst, useDepositForFees, visibleRow } from './rows';
import { TIPS } from './tips';
import { AnimatePresence, m } from 'motion/react';
import { DURATION, EASE_EXIT, SPRING, exitTween, tween } from '../lib/motion';
import { Pop, Reveal } from '../components/Presence';
import { Well } from '../components/Well';
import { Shield } from '../components/Shield';
import {
  drawRelay,
  feeSummary,
  relayerPart,
  senderNote,
  useFeePricing,
  useRelay,
  walletChoice,
} from './privacy';
import {
  localToken,
  moorAddressCheck,
  moorPrefix,
  relayerFeeFacts,
  useLocalAction,
  type EngineEntry,
} from '../lib/localAction';
import { OpenSign } from './connect';
import { FeeIncrease } from '../components/FeeIncrease';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import type { LocalPlan } from '../private/localPool';
import { swapRelayFees } from '../lib/split';
import { TokenAmount } from '../components/figures/TokenAmount';

/**
 * Shown until the connected wallet has signed the Moor key message: the wallet signs it twice, so the
 * engine can check it signs the same way every time, keys are derived in this page and the pool is scanned.
 * The signing itself runs in the same dialog every other "sign to open" prompt uses.
 */
export function PrivateGate({ onConnect }: { onConnect: () => void }) {
  const { connected, openLocal, opening } = useSession();
  // Already signed for in this tab: it opens by itself, and pressing only shows how far it is.
  const waiting = opening === 'silent' ? 'Waiting for the network…' : opening && 'Opening…';
  const openSign = useContext(OpenSign);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!openLocal) return;
    import('../private/localPool').then(
      (m) => setNotice(m.KEY_ROOT_NOTICE),
      // The wallet shows the same notice when it asks for the signature.
      () => undefined,
    );
  }, [openLocal]);
  return (
    <div className="gate">
      <h2 className="gate__title">
        <Shield kind="private" size={24} />
        Open your private balance
      </h2>
      <p className="gate__text">
        {connected
          ? 'Your wallet asks you to sign the Moor message once, and it opens your private balance on every network. The first time on this device it asks twice, to check that it signs the same way every time, so your keys can always be rebuilt. No gas, nothing moves.'
          : 'Connect your wallet, then sign to open your private balance.'}
      </p>
      {notice && (
        <ul className="gate__facts">
          <li>Your wallet shows this notice: “{notice}”</li>
        </ul>
      )}
      <ActionButton
        label={connected ? waiting || 'Sign to open' : 'Connect wallet'}
        onClick={connected && openSign ? openSign : onConnect}
        primary
      />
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

type AddressWellProps = {
  id: string;
  label: string;
  /** A (?) next to the label: what this field takes. */
  tip?: ReactNode;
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

/** A recipient panel: label row, the address with a clear button at its end, and a hint once something is typed. */
export function AddressWell({
  id,
  label,
  tip,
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
  return (
    <div className="well well--field xfer" onClick={focusField}>
      <div className="well__top">
        <span className="xfer__label">
          <label className="well__label" htmlFor={id}>
            {label}
          </label>
          {tip && <InfoTip label="Which addresses work here?">{tip}</InfoTip>}
        </span>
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
        {value && (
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
        )}
      </div>
      <Reveal show={!!hint}>
        <Hint id={`${id}-hint`} text={hint} reserve={hints} tone={hintTone} />
      </Reveal>
    </div>
  );
}

/** `id` keys added rows, so removing one animates that row out rather than the last one. */
export type Recipient = { address: string; amount: string; id?: number };
let nextRow = 1;

const rowMotion = {
  initial: { opacity: 0, y: -6 },
  animate: { opacity: 1, y: 0, transition: { default: SPRING.snappy, opacity: tween() } },
  // The one height animation here: a removed row folds shut so the rows under it close the gap with it.
  exit: {
    opacity: 0,
    height: 0,
    marginTop: -8,
    overflow: 'hidden',
    transition: { default: { duration: DURATION.move, ease: EASE_EXIT }, opacity: exitTween() },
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
      <Reveal show={on}>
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
                  placeholder={`0 ${plainSymbol(to)}`}
                  autoComplete="off"
                  aria-label={`Amount of ${plainSymbol(to)} for address ${i + 1}`}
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
            Onchain, only the swap shows. Who gets the {plainSymbol(to)} and how much stays private.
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
  const relay = useRelay();
  const run = useInlineRun();
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState('');
  useChainReset((c) => {
    setToken(stableFor(c));
    setAmount('');
    setTo('');
  });

  const value = parseFloat(amount) || 0;
  const balance = privateBalance[token] ?? 0;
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
  // Checksummed, so the details, the toast and the withdrawal all show the address exactly as it is sent.
  const wallet = walletValid ? getAddress(typedWallet) : typedWallet;
  const moorValid = moorAddressCheck(chain)(moor);
  const validTo = kind === 'moor' ? moorValid : kind === 'evm' ? walletValid : false;
  // A send that stays inside Moor is free; paying a 0x wallet leaves private and is charged as a withdrawal,
  // taken out of the amount sent.
  const feeRate = kind === 'evm' ? FEE.withdraw : 0;
  const fee = value * feeRate;
  const native = relay.native;
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  const pricing = useFeePricing(relayFee, token);
  // Planned as the form changes, with the relay terms: more than two notes means merges first, each with its own
  // relayer fee. A payment to a wallet pays it out of the amount; a private one from an ETH note while there is one.
  let merge: LocalPlan | null = null;
  let planned: PlanProblem | null = null;
  if (local.pool && value > 0 && value <= balance) {
    try {
      merge =
        kind === 'evm'
          ? local.pool.planWithdraw(localToken(token), amount, relayFee)
          : local.pool.planSend(localToken(token), amount, relayFee);
    } catch (e) {
      planned = planProblem(e, 'Can’t send this amount');
    }
  }
  const transactions = (merge?.merges ?? 0) + 1;
  const ownFee = merge?.ownFee ?? null;
  const received = value - fee - (ownFee?.fromPaid ?? 0);
  const own = ownFee && { fee: ownFee, token, plannedFee: relayFee };
  const relayerFees = relayerPart(relay, transactions, own);
  // What a private note of the native coin still has to pay.
  const relayFees = ownFee ? 0 : swapRelayFees(relayFee, transactions);
  const depositFirst = useDepositFirst()(token);
  const depositForFees = useDepositForFees()(relayFees);
  const maxSend =
    local.pool?.spendable(kind === 'evm' ? 'withdraw' : 'send', token, relayFee) ?? balance;
  const fromWallet = relay.relay !== 'network';
  const walletWarning = walletChoice(relay, walletShort)?.warning;

  let label = fromWallet ? 'Send' : kind === 'evm' ? 'Send to wallet' : 'Send privately';
  let disabled = false;
  if (!value) {
    label = 'Enter an amount';
    disabled = true;
  } else if (value > balance) {
    label = `Deposit ${plainSymbol(token)} first`;
    disabled = !depositFirst;
  } else if (pricing) {
    label = 'Getting the relayer fee…';
    disabled = true;
  } else if (planned) {
    label = planned.label;
    disabled = !(planned.deposit && depositForFees);
  } else if (token === native && value + relayFees > balance + 1e-12) {
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
    disabled = true;
  } else if (relayFees > (privateBalance[native] ?? 0) + 1e-12) {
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

  const send = () => {
    // Fixed at the press, so the relayer that sends it is the one whose fee the details showed.
    const drawn = drawRelay(relay);
    const sentTo = shortTo;
    const fees = {
      moorFee: paid(fee, token),
      ...relayerFeeFacts(drawn, relayerPart(drawn, transactions, own)),
    };
    const row: NewActivity = {
      scope: 'private',
      kind: 'Send',
      title: `To ${sentTo}`,
      amount: `−${fmt(value)} ${token}`,
      status: 'Completed',
      from: PRIVATE_BALANCE,
      to: kind === 'evm' ? wallet : moor,
      ...fees,
    };
    // A private send shows in History from the engine's sent history, which gets its facts; a payout to a wallet, or
    // a send the engine counts as change, is recorded here.
    const entry: NewActivity | EngineEntry =
      kind === 'evm' ? row : { engine: (pool) => pool.sent()[0]?.id, facts: fees, fallback: row };
    run.start(
      async (progress) => {
        let arrived = received;
        await local.run(async (pool) => {
          const done =
            kind === 'evm'
              ? await pool.withdraw(
                  wallet,
                  localToken(token),
                  amount,
                  progress,
                  local.relayFor(drawn),
                )
              : await pool.send(moor, localToken(token), amount, progress, local.relayFor(drawn));
          arrived = done.received ?? arrived;
          return done;
        }, entry);
        return `Sent ${resultAmount(arrived)} ${token} ${kind === 'evm' ? '' : 'privately '}to ${sentTo}.`;
      },
      {
        onDone: () => {
          setAmount('');
          setTo('');
        },
      },
    );
  };

  return (
    <>
      <Well
        label="Send"
        held="private"
        token={token}
        onToken={setToken}
        amount={amount}
        onAmount={(v) => {
          setAmount(v);
          run.reset();
        }}
        usdValue={usdOf(value, token)}
        balance={connected ? balance : undefined}
        spendable={maxSend}
      />

      <AddressWell
        id="send-to"
        label="To"
        tip={`A Moor address (${prefix}…) keeps it private. A 0x wallet receives it in public.`}
        aside={
          <Pop show={kind !== null} className="kind-row">
            {kind === 'evm' ? (
              <span className="kind kind--public">
                <WalletBold size={16} />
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
        onChange={(v) => {
          setTo(v);
          run.reset();
        }}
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

      <Reveal show={value > 0}>
        <TradeSummary
          lead={
            <>
              They get <TokenAmount amount={Math.max(received, 0)} token={token} />
            </>
          }
          fee={feeSummary([{ amount: fee, token }, relayerFees], {
            pending: !!relay.noPool,
            upTo: relay.auto && !relay.order && relay.feeFrom < relayFee,
          })}
        >
          <Details
            rows={[
              {
                key: 'moor',
                label: kind === 'evm' ? `Moor fee (${feePct(FEE.withdraw)})` : 'Moor fee',
                value: kind === 'evm' ? <FeeCell amount={fee} token={token} /> : 'None',
              },
              relayerRow(relay, relayerFees),
              extra > 0 && {
                key: 'txs',
                label: (
                  <Term
                    tip={`Your balance is in ${merge?.notes} notes, so ${extra === 1 ? 'one transaction combines them' : `${extra} transactions combine them`} before it sends.${relay.relay === 'network' ? ' Each one pays its own relayer fee.' : ''}`}
                  >
                    Transactions
                  </Term>
                ),
                value: extra + 1,
              },
              !!merge?.mixesLabels && {
                key: 'mix',
                label: <Term tip={TIPS.mixedDeposits}>Deposit history</Term>,
                value: 'More than one deposit',
              },
              visibleRow(
                kind === 'evm' ? 'Public' : kind === 'moor' ? 'Private' : 'Mixed',
                (kind === 'evm'
                  ? 'The receiving wallet, the token and the amount are public, like any withdrawal from the pool.'
                  : kind === 'moor'
                    ? ownFee
                      ? 'The amount and recipient stay private. The token shows, because a little of it is sold for the relayer fee.'
                      : 'The amount, token and recipient stay private. Onchain, only the transfer itself shows.'
                    : 'To a Moor address, the amount, token and recipient stay private; onchain, only the transfer itself shows. To a 0x wallet, the wallet, token and amount are public.') +
                  senderNote(relay.relay),
              ),
            ]}
          />
        </TradeSummary>
      </Reveal>
      {/* No relayer can take it: this changes who shows as the sender, so it stays in view above the button. */}
      <WalletWarning text={value > 0 && run.phase === 'idle' ? walletWarning : null} />

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        run={run}
        onClick={(value > balance && depositFirst) || (planned?.deposit && depositForFees) || send}
      />
      <Reveal show={!!planned?.note && !pricing && run.phase !== 'running'}>
        <p className="rate__note rate__note--warn" role="status">
          {planned?.note}
        </p>
      </Reveal>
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
