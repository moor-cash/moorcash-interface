import {
  ArrowLeftLinear,
  ArrowRightUpLinear,
  CheckCircleLinear,
  CheckLinear,
  CloseLinear,
  CopyLinear,
  HandMoneyBold,
  type Icon,
} from './icons';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { DURATION, EASE_OUT } from '../lib/motion';
import { useDialogFocus, useExit, useFlash } from '../lib/hooks';
import {
  chainOf,
  COMING_SOON,
  decimalsOf,
  FEE,
  feePct,
  floorTo,
  nativeNudge,
  poolAction,
  priceOf,
  stableFor,
  fmt,
  toInput,
  tokensFor,
  usdOf,
  usdText,
  type Activity,
  type Symbol,
} from '../lib/market';
import { useMask, useSession } from '../lib/session';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { usePoolLive } from '../lib/pool';
import { shortMoor } from '../lib/address';
import { Review } from './Review';
import { RunMark } from './RunMark';
import { Term } from './InfoTip';
import { MetaMaskMark, TokenIcon } from './Logos';
import { TokenSelect } from './TokenSelect';
import { PublicMark, Shield } from './Shield';
import { IconChip, type Hue } from './IconChip';
import { NAV_GLYPHS } from './navItems';
import { Reveal } from './Presence';
import { localToken, useLocalAction } from '../lib/localAction';
import { resultAmount } from '../swap/inlineRun';
import { TestAccounts } from '../dev/DevWallet';

// Focusing an input on open would pop the on-screen keyboard over the drawer on touch devices.
const finePointer = () => window.matchMedia('(pointer: fine)').matches;

/** Right-hand drawer with a scrim; Escape or a click outside closes it. */
export function Drawer({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const [leaving, leave] = useExit(onClose);
  useDialogFocus(panel);
  useEffect(() => {
    // A sheet or menu on top takes the Escape press first; the drawer closes only when it is the top layer.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.sheet, [data-overlay]')) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="drawer"
      role="presentation"
      data-leaving={leaving || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) leave();
      }}
    >
      <aside
        className="drawer__panel"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="drawer__head">
          <h2>{title}</h2>
          <button
            type="button"
            className="drawer__close"
            aria-label="Close"
            onClick={leave}
            autoFocus
          >
            <CloseLinear size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="drawer__body">{children}</div>
      </aside>
    </div>
  );
}

/** The wallet panel only moves funds in; taking them out is the Withdraw tab. */
type Direction = 'toPrivate';

function Holdings({
  balances,
  loading = false,
}: {
  balances: Record<Symbol, number>;
  loading?: boolean;
}) {
  const { chain } = useSession();
  const tokens = tokensFor(chain);
  const mask = useMask();
  // Unknown while any held token has no live price, rather than a total that silently leaves it out.
  const values = tokens.map((t) =>
    balances[t.symbol] > 0 ? usdOf(balances[t.symbol], t.symbol) : 0,
  );
  const total = values.some((v) => v === null)
    ? null
    : values.reduce<number>((s, v) => s + (v ?? 0), 0);
  // Only figures that changed since the panel opened get the bump, so opening the drawer stays still.
  const [first] = useState(balances);
  const moved = (s: Symbol) => balances[s] !== first[s];
  const anyMoved = tokens.some((t) => moved(t.symbol));
  // Held tokens lead and empty ones sink, in the network's own order, so the list never reshuffles by price.
  const ordered = loading
    ? tokens
    : [
        ...tokens.filter((t) => balances[t.symbol] > 0),
        ...tokens.filter((t) => !(balances[t.symbol] > 0)),
      ];
  return (
    <>
      {/* Keyed on the value, so each new figure remounts and plays its bump once. */}
      <p className="hold__total">
        {loading ? (
          <span className="skel skel--lg" aria-label="Loading" />
        ) : (
          <span className={anyMoved ? 'tick' : undefined} key={total?.toFixed(2) ?? 'none'}>
            {mask(usdText(total))}
          </span>
        )}
      </p>
      <ul className="hold" aria-busy={loading || undefined}>
        {ordered.map((t) => (
          <li key={t.symbol} data-empty={(!loading && !(balances[t.symbol] > 0)) || undefined}>
            <div className="hold__row">
              <TokenIcon symbol={t.symbol} size={40} />
              <span className="hold__name">
                <b>{t.symbol}</b>
                <span>{t.name}</span>
              </span>
              {loading ? (
                <span className="hold__amt">
                  <span className="skel" />
                  <span className="skel skel--sm" />
                </span>
              ) : (
                <span className="hold__amt">
                  <b className={moved(t.symbol) ? 'tick' : undefined} key={balances[t.symbol]}>
                    {mask(fmt(balances[t.symbol]))}
                  </b>
                  <span>{mask(usdText(usdOf(balances[t.symbol], t.symbol)))}</span>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Opens the move-in form below; a second press closes it. */
function MoveInButton({
  open,
  onOpen,
  disabled,
}: {
  open: boolean;
  onOpen: (d: Direction | null) => void;
  disabled: boolean;
}) {
  return (
    <div className="split split--one">
      <button
        type="button"
        className="split__btn"
        aria-pressed={open}
        disabled={disabled}
        onClick={() => onOpen(open ? null : 'toPrivate')}
      >
        <Shield kind="private" size={20} />
        Move to private
      </button>
    </div>
  );
}

/** Moves a token from the connected wallet into the private balance. Public onchain; the fee comes out of the amount. */
function MoveInForm({ onDone }: { onDone: (message: string) => void }) {
  const { publicBalance, privateBalance, walletShort, walletAddress, chain, settings } =
    useSession();
  const [symbol, setSymbol] = useState<Symbol>(stableFor(chain));
  const sanctions = sanctionsBlock(
    useSanctions(chain, walletAddress, settings.rpc || undefined),
    'wallet',
  );
  const available = publicBalance[symbol];
  const [amount, setAmount] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const local = useLocalAction();
  const value = parseFloat(amount) || 0;
  const moorFee = value * FEE.deposit;
  const arrives = value - moorFee;
  const native = chainOf(chain).native;
  const nudge = nativeNudge({
    depositing: symbol,
    native,
    relay: settings.relay,
    privateNative: privateBalance[native],
    walletNative: publicBalance[native],
    price: priceOf(native),
  });

  let label = 'Move to private';
  let disabled = false;
  if (!value) {
    label = 'Enter an amount';
    disabled = true;
  } else if (value > available) {
    label = 'Insufficient balance';
    disabled = true;
  } else if (sanctions) {
    label = sanctions;
    disabled = true;
  }

  // Prove, send, then read the balances back.
  const submit = (progress: (note: string) => void) =>
    local.run((pool) => pool.deposit(localToken(symbol), amount, progress), {
      scope: 'public',
      kind: 'Deposit',
      title: 'Into private balance',
      amount: `+${fmt(arrives)} ${symbol}`,
      status: 'Completed',
    });
  const doneText = `${resultAmount(arrives)} ${symbol} is now in your private balance.`;
  const action = poolAction(usePoolLive(), disabled ? label : 'Review', disabled);

  return (
    <div className="move">
      <p className="move__route">
        <Shield kind="public" size={16} />
        Wallet
        <span className="move__arrow" aria-hidden="true">
          →
        </span>
        <Shield kind="private" size={16} />
        Private balance
      </p>
      <div className="move__amount">
        <input
          className="field"
          inputMode="decimal"
          placeholder="0"
          name="move-amount"
          autoComplete="off"
          aria-label={`Amount of ${symbol} to move`}
          autoFocus={finePointer()}
          value={amount}
          onChange={(e) => {
            const v = e.target.value.replace(',', '.');
            if (/^\d*\.?\d*$/.test(v)) setAmount(v);
          }}
        />
        <TokenSelect
          value={symbol}
          onChange={(s) => {
            setSymbol(s);
            setAmount('');
          }}
          label="Token to move"
        />
      </div>
      <div className="move__avail">
        <span>
          Available: {fmt(available)} {symbol}
        </span>
        <button
          type="button"
          className="chip"
          disabled={!available}
          onClick={() => setAmount(String(available))}
        >
          Max
        </button>
      </div>
      <dl className="costs">
        <div>
          <dt>Moor fee</dt>
          <dd>{feePct(FEE.deposit)} of the amount</dd>
        </div>
        {value > 0 && (
          <div>
            <dt>Arrives</dt>
            <dd>
              {fmt(arrives)} {symbol}
            </dd>
          </div>
        )}
        <div>
          <dt>Network gas</dt>
          <dd>Estimated in the review</dd>
        </div>
      </dl>
      <Reveal show={nudge !== null} gap={10}>
        <p className="move__note move__nudge">
          Relayer fees are paid in {native} from your private balance. Add a little {native} too, or
          private actions will have to be sent from your wallet, which shows it as the sender.{' '}
          <button
            type="button"
            className="chip"
            onClick={() => {
              setSymbol(native);
              setAmount(toInput(floorTo(nudge ?? 0, decimalsOf(native)), decimalsOf(native)));
            }}
          >
            Move {fmt(floorTo(nudge ?? 0, decimalsOf(native)), decimalsOf(native))} {native}
          </button>
        </p>
      </Reveal>
      <p className="move__note">
        Public onchain: your wallet {walletShort}, {symbol} and the amount.
      </p>
      <button
        type="button"
        className={`act act--sm ${action.disabled ? '' : 'act--primary'}`}
        disabled={action.disabled}
        onClick={() => setReviewing(true)}
      >
        {action.label}
      </button>
      {reviewing && (
        <Review
          title="Review move to private"
          rows={[
            { label: 'From your wallet', value: `${fmt(value)} ${symbol}`, strong: true },
            {
              label: 'Moor fee',
              value: `${fmt(moorFee, decimalsOf(symbol))} ${symbol} (${feePct(FEE.deposit)})`,
            },
            { label: 'Arrives', value: `${fmt(arrives)} ${symbol}`, strong: true },
            { label: 'To', value: 'Your private balance' },
          ]}
          privacy={{
            kind: 'public',
            text: `Moving in is public: your wallet ${walletShort}, ${symbol} and the amount. What you do inside stays private.`,
          }}
          gasUnits={250_000}
          confirmLabel="Move to private"
          doneText={doneText}
          onConfirm={submit}
          onFinished={() => onDone(doneText)}
          onClose={() => setReviewing(false)}
        />
      )}
    </div>
  );
}

export function WalletPanel({
  onClose,
  startWith = null,
}: {
  onClose: () => void;
  /** Opens with this move form already showing. */
  startWith?: Direction | null;
}) {
  const {
    unlocked,
    disconnect,
    publicBalance,
    publicByChain,
    privateBalance,
    chain,
    moorAddress,
    newMoorAddress,
    walletName,
    walletAddress,
    walletShort,
    balanceStatus,
  } = useSession();
  // A copied receiving address counts as handed out, so the next time the panel opens it shows a fresh one.
  const handedOut = useRef(false);
  const rotate = useRef(newMoorAddress);
  useEffect(() => {
    rotate.current = newMoorAddress;
  });
  useEffect(
    () => () => {
      if (handedOut.current) rotate.current();
    },
    [],
  );
  const live = usePoolLive();
  const [moving, setMoving] = useState<Direction | null>(startWith);
  const [done, flashDone] = useFlash('');
  const finish = (message: string) => {
    setMoving(null);
    flashDone(message, 2600);
  };

  return (
    <Drawer title="Wallet" onClose={onClose}>
      <section className="wcard">
        <div className="wcard__row">
          <span className="wcard__badge">
            {walletName === 'MetaMask' ? (
              <MetaMaskMark size={28} />
            ) : (
              <span className="wcard__initial">{walletName.slice(0, 1)}</span>
            )}
          </span>
          <span className="wcard__who">
            <b>{walletName}</b>
            <span>{chainOf(chain).name}</span>
          </span>
          <span className="wcard__state">
            <span className="pill__dot" aria-hidden="true" />
            Connected
          </span>
        </div>
        <div className="wcard__addr">
          <span className="wcard__kind">Wallet address</span>
          <span className="wcard__val">{walletShort}</span>
          <CopyChip what="wallet address" text={walletAddress} />
        </div>
        <div className="wcard__addr">
          <span className="wcard__kind">
            {unlocked ? (
              <Term
                tip={`Your private balance of ${walletShort} on ${chainOf(chain).name}. A new address appears after each copy. They all reach the same balance.`}
                label="About Moor addresses"
              >
                Moor address
              </Term>
            ) : (
              'Moor address'
            )}
          </span>
          {unlocked ? (
            <>
              <span className="wcard__val" title={moorAddress}>
                {shortMoor(moorAddress)}
              </span>
              <span className="wcard__acts">
                <button
                  type="button"
                  className="chip"
                  aria-label="New Moor address"
                  title="New address for the next sender"
                  onClick={newMoorAddress}
                >
                  New
                </button>
                <CopyChip
                  what="Moor address"
                  text={moorAddress}
                  onCopy={() => {
                    handedOut.current = true;
                  }}
                />
              </span>
            </>
          ) : (
            <span className="wcard__val wcard__val--muted">
              {live ? 'Sign to show' : COMING_SOON}
            </span>
          )}
        </div>
        {import.meta.env.DEV && <TestAccounts />}
      </section>

      <MoveInButton open={moving !== null} onOpen={setMoving} disabled={live && !unlocked} />
      <Reveal show={live && !unlocked} gap={24}>
        <p className="wsec__sub">Sign to open your private balance first.</p>
      </Reveal>
      {/* Without a pool the form still shows, so the deposit can be filled in; its button reads Coming soon. */}
      <Reveal show={!!moving && (unlocked || !live)} gap={24}>
        <MoveInForm onDone={finish} />
      </Reveal>
      <Reveal show={!!done && !moving} gap={24}>
        <p className="moved" role="status">
          <CheckCircleLinear className="moved__icon" size={24} />
          {done}
        </p>
      </Reveal>

      <section className="wsec">
        <h3>
          <PublicMark />
          Public wallet
        </h3>
        <Reveal show={balanceStatus === 'loading' || balanceStatus === 'error'}>
          <p className="wsec__sub">
            {balanceStatus === 'error'
              ? `Couldn’t reach ${chainOf(chain).name}.${publicByChain[chain] ? ' Showing the last figures read.' : ' Try again in a moment.'}`
              : `Reading from ${chainOf(chain).name}…`}
          </p>
        </Reveal>
        {(publicByChain[chain] || balanceStatus === 'loading') && (
          <Holdings balances={publicBalance} loading={balanceStatus === 'loading'} />
        )}
      </section>

      <section className="wsec">
        <h3>
          <Shield kind="private" size={16} />
          Private balance
        </h3>
        {!live ? (
          <p className="wsec__sub">
            {COMING_SOON} on {chainOf(chain).name}.
          </p>
        ) : unlocked ? (
          <>
            <p className="wsec__sub">Not visible onchain. Decrypted here with your signature.</p>
            <LocalSync />
            <Holdings balances={privateBalance} />
          </>
        ) : (
          <p className="wsec__sub">Sign on the main screen to see it.</p>
        )}
      </section>

      <button
        type="button"
        className="act act--sm act--quiet"
        onClick={() => {
          disconnect();
          onClose();
        }}
      >
        Disconnect
      </button>
    </Drawer>
  );
}

/** Scans the local pool again, e.g. to pick up a payment sent from another account. */
function LocalSync() {
  const { syncLocal, notify } = useSession();
  const [busy, setBusy] = useState(false);
  const sync = () => {
    setBusy(true);
    syncLocal()
      .then((found) =>
        notify(
          found
            ? `Found ${found} new private note${found > 1 ? 's' : ''}`
            : 'Your private balance is up to date',
        ),
      )
      .catch(() => notify('Couldn’t read the local pool. Is the local chain running?', 'error'))
      .finally(() => setBusy(false));
  };
  return (
    // The label holds its place under the spinner, so the chip keeps its width while it works.
    <button
      type="button"
      className="chip chip--run"
      onClick={sync}
      disabled={busy}
      aria-busy={busy || undefined}
    >
      <span className="chip__label" data-hidden={busy || undefined}>
        Sync
      </span>
      {busy && <RunMark state="running" size={14} />}
    </button>
  );
}

/** A tap-to-copy chip whose label turns to Copied for a moment; both labels share one cell so the width never moves. */
function CopyChip({ what, text, onCopy }: { what: string; text: string; onCopy?: () => void }) {
  const [copied, flash] = useFlash<boolean>(false);
  return (
    <>
      <button
        type="button"
        className="chip copy-chip"
        aria-label={`Copy ${what}`}
        data-copied={copied || undefined}
        onClick={() => {
          void navigator.clipboard?.writeText(text);
          onCopy?.();
          flash(true);
        }}
      >
        <span className="copy-chip__icon" aria-hidden="true">
          <CopyLinear size={16} />
          <CheckLinear size={16} />
        </span>
        <span className="copy-chip__text" aria-hidden="true">
          <span>Copy</span>
          <span>Copied</span>
        </span>
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? `${what} copied` : ''}
      </span>
    </>
  );
}

const KIND_GLYPH: Record<Activity['kind'], { icon: Icon; hue: Hue }> = {
  Deposit: NAV_GLYPHS.deposit,
  Swap: NAV_GLYPHS.swap,
  Send: NAV_GLYPHS.send,
  Withdraw: NAV_GLYPHS.withdraw,
  Receive: { icon: HandMoneyBold, hue: 'blue' },
};

/** Fields the session may add to an entry later; read when present so the detail view can offer them. */
type ActivityExtra = Activity & { time?: number; hash?: string; to?: string };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

/**
 * When an entry happened, or null if it only says "Earlier". Entries carry display text: new ones read "Just now",
 * ones read back from the pool "Dec 17, 3:45 PM" (en-US, no year).
 */
function whenDate(a: ActivityExtra, now: Date): Date | null {
  if (typeof a.time === 'number' && a.time > 0) return new Date(a.time * 1000);
  if (a.when === 'Just now') return now;
  const m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{1,2}):(\d{2})\s*(AM|PM)$/.exec(a.when);
  const month = m ? MONTHS.indexOf(m[1]!) : -1;
  if (!m || month < 0) return null;
  const hour = (Number(m[3]) % 12) + (m[5] === 'PM' ? 12 : 0);
  const d = new Date(now.getFullYear(), month, Number(m[2]), hour, Number(m[4]));
  // Without a year, a date still ahead of today can only be from last year.
  if (d.getTime() - now.getTime() > DAY_MS) d.setFullYear(d.getFullYear() - 1);
  return d;
}

function dayLabel(d: Date | null, now: Date): string {
  if (!d) return 'Earlier';
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

type Dated = { a: ActivityExtra; at: Date | null };

function byDay(items: Activity[]): { label: string; rows: Dated[] }[] {
  const now = new Date();
  const groups = new Map<string, Dated[]>();
  for (const a of items) {
    const at = whenDate(a, now);
    const label = dayLabel(at, now);
    groups.set(label, [...(groups.get(label) ?? []), { a, at }]);
  }
  return [...groups].map(([label, rows]) => ({ label, rows }));
}

/** The row's small print: the time of day under a day heading, or the entry's own text when it has no clock time. */
function timeText({ a, at }: Dated) {
  // "Just now" is only true for a minute; after that a dated entry shows its clock time like the rest.
  if (!at || (a.when === 'Just now' && Date.now() - at.getTime() < 60_000)) return a.when;
  return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

const sign = (amount: string) =>
  amount.startsWith('+') ? 'in' : /^[−-]/.test(amount) ? 'out' : undefined;

function Amount({ a, className }: { a: Activity; className: string }) {
  return (
    <b className={className} data-sign={sign(a.amount)} data-status={a.status.toLowerCase()}>
      {a.amount}
    </b>
  );
}

/** A swap's two tokens, the one sold behind the one bought. */
function PairIcons({ pair, size = 40 }: { pair: [Symbol, Symbol]; size?: number }) {
  const small = Math.round(size * 0.7);
  return (
    <span className="pair-icons" style={{ width: size, height: size }} aria-hidden="true">
      <TokenIcon symbol={pair[0]} size={small} />
      <TokenIcon symbol={pair[1]} size={small} />
    </span>
  );
}

function HistoryEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="hist-empty">
      <IconChip {...NAV_GLYPHS.history} size={40} />
      <p className="empty">{children}</p>
      <p className="hist-empty__sub">
        Your swaps, sends and withdrawals on this network will be listed here.
      </p>
    </div>
  );
}

function HistoryList({
  items,
  onOpen,
  focusId,
}: {
  items: Activity[];
  onOpen: (id: string) => void;
  focusId: string | null;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Coming back from an entry puts focus on the row it was opened from.
  useEffect(() => {
    if (!focusId) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`)
      ?.focus({ preventScroll: true });
  }, [focusId]);

  return (
    <div className="hist" ref={list}>
      {byDay(items).map(({ label, rows }) => (
        <section key={label} className="hist__group" aria-label={label}>
          <h3 className="hist__day">{label}</h3>
          <ol className="hist__list">
            {rows.map((row) => {
              const { a } = row;
              const glyph = KIND_GLYPH[a.kind];
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    className="hist__row"
                    data-id={a.id}
                    onClick={() => onOpen(a.id)}
                  >
                    <span className="hist__icon">
                      {a.pair ? (
                        <PairIcons pair={a.pair} />
                      ) : (
                        <IconChip icon={glyph.icon} hue={glyph.hue} size={40} />
                      )}
                    </span>
                    <span className="hist__main">
                      <b>{a.pair ? `${a.pair[0]} → ${a.pair[1]}` : a.kind}</b>
                      <span>
                        {a.pair ? (a.status === 'Completed' ? timeText(row) : a.status) : a.title}
                      </span>
                    </span>
                    <span className="hist__side">
                      <Amount a={a} className="hist__amt" />
                      {/* A finished entry shows when it happened; one still open or failed shows that instead. */}
                      {a.pair ? null : a.status === 'Completed' ? (
                        <span>{timeText(row)}</span>
                      ) : (
                        <span className={`status status--${a.status.toLowerCase()}`}>
                          {a.status}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

const short = (s: string) => (s.length > 14 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s);

function HistoryDetail({ a, onBack }: { a: ActivityExtra; onBack: () => void }) {
  const glyph = KIND_GLYPH[a.kind];
  return (
    <div
      className="hist-detail"
      onKeyDown={(e) => {
        // Escape steps back to the list first; the drawer's own handler would close everything.
        if (e.key !== 'Escape') return;
        e.nativeEvent.stopImmediatePropagation();
        e.stopPropagation();
        onBack();
      }}
    >
      <button
        type="button"
        className="hist-detail__back"
        aria-label="Back to history"
        onClick={onBack}
        autoFocus
      >
        <ArrowLeftLinear size={20} aria-hidden="true" />
        All activity
      </button>
      <div className="hist-detail__hero">
        {a.pair ? (
          <PairIcons pair={a.pair} size={48} />
        ) : (
          <IconChip icon={glyph.icon} hue={glyph.hue} size={48} />
        )}
        <span className="hist-detail__kind">{a.pair ? `${a.pair[0]} → ${a.pair[1]}` : a.kind}</span>
        <Amount a={a} className="hist-detail__amt" />
        <span className={`status status--${a.status.toLowerCase()}`}>{a.status}</span>
      </div>
      <dl className="hist__detail">
        {a.sold ? (
          <>
            <div>
              <dt>Sold</dt>
              <dd>{a.sold}</dd>
            </div>
            <div>
              <dt>Received</dt>
              <dd>{a.amount.replace(/^\+/, '')}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Details</dt>
            <dd>{a.title}</dd>
          </div>
        )}
        {a.to && (
          <div>
            <dt>Recipient</dt>
            <dd className="hist__copy">
              <span title={a.to}>{short(a.to)}</span>
              <CopyChip what="recipient address" text={a.to} />
            </dd>
          </div>
        )}
        <div>
          <dt>Visibility</dt>
          <dd className="hist__vis">
            <Shield kind={a.scope} size={16} />
            {a.scope === 'private' ? 'Private: not readable onchain' : 'Public onchain'}
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd>{chainOf(a.chain).name}</dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>{a.when}</dd>
        </div>
        {a.hash && (
          <div>
            <dt>Transaction</dt>
            <dd className="hist__copy">
              <span title={a.hash}>{short(a.hash)}</span>
              <CopyChip what="transaction hash" text={a.hash} />
            </dd>
          </div>
        )}
      </dl>
      {a.link && (
        <a
          className="act act--sm act--quiet hist-detail__link"
          href={a.link}
          target="_blank"
          rel="noreferrer"
        >
          View on explorer
          <ArrowRightUpLinear size={16} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

// The list and an entry slide past each other: opening moves left, going back moves right.
const historyViews = {
  enter: (dir: number) => ({ opacity: 0, x: 24 * dir }),
  shown: { opacity: 1, x: 0, transition: { duration: DURATION.med, ease: EASE_OUT } },
  leave: (dir: number) => ({
    opacity: 0,
    x: -24 * dir,
    transition: { duration: DURATION.fast, ease: EASE_OUT },
  }),
};

export function HistoryPanel({ onClose }: { onClose: () => void }) {
  const { connected, unlocked, activity, chain } = useSession();
  const live = usePoolLive();
  const [openId, setOpenId] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const views = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  // Deposits and payouts to a wallet are public onchain but belong to the private balance's story, so all show here.
  const items = activity;
  const opened = items.find((a) => a.id === openId) ?? null;
  const dir = opened ? 1 : -1;

  const scroller = () => views.current?.closest<HTMLElement>('.drawer__body') ?? null;
  const open = (id: string) => {
    const body = scroller();
    listScroll.current = body?.scrollTop ?? 0;
    if (body) body.scrollTop = 0;
    setOpenId(id);
  };
  const back = () => {
    setReturnTo(openId);
    setOpenId(null);
  };
  useLayoutEffect(() => {
    const body = scroller();
    if (!opened && body) body.scrollTop = listScroll.current;
  }, [opened]);

  return (
    <Drawer title="History" onClose={onClose}>
      {!connected ? (
        <HistoryEmpty>Connect your wallet to see your history.</HistoryEmpty>
      ) : live && !unlocked ? (
        <HistoryEmpty>Sign on the main screen to read your history on this device.</HistoryEmpty>
      ) : !live || items.length === 0 ? (
        <HistoryEmpty>No activity on {chainOf(chain).name} yet.</HistoryEmpty>
      ) : (
        <div className="hist-views" ref={views}>
          <AnimatePresence mode="popLayout" initial={false} custom={dir}>
            <m.div
              key={opened ? `entry-${opened.id}` : 'list'}
              custom={dir}
              variants={historyViews}
              initial="enter"
              animate="shown"
              exit="leave"
            >
              {opened ? (
                <HistoryDetail a={opened} onBack={back} />
              ) : (
                <HistoryList items={items} onOpen={open} focusId={returnTo} />
              )}
            </m.div>
          </AnimatePresence>
        </div>
      )}
    </Drawer>
  );
}
