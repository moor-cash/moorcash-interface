import { CloseCircleBold, CloseLinear, UserCircleBold } from '../components/icons';
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import {
  chainOf,
  fmt,
  usdOf,
  type Symbol,
  poolAction,
  paid,
  PRIVATE_BALANCE,
  shortAmount,
} from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { shortMoor } from '../lib/address';
import { recipientHints, useRecipient } from '../lib/recipient';
import { usernamesOn } from '../lib/usernames';
import { OlderPayments } from './OlderPayments';
import { useMask, useSession, type NewActivity } from '../lib/session';
import type { OpeningStep } from '../private/localPool';
import { useChainReset } from '../lib/useChainReset';
import { InfoTip, Term } from '../components/InfoTip';
import { ActionButton, Details, TradeSummary, WalletWarning } from './parts';
import { useInlineRun } from './inlineRun';
import { relayerRow, useDepositFirst, useDepositForFees, visibleRow } from './rows';
import { TIPS } from './tips';
import { AnimatePresence, m } from 'motion/react';
import { DURATION, EASE_EXIT, SPRING, exitTween, tween } from '../lib/motion';
import { Pop, Reveal } from '../components/Presence';
import { Well } from '../components/Well';
import { Shield } from '../components/Shield';
import {
  feeSummary,
  relayerPart,
  senderNote,
  useFeePricing,
  useRelay,
  missingFeeNote,
} from './privacy';
import {
  localToken,
  moorAddressCheck,
  moorPrefix,
  relayerFeeFacts,
  useLocalAction,
  useProvingFiles,
  type EngineEntry,
} from '../lib/localAction';
import { useProofAhead } from './proofAhead';
import { OpenSign } from './connect';
import { FeeIncrease } from '../components/FeeIncrease';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import type { LocalPlan } from '../private/localPool';
import { swapRelayFees } from '../lib/split';
import { TokenAmount } from '../components/figures/TokenAmount';

const stepLabel = (step: OpeningStep | null | undefined) => {
  if (step === 'silent') return 'Waiting for the network…';
  return step === 'checking' ? 'Checking your balance…' : 'Opening…';
};

/** The largest holdings a line names; the rest are counted. */
const SEEN_NAMED = 3;

/** What the private balance held when it was last read, under a card that waits for the new reading. */
function LastSeen() {
  const { seenByChain, chain } = useSession();
  const mask = useMask();
  const held = Object.entries(seenByChain?.[chain] ?? {})
    .filter(([, amount]) => amount > 0)
    .sort(([a, x], [b, y]) => (usdOf(y, b) ?? 0) - (usdOf(x, a) ?? 0));
  if (!held.length) return null;
  const named = held
    .slice(0, SEEN_NAMED)
    .map(([token, amount]) => `${shortAmount(amount)} ${plainSymbol(token)}`)
    .join(', ');
  const more = held.length > SEEN_NAMED ? ` and ${held.length - SEEN_NAMED} more` : '';
  return (
    <p className="rate__note" role="status">
      Last private balance: {mask(named + more)}. Updating…
    </p>
  );
}

/**
 * The outline of a form while the balance signed for before opens by itself. Pressing the button shows how far it is.
 */
export function FormWaiting({ onConnect }: { onConnect: () => void }) {
  const { connected, opening } = useSession();
  const openSign = useContext(OpenSign);
  return (
    <>
      <div className="well form-wait" aria-hidden="true">
        <div className="well__top">
          <span className="skel skel--sm" />
        </div>
        <div className="well__main">
          <span className="skel form-wait__num" />
          <span className="skel form-wait__token" />
        </div>
        <div className="well__foot">
          <span className="skel skel--sm" />
          <span className="skel skel--sm" />
        </div>
      </div>
      <ActionButton
        label={stepLabel(opening)}
        onClick={connected && openSign ? openSign : onConnect}
      />
      <LastSeen />
    </>
  );
}

/**
 * Shown until the connected wallet has signed the Moor key message: keys are derived in this page and the pool is
 * scanned.
 * The signing itself runs in the same dialog every other "sign to open" prompt uses.
 */
export function PrivateGate({ onConnect }: { onConnect: () => void }) {
  const { connected, openLocal, opening, reopening } = useSession();
  // Already signed for in this browser: it opens by itself, and pressing only shows how far it is.
  const waiting = (opening || reopening) && stepLabel(opening);
  const openSign = useContext(OpenSign);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!openLocal) return;
    import('../private/localPool').then(
      // Without its first line, the title.
      (m) => setNotice(m.KEY_ROOT_MESSAGE.split('\n\n').slice(1).join(' ')),
      // The wallet shows the same text when it asks for the signature.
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
          ? 'Your wallet asks you to sign the Moor message once, and it opens your private balance on every network. No gas, nothing moves.'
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
      <LastSeen />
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

type AddressInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  /** Both ends of a complete address, shown while it is not being edited. */
  short?: string | undefined;
  ref?: Ref<HTMLInputElement>;
};

/** An address field that folds a complete address into its short form, at once when it is pasted. */
function AddressInput({ value, onChange, short, className, ref, ...rest }: AddressInputProps) {
  const [editing, setEditing] = useState(false);
  const folded = !editing && !!short;
  return (
    <span className={folded ? 'addr is-folded' : 'addr'}>
      <input
        {...rest}
        ref={ref}
        className={className}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        value={value}
        onChange={(e) => {
          // Pasted, or filled in from outside: nobody is typing in it.
          const { inputType } = e.nativeEvent as InputEvent;
          setEditing(e.target === document.activeElement && inputType !== 'insertFromPaste');
          onChange(e.target.value);
        }}
        onFocus={() => setEditing(true)}
        onClick={() => setEditing(true)}
        onKeyDown={(e) => {
          // The caret is about to move through the text, so the text has to be there.
          if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) setEditing(true);
        }}
        onBlur={() => setEditing(false)}
      />
      {folded && (
        <span className="addr__short" aria-hidden="true">
          {short}
        </span>
      )}
    </span>
  );
}

/** Says whose address it is, when it carries a username. */
function SendingTo({ id, name }: { id: string; name: string | null | undefined }) {
  return (
    <p id={id} className="sending-to" role="status">
      {name && (
        <>
          <UserCircleBold size={16} aria-hidden="true" />
          <span>
            You’re sending to <b>@{name}</b>
          </span>
        </>
      )}
    </p>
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
  /** What is typed can never become right, so it shows as wrong at once, not when the user moves on. */
  refused?: boolean;
  /** Shown only once something is typed; empty for none. */
  hint: string;
  /** Every hint this field can show, so its line keeps one height. */
  hints: readonly string[];
  hintTone?: 'error' | undefined;
  /** A short form of a complete address ("0xf39F…2266 · You"), shown while the field is not being edited. */
  display?: string | undefined;
  /** The username the address carries, named right under the box. */
  person?: string | null | undefined;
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
  refused = false,
  hint,
  hints,
  hintTone,
  display,
  person,
}: AddressWellProps) {
  const input = useRef<HTMLInputElement>(null);
  // The whole panel is the field's hit area, like the amount panel; controls inside keep their own clicks.
  const focusField = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button, a, input, label')) return;
    input.current?.focus();
  };
  return (
    <div className="xfer-tray" data-open={!!person || undefined}>
      <div
        className="well well--field xfer"
        data-refused={refused || undefined}
        onClick={focusField}
      >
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
          <AddressInput
            ref={input}
            id={id}
            name={id}
            className="field xfer-field__input"
            placeholder={placeholder}
            value={value}
            onChange={onChange}
            short={display}
            aria-invalid={invalid}
            aria-describedby={
              [person && `${id}-person`, hint && `${id}-hint`].filter(Boolean).join(' ') ||
              undefined
            }
          />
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
      <Reveal show={!!person}>
        <SendingTo id={`${id}-person`} name={person} />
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

/** The address is one the payment can go to, and the person has settled any doubt about whose it is. */
export type Payee = { ok: boolean; name: string | null };

/** One recipient of a swap: the address, its amount, and under them what to check about the address. */
function PayeeRow({
  n,
  row,
  setRow,
  symbol,
  placeholder,
  isValid,
  onChecked,
  onRemove,
}: {
  n: number;
  row: Recipient;
  setRow: (patch: Partial<Recipient>) => void;
  symbol: string;
  placeholder: string;
  isValid: (address: string) => boolean;
  onChecked: (address: string, payee: Payee) => void;
  /** Absent while it is the only row. */
  onRemove: (() => void) | undefined;
}) {
  const typed = row.address.trim();
  const whole = isValid(typed);
  const check = useRecipient(whole ? typed : null);
  const [vouched, setVouched] = useState('');
  const name = check?.name ?? null;
  const unsure = !!check?.clash && vouched !== typed;
  const ok = whole && !check?.wrong && !check?.waiting && !unsure;
  useEffect(() => {
    if (typed) onChecked(typed, { ok, name });
  }, [typed, ok, name, onChecked]);
  const wrong = !!typed && (!whole || !!check?.wrong);
  return (
    <>
      <AddressInput
        className="field"
        name={`fanout-address-${n}`}
        placeholder={placeholder}
        aria-label={`Moor address ${n}`}
        aria-invalid={wrong}
        aria-describedby={name || check?.hint ? `fanout-name-${n} fanout-check-${n}` : undefined}
        value={row.address}
        onChange={(address) => setRow({ address })}
        short={whole && !wrong ? shortMoor(typed) : undefined}
      />
      <input
        className="field fanout__amt"
        name={`fanout-amount-${n}`}
        inputMode="decimal"
        placeholder={`0 ${symbol}`}
        autoComplete="off"
        aria-label={`Amount of ${symbol} for address ${n}`}
        value={row.amount}
        onChange={(e) => {
          const v = e.target.value.replace(',', '.');
          if (/^\d*\.?\d*$/.test(v)) setRow({ amount: v });
        }}
      />
      <Pop show={!!onRemove} className="fanout__xwrap">
        <button
          type="button"
          className="fanout__x"
          aria-label={`Remove address ${n}`}
          onClick={onRemove}
        >
          <CloseLinear size={16} />
        </button>
      </Pop>
      {check && (name || check.hint) && (
        <div className="fanout__who" data-tone={check.tone}>
          <SendingTo id={`fanout-name-${n}`} name={name} />
          {check.hint && (
            <p id={`fanout-check-${n}`} className="fanout__hint" role="status">
              {check.hint}
            </p>
          )}
          {check.clash && <Vouch on={!unsure} onChange={(on) => setVouched(on ? typed : '')} />}
        </div>
      )}
    </>
  );
}

/** The person's word that an address is the right one, where Moor sees a reason to doubt it. */
function Vouch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="vouch">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />I asked
      them. This is their address.
    </label>
  );
}

type FanoutProps = {
  on: boolean;
  onToggle: (on: boolean) => void;
  to: Symbol;
  recipients: Recipient[];
  setRecipients: (update: (list: Recipient[]) => Recipient[]) => void;
  placeholder: string;
  isValid: (address: string) => boolean;
  onChecked: (address: string, payee: Payee) => void;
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
  onChecked,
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
                <PayeeRow
                  n={i + 1}
                  row={r}
                  setRow={(patch) => setRow(i, patch)}
                  symbol={plainSymbol(to)}
                  placeholder={placeholder}
                  isValid={isValid}
                  onChecked={onChecked}
                  onRemove={
                    recipients.length > 1
                      ? () => setRecipients((list) => list.filter((_, k) => k !== i))
                      : undefined
                  }
                />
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
        </div>
      </Reveal>
    </div>
  );
}

export function PrivateSend() {
  const { privateBalance, chain, walletShort, connected, keepPaidName } = useSession();
  const local = useLocalAction();
  const prefix = moorPrefix(chain);
  const hints = {
    wrong: `A Moor address starts with ${prefix} and looks complete.`,
    valid: 'Private. Who got it and how much stay hidden.',
    wallet: 'Moor addresses only. Use Withdraw for a wallet.',
  };
  const [token, setToken] = useState<Symbol>(chainOf(chain).native);
  const relay = useRelay();
  const run = useInlineRun();
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState('');
  // The plan of the send on its way: its notes are taken, and planning over the rest would show other figures.
  const [sending, setSending] = useState<LocalPlan | null>(null);
  useChainReset((c) => {
    setToken(chainOf(c).native);
    setAmount('');
    setTo('');
    setSending(null);
  });

  const value = parseFloat(amount) || 0;
  useProvingFiles(local.pool, value);
  const balance = privateBalance[token] ?? 0;
  const typed = to.trim();
  // A wallet can only be paid in public, and Withdraw is the one place that does it.
  const isWallet = /^0x/i.test(typed);
  const looksWhole = moorAddressCheck(chain)(typed);
  const check = useRecipient(looksWhole ? typed : null);
  const validTo = looksWhole && !check?.wrong;
  // Which address the person said they checked, so pasting another one asks again.
  const [vouched, setVouched] = useState('');
  const unsure = !!check?.clash && vouched !== typed;
  const person = check?.name ?? null;
  const native = relay.native;
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  const pricing = useFeePricing(relayFee, token);
  // Planned as the form changes, with the relay terms: more than two notes means merges first, each with its own
  // relayer fee, paid from an ETH note while there is one.
  let merge: LocalPlan | null = sending;
  let planned: PlanProblem | null = null;
  if (!sending && local.pool && value > 0 && value <= balance) {
    try {
      merge = local.pool.planSend(localToken(token), amount, relayFee);
    } catch (e) {
      planned = planProblem(e, 'Can’t send this amount');
    }
  }
  const transactions = (merge?.merges ?? 0) + 1;
  const ownFee = merge?.ownFee ?? null;
  const received = value - (ownFee?.fromPaid ?? 0);
  const own = ownFee && { fee: ownFee, token, plannedFee: relayFee };
  const relayerFees = relayerPart(relay, transactions, own);
  // What a private note of the native coin still has to pay.
  const relayFees = ownFee ? 0 : swapRelayFees(relayFee, transactions);
  const depositFirst = useDepositFirst()(token);
  const depositForFees = useDepositForFees()(relayFees);
  const maxSend = local.pool?.spendable('send', token, relayFee) ?? balance;
  const fromWallet = relay.relay !== 'network';
  const walletWarning = missingFeeNote(relay, walletShort);

  let label = fromWallet ? 'Send' : 'Send privately';
  let disabled = false;
  if (isWallet) {
    label = 'Enter a Moor address';
    disabled = true;
  } else if (!value) {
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
    label = 'Check the Moor address';
    disabled = true;
  } else if (check?.waiting) {
    label = 'Checking the address…';
    disabled = true;
  } else if (unsure) {
    label = 'Check who gets it first';
    disabled = true;
  } else if (received <= 0) {
    label = 'Fees are more than the amount';
    disabled = true;
  }

  const action = poolAction(usePoolLive(), label, disabled);
  const shortTo = `${typed.slice(0, 9)}…${typed.slice(-4)}`;
  const extra = merge?.merges ?? 0;

  const drawTerms = useProofAhead(
    local,
    relay,
    !disabled && !planned && value <= balance && extra === 0
      ? { kind: 'send', to: typed, token, amount }
      : null,
    run.phase === 'running',
  );

  const send = () => {
    const drawn = drawTerms();
    const sentTo = person ? `@${person}` : shortTo;
    const fees = {
      moorFee: paid(0, token),
      ...relayerFeeFacts(drawn, relayerPart(drawn, transactions, own)),
    };
    const row: NewActivity = {
      scope: 'private',
      kind: 'Send',
      title: `To ${shortTo}`,
      amount: `−${fmt(value)} ${token}`,
      status: 'Completed',
      from: PRIVATE_BALANCE,
      to: typed,
      ...fees,
    };
    // History takes it from the engine's sent list, which gets its facts; a send the engine counts as change is
    // recorded here.
    const entry: EngineEntry = {
      engine: (pool) => pool.sent()[0]?.id,
      facts: fees,
      fallback: row,
    };
    setSending(merge);
    run.start(
      async (progress) => {
        let arrived = received;
        try {
          await local.run(async (pool) => {
            const done = await pool.send(
              typed,
              localToken(token),
              amount,
              progress,
              local.relayFor(drawn),
            );
            arrived = done.received ?? arrived;
            if (person) keepPaidName(pool, typed, person);
            return done;
          }, entry);
        } finally {
          setSending(null);
        }
        return `Sent ${shortAmount(arrived)} ${token} privately to ${sentTo}.`;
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
        tip={`A Moor address, which starts with ${prefix}. The payment stays inside the pool. To pay a 0x wallet, use Withdraw.`}
        placeholder={`${prefix}…`}
        value={to}
        onChange={(v) => {
          setTo(v);
          run.reset();
        }}
        display={validTo ? shortTo : undefined}
        person={person}
        invalid={!!typed && !validTo}
        refused={isWallet || !!check?.clash}
        hint={
          !typed
            ? ''
            : isWallet
              ? hints.wallet
              : (check?.hint ?? (validTo ? hints.valid : hints.wrong))
        }
        hints={
          usernamesOn()
            ? [hints.wrong, hints.wallet, ...recipientHints(chainOf(chain).name)]
            : Object.values(hints)
        }
        hintTone={typed && !validTo ? 'error' : check?.tone}
      />

      <Reveal show={!!check?.clash}>
        <Vouch on={!unsure} onChange={(on) => setVouched(on ? typed : '')} />
      </Reveal>

      <Reveal show={value > 0 && !isWallet}>
        <TradeSummary
          lead={
            <span className="payout">
              <span className="payout__who">
                {person ? `@${person}` : validTo ? `${prefix}…${typed.slice(-4)}` : 'They'}
              </span>
              <span className="payout__sum">
                {' will receive '}
                <TokenAmount amount={Math.max(received, 0)} token={token} />
              </span>
            </span>
          }
          fee={feeSummary([relayerFees], {
            pending: !!relay.noPool,
            upTo: relay.auto && !relay.order && relay.feeFrom < relayFee,
          })}
        >
          <Details
            rows={[
              { key: 'moor', label: 'Moor fee', value: 'None' },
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
                'Private',
                (ownFee
                  ? 'The amount and recipient stay private. The token shows, because a little of it is sold for the relayer fee.'
                  : 'The amount, token and recipient stay private. Onchain, only the transfer itself shows.') +
                  senderNote(relay.relay),
              ),
            ]}
          />
        </TradeSummary>
      </Reveal>
      {/* No relayer can take it: this changes who shows as the sender, so it stays in view above the button. */}
      <WalletWarning text={value > 0 && !isWallet && run.phase === 'idle' ? walletWarning : null} />

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        run={run}
        onClick={(value > balance && depositFirst) || (planned?.deposit && depositForFees) || send}
      />
      <OlderPayments />
      <Reveal show={!!planned?.note && !isWallet && !pricing && run.phase !== 'running'}>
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
