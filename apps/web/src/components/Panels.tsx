import { AllNetworksMark } from './AllNetworksMark';
import { copyText } from '../lib/copy';
import {
  AltArrowDownLinear,
  AltArrowRightLinear,
  ArrowLeftLinear,
  ArrowRightUpLinear,
  CheckCircleLinear,
  CheckLinear,
  ClockCircleBold,
  CloseLinear,
  CopyLinear,
  HandMoneyBold,
  RefreshLinear,
  type Icon,
} from './icons';
import {
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AnimatePresence, m } from 'motion/react';
import { exitTween, POPOVER, SPRING, tween } from '../lib/motion';
import { useListFlip } from '../lib/listFlip';
import { useDialogFocus, useExit, useFlash, usePopover } from '../lib/hooks';
import {
  chainOf,
  COMING_SOON,
  decimalsOf,
  FEE,
  feePct,
  NETWORK_CHOICES,
  depositable,
  floorTo,
  nativeNudge,
  poolAction,
  priceOf,
  stableFor,
  fmt,
  shareText,
  toInput,
  tokensFor,
  paid,
  PRIVATE_BALANCE,
  usdOf,
  usdText,
  symbolOf,
  type Activity,
  type ChainId,
  type PaidAmount,
  type Symbol,
} from '../lib/market';
import { depositedText, scanLags } from '../lib/catchUp';
import { poolChain } from '../lib/poolChains';
import { NETWORKS } from '../lib/onchain';
import { useMask, useSession } from '../lib/session';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { usePoolLive } from '../lib/pool';
import { shortMoor } from '../lib/address';
import { Review } from './Review';
import { Term } from './InfoTip';
import { ChainMark, MetaMaskMark, TokenIcon } from './Logos';
import { TokenSelect } from './TokenSelect';
import { Shield } from './Shield';
import { IconChip, type Hue } from './IconChip';
import type { ChipSize } from './chipSize';
import { NAV_GLYPHS } from './navItems';
import { Reveal, SlideThumb } from './Presence';
import { RollingNumber } from './RollingNumber';
import { localToken, useLocalAction } from '../lib/localAction';
import { resultAmount } from '../swap/inlineRun';
import { TestAccounts } from '../dev/DevWallet';
import { useOpenSign } from '../swap/connect';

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

/** Listed tokens the wallet panel shows with nothing in them, in the network's own order. */
const EMPTY_ROWS = 5;

function Holdings({
  balances,
  loading = false,
  emptyRows = EMPTY_ROWS,
}: {
  balances: Record<Symbol, number>;
  loading?: boolean;
  emptyRows?: number;
}) {
  const { chain } = useSession();
  // Every token held, and the first few listed ones even while empty; the rest would only be a column of zeros.
  const tokens = tokensFor(chain).filter((t, i) => i < emptyRows || (balances[t.symbol] ?? 0) > 0);
  const mask = useMask();
  // Unknown while any held listed token has no live price, rather than a total that silently leaves it out. Tokens
  // MOOR does not list are never priced (ADR-0047) and are left out; each still shows its own amount below.
  const values = tokens.map((t) =>
    (balances[t.symbol] ?? 0) > 0 && !t.custom ? usdOf(balances[t.symbol] ?? 0, t.symbol) : 0,
  );
  const total = values.some((v) => v === null)
    ? null
    : values.reduce<number>((s, v) => s + (v ?? 0), 0);
  // Held tokens lead and empty ones sink, in the network's own order, so the list never reshuffles by price.
  const ordered = loading
    ? tokens
    : [
        ...tokens.filter((t) => (balances[t.symbol] ?? 0) > 0),
        ...tokens.filter((t) => !((balances[t.symbol] ?? 0) > 0)),
      ];
  return (
    <>
      {/* Figures roll to a new value in place, so a balance that lands while the panel is open reads as a change. */}
      <p className="hold__total">
        {loading ? (
          <span className="skel skel--lg" role="img" aria-label="Loading" />
        ) : (
          <RollingNumber value={mask(usdText(total))} />
        )}
      </p>
      <ul className="hold" aria-busy={loading || undefined}>
        {ordered.map((t) => (
          <li
            key={t.symbol}
            data-empty={(!loading && !((balances[t.symbol] ?? 0) > 0)) || undefined}
          >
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
                  <b>
                    <RollingNumber value={mask(fmt(balances[t.symbol] ?? 0))} />
                  </b>
                  <span>
                    <RollingNumber
                      value={mask(usdText(usdOf(balances[t.symbol] ?? 0, t.symbol)))}
                    />
                  </span>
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
  const available = publicBalance[symbol] ?? 0;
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
    feeFromAmount: !!poolChain(chain)?.feeForwarder,
    privateNative: privateBalance[native] ?? 0,
    walletNative: publicBalance[native] ?? 0,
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
      from: walletAddress,
      to: PRIVATE_BALANCE,
      moorFee: paid(moorFee, symbol),
    });
  const doneText = depositedText(`${resultAmount(arrives)} ${symbol}`, chain);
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
          onClick={() =>
            setAmount(shareText(depositable(symbol, available, native), decimalsOf(symbol)))
          }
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
    arriving,
  } = useSession();
  const mask = useMask();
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
  const openSign = useOpenSign();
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
          ) : live ? (
            <>
              <span className="wcard__val wcard__val--soft">Locked</span>
              <span className="wcard__acts">
                <button type="button" className="chip" onClick={openSign}>
                  Sign to show
                </button>
              </span>
            </>
          ) : (
            <span className="wcard__val wcard__val--muted">{COMING_SOON}</span>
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
          Private balance
          {live && unlocked && <LocalSync />}
        </h3>
        {!live ? (
          <p className="wsec__sub">
            {COMING_SOON} on {chainOf(chain).name}.
          </p>
        ) : unlocked ? (
          <>
            <p className="wsec__sub">
              Not visible onchain. Decrypted here with your signature.
              {scanLags(chain) && ' New money shows after about a minute.'}
            </p>
            <Reveal show={arriving.length > 0}>
              <p className="wsec__due" role="status">
                <ClockCircleBold size={16} aria-hidden="true" />
                {arriving.at(-1)?.amount
                  ? `${mask(arriving.at(-1)!.amount!)} on its way in. About a minute.`
                  : 'Your last transaction shows here in about a minute.'}
              </p>
            </Reveal>
            <Holdings balances={privateBalance} emptyRows={2} />
          </>
        ) : (
          <>
            <p className="wsec__sub">Locked. Sign with your wallet to see it here.</p>
            <button
              type="button"
              className="act act--sm act--primary wsec__sign"
              onClick={openSign}
            >
              Sign to open
            </button>
          </>
        )}
      </section>

      <section className="wsec">
        <h3>
          Public wallet
          <PublicSync />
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

/** Reads the wallet's public balances again from the network. */
function PublicSync() {
  const { refreshBalance, balanceStatus } = useSession();
  const busy = balanceStatus === 'loading';
  return (
    <button
      type="button"
      className="wsec__sync"
      onClick={() => refreshBalance()}
      disabled={busy}
      aria-busy={busy || undefined}
      aria-label="Refresh public wallet"
      title="Refresh"
    >
      <RefreshLinear size={16} aria-hidden="true" />
    </button>
  );
}

/** Scans the pool again, e.g. to pick up a payment sent from another account. */
function LocalSync() {
  const { syncLocal, notify, arriving, localPool, chain } = useSession();
  const [busy, setBusy] = useState(false);
  const sync = () => {
    setBusy(true);
    syncLocal()
      .then((found) =>
        notify(
          found
            ? `Found ${found} new private note${found > 1 ? 's' : ''}`
            : arriving.some((a) => !localPool?.hasScanned(a.block))
              ? 'Not in yet. It takes about a minute.'
              : 'Your private balance is up to date',
        ),
      )
      .catch(() => notify(`Couldn’t read ${chainOf(chain).name}. Try again in a moment.`, 'error'))
      .finally(() => setBusy(false));
  };
  return (
    // Two arrows in a circle beside the heading; they turn while the scan runs.
    <button
      type="button"
      className="wsec__sync"
      onClick={sync}
      disabled={busy}
      aria-busy={busy || undefined}
      aria-label="Sync private balance"
      title="Sync"
    >
      <RefreshLinear size={16} aria-hidden="true" />
    </button>
  );
}

/** A tap-to-copy chip whose label turns to Copied for a moment; both labels share one cell so the width never moves. */
function CopyChip({
  what,
  text,
  onCopy,
  compact = false,
}: {
  what: string;
  text: string;
  onCopy?: () => void;
  /** Icon only, for a row where the value beside it needs the room. */
  compact?: boolean;
}) {
  const [copied, flash] = useFlash<boolean>(false);
  return (
    <>
      <button
        type="button"
        className={compact ? 'chip copy-chip copy-chip--icon' : 'chip copy-chip'}
        aria-label={`Copy ${what}`}
        data-copied={copied || undefined}
        onClick={() => {
          void copyText(text).then((ok) => {
            if (!ok) return;
            onCopy?.();
            flash(true);
          });
        }}
      >
        <span className="copy-chip__icon" aria-hidden="true">
          <CopyLinear size={16} />
          <CheckLinear size={16} />
        </span>
        {!compact && (
          <span className="copy-chip__text" aria-hidden="true">
            <span>Copy</span>
            <span>Copied</span>
          </span>
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? `${what} copied` : ''}
      </span>
    </>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

/**
 * When an entry happened, or null when nothing says. New entries carry a timestamp; older ones kept display text,
 * "Just now" or "Dec 17, 3:45 PM" (en-US, local time, no year), which is read back as well as it can be.
 */
function whenDate(a: Activity, now: Date): Date | null {
  if (typeof a.time === 'number' && a.time > 0) return new Date(a.time * 1000);
  if (!a.when) return null;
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

const pad = (n: number) => String(n).padStart(2, '0');
// Older entries kept no seconds, so they show none rather than a made-up :00.
const hasSeconds = (a: Activity) => typeof a.time === 'number' && a.time > 0;

/** "12/17/2026": every history time is UTC, so one entry reads the same on every device. */
const utcDay = (d: Date) =>
  `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;

/** "08:45:12 UTC". */
const utcClock = (d: Date, seconds: boolean) =>
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ''} UTC`;

/** "Dec 17, 2026, 08:45:12 UTC". */
const utcFull = (d: Date, seconds: boolean) =>
  `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${utcClock(d, seconds)}`;

type Dated = { a: Activity; at: Date | null };

function byDay(items: Activity[]): { label: string; rows: Dated[] }[] {
  const now = new Date();
  const groups = new Map<string, Dated[]>();
  for (const a of items) {
    const at = whenDate(a, now);
    const label = at ? utcDay(at) : 'Earlier';
    groups.set(label, [...(groups.get(label) ?? []), { a, at }]);
  }
  return [...groups].map(([label, rows]) => ({ label, rows }));
}

const sign = (amount: string) =>
  amount.startsWith('+') ? 'in' : /^[−-]/.test(amount) ? 'out' : undefined;

/** "USDC → DAI" for a swap, "Deposit USDC" for the rest. */
function titleOf(a: Activity) {
  if (a.pair) return `${a.pair[0]} → ${a.pair[1]}`;
  const symbol = symbolOf(a.amount);
  return symbol ? `${a.kind} ${symbol}` : a.kind;
}

/**
 * "+1,603.99059 USDC" reads as "+1,603.99 USDC" in the list, so the network and time beside it stay whole
 * on a phone. The detail keeps the exact amount.
 */
function shortAmount(amount: string) {
  const m = /^([+−-]?)([\d,]+(?:\.\d+)?)(\s.*)$/.exec(amount);
  const [, sign = '', number = '', unit = ''] = m ?? [];
  const value = Number(number.replace(/,/g, ''));
  if (!m || !Number.isFinite(value)) return amount;
  const digits =
    value >= 100
      ? { maximumFractionDigits: 2 }
      : value >= 1
        ? { maximumFractionDigits: 4 }
        : { maximumSignificantDigits: 4 };
  return `${sign}${value.toLocaleString('en-US', digits)}${unit}`;
}

/** What came in, in green with a plus, over what went out, in grey with a minus; a one-sided entry has one line. */
function Amounts({ a, className, short }: { a: Activity; className: string; short?: boolean }) {
  const spent = a.sold ? `−${a.sold.replace(/^[+−-]/, '')}` : null;
  const show = (amount: string) => (short ? shortAmount(amount) : amount);
  return (
    <span className={className} data-status={a.status.toLowerCase()}>
      <b data-sign={sign(a.amount)} title={short ? a.amount : undefined}>
        {show(a.amount)}
      </b>
      {spent && (
        <span data-sign="out" title={short ? spent : undefined}>
          {show(spent)}
        </span>
      )}
    </span>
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

const KIND_GLYPH: Record<Activity['kind'], { icon: Icon; hue: Hue }> = {
  Deposit: NAV_GLYPHS.deposit,
  Swap: NAV_GLYPHS.swap,
  Send: NAV_GLYPHS.send,
  Withdraw: NAV_GLYPHS.withdraw,
  Receive: { icon: HandMoneyBold, hue: 'blue' },
};

/** Two tokens for a swap, the token for the rest; an entry in an unknown token keeps its action glyph. */
function EntryIcon({ a, size }: { a: Activity; size: ChipSize }) {
  if (a.pair) return <PairIcons pair={a.pair} size={size} />;
  const symbol = symbolOf(a.amount);
  if (symbol)
    return (
      <span aria-hidden="true">
        <TokenIcon symbol={symbol} size={size} />
      </span>
    );
  const glyph = KIND_GLYPH[a.kind];
  return <IconChip icon={glyph.icon} hue={glyph.hue} size={size} />;
}

function HistoryEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="hist-empty">
      <IconChip {...NAV_GLYPHS.history} size={40} />
      <p className="empty">{children}</p>
      {action}
    </div>
  );
}

type KindFilter = 'All' | 'Swap' | 'Deposit' | 'Send' | 'Withdraw';
const KIND_TABS: KindFilter[] = ['All', 'Swap', 'Deposit', 'Send', 'Withdraw'];

// A payment received is the other side of a send, so it lists under Send.
const matchesKind = (a: Activity, k: KindFilter) =>
  k === 'All' || a.kind === k || (k === 'Send' && a.kind === 'Receive');

type NetFilter = ChainId | 'all';

function NetworkFilter({
  value,
  chains,
  onChange,
}: {
  value: NetFilter;
  chains: ChainId[];
  onChange: (next: NetFilter) => void;
}) {
  const { open, setOpen, root, trigger, pick } = usePopover();
  const name = value === 'all' ? 'All networks' : chainOf(value).name;
  const choose = (next: NetFilter) => {
    onChange(next);
    pick();
  };
  return (
    <div className="hist-net" ref={root}>
      <button
        type="button"
        className="hist-net__btn"
        ref={trigger}
        aria-label={`Network: ${name}`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {value === 'all' ? <AllNetworksMark size={20} /> : <ChainMark id={value} size={18} />}
        <AltArrowDownLinear size={16} aria-hidden="true" />
      </button>
      <AnimatePresence>
        {open && (
          // data-overlay keeps the drawer open while Escape closes this menu.
          <m.div
            className="tnets hist-net__menu"
            role="group"
            aria-label="Network"
            data-overlay
            {...POPOVER}
          >
            <ul className="tnets__list">
              {(['all', ...chains] as NetFilter[]).map((c) => (
                <li key={c}>
                  <button
                    type="button"
                    className="tnets__row"
                    data-choice
                    aria-current={c === value || undefined}
                    aria-pressed={c === value}
                    onClick={() => choose(c)}
                  >
                    {c === 'all' ? <AllNetworksMark size={20} /> : <ChainMark id={c} size={20} />}
                    <span className="tnets__name">
                      {c === 'all' ? 'All networks' : chainOf(c).name}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** About a tall phone screen of history rows. */
const FIRST_HISTORY_ROWS = 12;

function HistoryList({
  items,
  onOpen,
  focusId,
  kind,
  onKind,
  net,
  onNet,
}: {
  items: Activity[];
  onOpen: (id: string) => void;
  focusId: string | null;
  kind: KindFilter;
  onKind: (k: KindFilter) => void;
  net: NetFilter;
  onNet: (n: NetFilter) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Coming back from an entry puts focus on the row it was opened from.
  useEffect(() => {
    if (!focusId) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`)
      ?.focus({ preventScroll: true });
  }, [focusId]);

  // The opening frame builds only a screenful of rows, so the drawer starts sliding at once; the rest follow once it
  // has painted. Coming back from an entry builds them all, so the row it was opened from is there to take focus.
  const [allRows, setAllRows] = useState(focusId !== null);
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setAllRows(true)));
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);

  const chains = NETWORK_CHOICES.map((c) => c.id).filter((id) => items.some((a) => a.chain === id));
  const matching = items.filter((a) => matchesKind(a, kind) && (net === 'all' || a.chain === net));
  const shown = allRows ? matching : matching.slice(0, FIRST_HISTORY_ROWS);
  // A filter change glides the rows that stay to their new places; the drawer body is what scrolls.
  const scroller = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    scroller.current = list.current?.closest<HTMLElement>('.drawer__body') ?? null;
  }, []);
  useListFlip(list, shown.map((a) => a.id).join(), scroller);

  return (
    <div className="hist" ref={list}>
      <div className="hist__bar">
        <div className="hist__tabs" role="group" aria-label="Type">
          {KIND_TABS.map((k) => (
            <button
              key={k}
              type="button"
              className="hist__tab"
              aria-pressed={k === kind}
              onClick={() => onKind(k)}
            >
              {k === kind && <SlideThumb className="hist__thumb" group="hist-kind" />}
              {k}
            </button>
          ))}
        </div>
        <NetworkFilter value={net} chains={chains} onChange={onNet} />
      </div>
      {matching.length === 0 && <HistoryEmpty>Nothing matches this filter.</HistoryEmpty>}
      {byDay(shown).map(({ label, rows }) => (
        <section key={label} className="hist__group" aria-label={label}>
          <h3 className="hist__day" data-flip={`day:${label}`}>
            {label}
          </h3>
          <ol className="hist__list">
            {rows.map(({ a, at }) => (
              <li key={a.id} data-flip={a.id}>
                <button
                  type="button"
                  className="hist__row"
                  data-id={a.id}
                  onClick={() => onOpen(a.id)}
                >
                  <span className="hist__icon">
                    <EntryIcon a={a} size={32} />
                  </span>
                  <span className="hist__main">
                    <b>{titleOf(a)}</b>
                    <span className="hist__meta">
                      <span className="hist__net">{chainOf(a.chain).name}</span>
                      {at && <span>{` · ${utcClock(at, hasSeconds(a))}`}</span>}
                      {a.status !== 'Completed' && (
                        <span>
                          {' · '}
                          <span className={`status status--${a.status.toLowerCase()}`}>
                            {a.status}
                          </span>
                        </span>
                      )}
                    </span>
                  </span>
                  <Amounts a={a} className="hist__side hist__amt" short />
                  <AltArrowRightLinear size={16} className="hist__chev" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Shortened in the middle, so both ends of an address or hash stay checkable. */
const short = (s: string) => {
  const head = s.startsWith('0x') ? 6 : s.indexOf('1') + 5;
  return s.length > head + 8 ? `${s.slice(0, head)}…${s.slice(-4)}` : s;
};

const KIND_TYPE: Record<Activity['kind'], string> = {
  Deposit: 'Deposit',
  Swap: 'Private swap',
  Send: 'Private send',
  Receive: 'Received',
  Withdraw: 'Withdrawal',
};

const toWallet = (a: Activity) => !!a.to?.startsWith('0x') || /To 0x/.test(a.title);

function typeOf(a: Activity) {
  if (a.kind === 'Send' && toWallet(a)) return 'Send to wallet';
  return KIND_TYPE[a.kind];
}

/** A fee as "0.003 ETH · $4.38": the dollar value as it was when the action ran, left out if the price was unknown. */
const paidText = (p: PaidAmount, free = false) =>
  free && p.amount === 0
    ? 'Free'
    : `${fmt(p.amount, 8)} ${p.symbol}${p.usd !== undefined ? ` · ${usdText(p.usd)}` : ''}`;

/**
 * A full address or hash, shortened in the middle with the whole value on hover. With an explorer for the chain it is a
 * link to the address or transaction page; without one (the local test chain) it is plain text.
 */
function Hex({ value, href }: { value: string; what?: string; href?: string | undefined }) {
  return href ? (
    <a className="hist__mono hist__link" href={href} target="_blank" rel="noreferrer" title={value}>
      {short(value)}
      <ArrowRightUpLinear size={12} aria-hidden="true" />
    </a>
  ) : (
    <span className="hist__mono" title={value}>
      {short(value)}
    </span>
  );
}

function Party({
  value,
  explorer,
}: {
  value: string;
  what?: string;
  explorer?: string | undefined;
}) {
  if (value === PRIVATE_BALANCE)
    return (
      <span className="hist__vis">
        <Shield kind="private" size={16} />
        Private balance
      </span>
    );
  // Moor addresses have no explorer page; 0x addresses do.
  const href = explorer && value.startsWith('0x') ? `${explorer}/address/${value}` : undefined;
  return <Hex value={value} href={href} />;
}

const PRIVATE_TIP = 'Your balance inside the pool. Only you can see it.';

function Row({
  label,
  tip,
  children,
}: {
  label: string;
  tip?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div>
      <dt>{tip ? <Term tip={tip}>{label}</Term> : label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const sameAddress = (x: string | undefined, y: string) =>
  !!x && !!y && x.toLowerCase() === y.toLowerCase();

function HistoryDetail({ a, onBack }: { a: Activity; onBack: () => void }) {
  const { walletAddress = '' } = useSession();
  const net = NETWORKS[a.chain];
  const at = whenDate(a, new Date());
  const explorer = net?.explorer;
  const addressLink = (v: string) => (explorer ? `${explorer}/address/${v}` : undefined);
  const link = a.link ?? (a.hash && explorer ? `${explorer}/tx/${a.hash}` : undefined);
  // Older entries recorded only the sender; a sender that is this wallet means no relayer took part.
  const selfSent =
    a.relayed === false || (a.relayed === undefined && sameAddress(a.sender, walletAddress));
  const relayer = selfSent ? '' : (a.sender ?? '');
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
        <ArrowLeftLinear size={18} aria-hidden="true" />
        All activity
      </button>
      <div className="hist-detail__hero">
        <EntryIcon a={a} size={48} />
        <span className="hist-detail__kind">{titleOf(a)}</span>
        <Amounts a={a} className="hist-detail__amt" />
        {a.status !== 'Completed' && (
          <span className={`status status--${a.status.toLowerCase()}`}>{a.status}</span>
        )}
      </div>
      <div className="hist-detail__facts">
        <dl className="hist__detail">
          <Row label="Status">{a.status}</Row>
          <Row label="Type">{typeOf(a)}</Row>
          <Row label="Time">{at ? utcFull(at, hasSeconds(a)) : '—'}</Row>
          <Row label="Network">{chainOf(a.chain).name}</Row>
        </dl>
        <dl className="hist__detail">
          {a.sold ? (
            <>
              <Row label="Sold">{a.sold.replace(/^[+−-]/, '')}</Row>
              <Row label="Received">{a.amount.replace(/^[+−-]/, '')}</Row>
            </>
          ) : (
            <Row label="Amount">{a.amount.replace(/^[+−-]/, '')}</Row>
          )}
          {a.from && (
            <Row label="From" tip={a.from === PRIVATE_BALANCE ? PRIVATE_TIP : undefined}>
              <Party value={a.from} explorer={explorer} />
            </Row>
          )}
          {a.to ? (
            <Row label="To" tip={a.to === PRIVATE_BALANCE ? PRIVATE_TIP : undefined}>
              <Party value={a.to} explorer={explorer} />
            </Row>
          ) : (
            // Older entries kept only their one-line summary.
            !a.from && <Row label="Details">{a.title}</Row>
          )}
        </dl>
        <dl className="hist__detail">
          {a.moorFee && <Row label="Moor fee">{paidText(a.moorFee, true)}</Row>}
          {a.relayerFee && (
            <Row
              label="Relayer fee"
              tip="Paid to the relayer that sent the transaction, so your wallet stays out of it."
            >
              {paidText(a.relayerFee)}
            </Row>
          )}
          {(a.gas || a.relayed) && (
            <Row
              label="Network gas"
              tip={a.relayed ? 'The relayer paid the gas. Its fee covers it.' : undefined}
            >
              {a.gas ? paidText(a.gas) : '—'}
            </Row>
          )}
        </dl>
        <dl className="hist__detail">
          {walletAddress && (
            <Row label="Wallet" tip="The wallet this history belongs to.">
              <Hex value={walletAddress} href={addressLink(walletAddress)} />
            </Row>
          )}
          {selfSent ? (
            <Row label="Relayer" tip="Your wallet sent the transaction itself.">
              Your wallet
            </Row>
          ) : (
            relayer && (
              <Row
                label="Relayer"
                tip="The relayer that sent the transaction. Your wallet does not show onchain."
              >
                <Hex value={relayer} href={addressLink(relayer)} />
              </Row>
            )
          )}
          {a.hash && (
            <Row label="Transaction">
              <Hex value={a.hash} href={link} />
            </Row>
          )}
          {a.block !== undefined && <Row label="Block">{a.block.toLocaleString('en-US')}</Row>}
        </dl>
      </div>
      {link && !a.hash && (
        <a
          className="act act--sm act--quiet hist-detail__link"
          href={link}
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
// An entry slides in from the side it was opened toward on a spring; the list it came from eases 12px the other way.
const historyViews = {
  enter: (dir: number) => ({ opacity: 0, x: 24 * dir }),
  shown: { opacity: 1, x: 0, transition: { default: SPRING.gentle, opacity: tween(0.2) } },
  leave: (dir: number) => ({ opacity: 0, x: -12 * dir, transition: exitTween(0.14) }),
};

export function HistoryPanel({ onClose }: { onClose: () => void }) {
  const { connected, unlocked, allActivity } = useSession();
  const live = usePoolLive();
  const openSign = useOpenSign();
  const [openId, setOpenId] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [kind, setKind] = useState<KindFilter>('All');
  const [net, setNet] = useState<NetFilter>('all');
  const views = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  // Deposits and payouts to a wallet are public onchain but belong to the private balance's story, so all show here.
  const items = allActivity;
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
        <HistoryEmpty
          action={
            <button
              type="button"
              className="act act--sm act--primary hist-empty__act"
              onClick={openSign}
            >
              Sign to read it
            </button>
          }
        >
          Sign to read your history on this device.
        </HistoryEmpty>
      ) : items.length === 0 ? (
        <HistoryEmpty>No activity yet.</HistoryEmpty>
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
                <HistoryList
                  items={items}
                  onOpen={open}
                  focusId={returnTo}
                  kind={kind}
                  onKind={setKind}
                  net={net}
                  onNet={setNet}
                />
              )}
            </m.div>
          </AnimatePresence>
        </div>
      )}
    </Drawer>
  );
}
