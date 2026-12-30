import { PORTFOLIO_PATH } from '../content/pages';
import { CopyChip } from './CopyChip';
import { Link } from './Link';
import { AllNetworksMark } from './AllNetworksMark';
import { entryKey } from '../lib/activityFacts';
import { waitText } from '../lib/catchUp';
import {
  AltArrowDownLinear,
  ArrowLeftLinear,
  ArrowRightUpBold,
  ArrowRightUpLinear,
  ClockCircleBold,
  CloseLinear,
  HandMoneyBold,
  Power,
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
  type CSSProperties,
} from 'react';
import { AnimatePresence, m } from 'motion/react';
import type { PaidName } from '@moor/shielded';
import { DURATION, exitTween, POPOVER, SPRING, tween } from '../lib/motion';
import { useListFlip } from '../lib/listFlip';
import { useDialogFocus, useExit, usePopover } from '../lib/hooks';
import {
  chainOf,
  COMING_SOON,
  NETWORK_CHOICES,
  fmt,
  heldAmount,
  percentText,
  tokensFor,
  PRIVATE_BALANCE,
  usdOf,
  usdText,
  symbolOf,
  type Activity,
  type ChainId,
  type PaidAmount,
  type Symbol,
} from '../lib/market';
import { silentLine, unanswered, untilAnswered } from '../lib/keepAsking';
import { NETWORKS, isUserRejection } from '../lib/onchain';
import { useMask, useSession } from '../lib/session';
import { usePoolLive } from '../lib/pool';
import { nameWhenPaid } from '../lib/recipient';
import { useSeeHistory } from '../lib/newMoney';
import { useAddressName } from '../lib/usernames';
import { shortMoor } from '../lib/address';
import { tokenTone } from '../lib/tokenTone';
import { Term } from './InfoTip';
import { ChainMark, TokenIcon } from './Logos';
import { useConnectSolana } from './ConnectSolana';
import { shortHex } from '../lib/address';
import { SOLANA_IN_USE } from '../lib/poolChains';
import { solanaFace, solanaSideOf, useSolanaWallet } from '../lib/solanaWallet';
import { useConnectEvm } from './PayingWallet';
import { ConnectedWalletMark, WalletMark } from './WalletMark';
import { Shield } from './Shield';
import { IconChip, type Hue } from './IconChip';
import type { ChipSize } from './chipSize';
import { NAV_GLYPHS } from './navItems';
import { Reveal } from './Presence';
import { RollingNumber } from './RollingNumber';
import { Segmented } from './Segmented';
import { TestAccounts } from '../dev/DevWallet';
import { CHECKING_OLDER } from '../swap/OlderPayments';
import { useOpenSign } from '../swap/connect';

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
    // A sheet or menu on top takes the Escape press first; the drawer closes only when it is the top layer. One that is
    // closed can stay in the page while its exit runs.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!document.querySelector('.sheet, [data-overlay]:not([data-closed])')) onClose();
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

/** Rows that stand in for the list while a balance is read for the first time. */
const LOADING_ROWS = 3;

/**
 * What a balance adds up to in dollars, or null while any listed token in it has no live price, rather than a total
 * that silently leaves it out. Tokens MOOR does not list are never priced (ADR-0047) and are left out.
 */
function totalUsd(chain: ChainId, balances: Record<Symbol, number>): number | null {
  let total = 0;
  for (const t of tokensFor(chain)) {
    const held = balances[t.symbol] ?? 0;
    if (!held || t.custom) continue;
    const value = usdOf(held, t.symbol);
    if (value === null) return null;
    total += value;
  }
  return total;
}

/**
 * How a balance splits between its tokens. Each colour is a full-width layer slid to where its share starts, and the
 * next one covers the rest of it, so going from one balance to the other only slides the layers. A token held on the
 * other side alone keeps its layer, with no width, ready to open.
 */
function SplitBar({ balances }: { balances: Record<Symbol, number> }) {
  const { chain, settings, privateBalance, publicBalance } = useSession();
  const total = totalUsd(chain, balances);
  const layers: { symbol: Symbol; start: number }[] = [];
  let start = 0;
  // Unlisted tokens are never priced, so they take no part in the split.
  for (const { symbol, custom } of tokensFor(chain)) {
    if (custom || !(privateBalance[symbol] || publicBalance[symbol])) continue;
    layers.push({ symbol, start });
    start += total ? (usdOf(balances[symbol] ?? 0, symbol) ?? 0) / total : 0;
  }
  return (
    <span className="wsplit__bar" aria-hidden="true">
      {!!total &&
        !settings.hideBalances &&
        layers.map((x) => (
          <i
            key={x.symbol}
            style={
              {
                transform: `translateX(${(x.start * 100).toFixed(3)}%)`,
                '--tone': tokenTone(x.symbol),
              } as CSSProperties
            }
          />
        ))}
    </span>
  );
}

const ROW_IN = (i: number) => ({
  opacity: 1,
  transform: 'translateY(0px)',
  transition: { ...SPRING.gentle, delay: Math.min(i, 6) * DURATION.stagger },
});

/**
 * The tokens held, in the network's own order, so the list never reshuffles by price. Going from one balance to the
 * other keeps the tokens both hold in place, with their figures rolling over, and only the others come and go.
 */
function Holdings({
  balances,
  loading = false,
}: {
  balances: Record<Symbol, number>;
  loading?: boolean;
}) {
  const { chain } = useSession();
  const mask = useMask();
  const all = tokensFor(chain);
  const total = totalUsd(chain, balances);
  const tokens = loading
    ? all.slice(0, LOADING_ROWS)
    : all.filter((t) => (balances[t.symbol] ?? 0) > 0);
  return (
    <ul className="hold" aria-busy={loading || undefined}>
      <AnimatePresence mode="popLayout">
        {tokens.map((t, i) => {
          const held = balances[t.symbol] ?? 0;
          const value = usdOf(held, t.symbol);
          return (
            <m.li
              key={t.symbol}
              className="hold__row"
              initial={{ opacity: 0, transform: 'translateY(8px)' }}
              animate={ROW_IN(i)}
              exit={{ opacity: 0, transition: exitTween(DURATION.fast) }}
            >
              <span className="entry-icon">
                <TokenIcon symbol={t.symbol} size={36} />
                <span className="entry-icon__badge entry-icon__badge--chain">
                  <ChainMark id={chain} size={16} />
                </span>
              </span>
              <span className="hold__cell">
                <b>{t.symbol}</b>
                {loading ? (
                  <span className="skel skel--sm" />
                ) : (
                  <RollingNumber value={mask(heldAmount(held))} />
                )}
              </span>
              {loading ? (
                <span className="skel" />
              ) : (
                <span className="hold__cell hold__cell--end">
                  <b>
                    <RollingNumber value={mask(usdText(value))} />
                  </b>
                  {!!total && !t.custom && value !== null && (
                    <span
                      className="hold__share"
                      style={{ '--tone': tokenTone(t.symbol) } as CSSProperties}
                    >
                      <RollingNumber value={mask(percentText(value / total))} />
                    </span>
                  )}
                </span>
              )}
            </m.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

type Side = 'private' | 'public';
const SIDES: { value: Side; label: string }[] = [
  { value: 'public', label: 'Public' },
  { value: 'private', label: 'Private' },
];

/** The wallet of the other kind, which pays where the owner of the private balance cannot. */
function useWalletBeside() {
  const { chain, solanaOwns, evmAddress } = useSession();
  const solanaAddress = useSolanaWallet()?.address;
  const solana = useConnectSolana();
  const evm = useConnectEvm();
  return solanaOwns
    ? {
        ...evm,
        kind: 'EVM wallet',
        address: evmAddress,
        pays: chain !== 'solana',
        connect: 'Connect an EVM wallet',
        change: 'Change EVM wallet',
      }
    : {
        ...solana,
        kind: 'Solana wallet',
        address: solanaAddress,
        pays: chain === 'solana',
        connect: 'Connect a Solana wallet',
        change: 'Change Solana wallet',
      };
}

export function WalletPanel({ onClose }: { onClose: () => void }) {
  const {
    unlocked,
    reopening,
    disconnect,
    publicBalance,
    publicByChain,
    privateBalance,
    chain,
    walletName,
    walletAddress,
    walletShort,
    solanaOwns,
    balanceStatus,
    arriving,
    seenByChain,
    readingOlder = [],
  } = useSession();
  const mask = useMask();
  const live = usePoolLive();
  const openSign = useOpenSign();
  const [side, setSide] = useState<Side>('public');
  const solanaSide = solanaOwns ? solanaSideOf(walletName) : undefined;
  const beside = useWalletBeside();
  const network = chainOf(chain).name;
  const publicKnown = !!publicByChain[chain];
  const reading = balanceStatus === 'loading';
  const due = arriving.at(-1);
  // The last figures stand in while the balance opens.
  const seen = live && !unlocked ? (seenByChain?.[chain] ?? null) : null;
  const privateShown = live && unlocked ? privateBalance : seen;
  const shown = side === 'private' ? privateShown : publicBalance;

  return (
    <Drawer title="Wallet" onClose={onClose}>
      <section className="wcard" aria-label="Connected wallet">
        <div className="wcard__row">
          <span className="wcard__badge">
            {solanaSide ? (
              <WalletMark row={solanaFace(solanaSide)} />
            ) : (
              <ConnectedWalletMark name={walletName} />
            )}
            <span className="wcard__live" role="img" aria-label="Connected" />
          </span>
          <span className="wcard__who">
            <b>{walletName}</b>
            <span>{chain === 'solana' ? network : `EVM: ${network}`}</span>
          </span>
          <button
            type="button"
            className="wcard__off"
            aria-label="Disconnect"
            title="Disconnect"
            onClick={() => {
              disconnect();
              onClose();
            }}
          >
            <Power size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="wcard__addr">
          <span className="wcard__kind">Wallet address</span>
          <span className="wcard__val" title={walletAddress}>
            {walletShort}
          </span>
          <CopyChip what="wallet address" text={walletAddress} />
        </div>
        {(beside.pays || beside.address) && (
          <div className="wcard__addr">
            <span className="wcard__kind">{beside.kind}</span>
            <span className="wcard__val" title={beside.address}>
              {beside.address ? shortHex(beside.address) : 'Not connected'}
            </span>
            {beside.address && <CopyChip what={`${beside.kind} address`} text={beside.address} />}
          </div>
        )}
        <div className="wcard__addr">
          <span className="wcard__kind">
            <Term
              tip={`Your Moor address on this network, for the private balance of ${walletShort}. It stays the same, so you can share it once and reuse it.`}
              label="About Moor addresses"
            >
              Moor address
            </Term>
          </span>
          {unlocked ? (
            <MoorAddress />
          ) : (
            <span className="wcard__val wcard__val--soft">
              {!live ? COMING_SOON : reopening ? 'Opening…' : 'Locked'}
            </span>
          )}
        </div>
      </section>
      {(beside.pays || SOLANA_IN_USE) && (
        <button type="button" className="wchange" onClick={beside.open}>
          {beside.address ? beside.change : beside.connect}
        </button>
      )}
      {beside.dialog}

      <Segmented label="Balance to show" value={side} options={SIDES} onChange={setSide} fill />

      <section
        className="wside"
        aria-label={side === 'private' ? 'Private balance' : 'Public wallet'}
      >
        {side === 'private' && !live && (
          <p className="wside__note">
            {COMING_SOON} on {network}.
          </p>
        )}
        {side === 'private' && live && !unlocked && !seen && (
          <button type="button" className="act act--sm act--primary" onClick={openSign}>
            {reopening ? 'Opening…' : 'Sign to open'}
          </button>
        )}
        {shown && (
          <>
            <div className="wtotal">
              {side === 'public' && !publicKnown ? (
                reading ? (
                  <span className="skel" role="img" aria-label="Loading" />
                ) : (
                  <span>—</span>
                )
              ) : (
                <RollingNumber value={mask(usdText(totalUsd(chain, shown)))} />
              )}
              {side === 'public' ? (
                <PublicSync />
              ) : seen ? (
                <span className="wtotal__state" role="status">
                  Updating…
                </span>
              ) : (
                <LocalSync />
              )}
            </div>
            <SplitBar balances={shown} />
            <Reveal show={side === 'private' && !!due}>
              <p className="wside__note" role="status">
                <ClockCircleBold size={16} aria-hidden="true" />
                {due?.amount
                  ? `${mask(due.amount)} arrives in ${waitText(chain)}.`
                  : `Your last transaction shows here in ${waitText(chain)}.`}
              </p>
            </Reveal>
            <Reveal show={side === 'private' && unlocked && readingOlder.includes(chain)}>
              <p className="wside__note" role="status">
                {CHECKING_OLDER}
              </p>
            </Reveal>
            <Reveal show={side === 'public' && balanceStatus === 'error'}>
              <p className="wside__note" role="status">
                {silentLine(network)}
                {publicKnown && ' These are the last figures read.'}
              </p>
            </Reveal>
            <Holdings balances={shown} loading={side === 'public' && !publicKnown && reading} />
          </>
        )}
      </section>
      <Link href={PORTFOLIO_PATH} className="act act--sm act--soft wmore" onClick={onClose}>
        View portfolio
      </Link>
      {import.meta.env.DEV && <TestAccounts />}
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
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const sync = () => {
    setBusy(true);
    let said = false;
    untilAnswered(syncLocal, {
      wanted: () => shown.current,
      onMiss: () => {
        if (!said) notify(silentLine(chainOf(chain).name));
        said = true;
      },
    })
      .then((found) =>
        // What came in is said by the notice of its own, with the amount.
        notify(
          found
            ? 'Your private balance is updated'
            : arriving.some((a) => !localPool?.hasScanned(a.block))
              ? `Not in yet. It takes ${waitText(chain)}.`
              : 'Your private balance is up to date',
        ),
      )
      .catch((e: unknown) => {
        if (!unanswered(e))
          notify(`Couldn’t read ${chainOf(chain).name}. Try again in a moment.`, 'error');
      })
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

/** Copies a value; the icon turns to a check for a moment. */
/**
 * The Moor address, shown once the wallet is known to rebuild its keys: money paid to it before that could be lost.
 * Until then, in a wallet Moor cannot tell that about, the button asks for the second signature.
 */
function MoorAddress() {
  const { moorAddress, localPool, notify } = useSession();
  const [asking, setAsking] = useState(false);
  if (localPool && !localPool.keysChecked()) {
    const confirm = async () => {
      setAsking(true);
      try {
        await localPool.confirmKeys();
      } catch (e) {
        notify(
          isUserRejection(e)
            ? 'You rejected the signature. Your Moor address stays hidden.'
            : (e instanceof Error && e.message.split('\n')[0]) ||
                'Your Moor address could not be confirmed. Try again.',
        );
      } finally {
        setAsking(false);
      }
    };
    return (
      <button
        type="button"
        className="chip wcard__show"
        disabled={asking}
        title="Your wallet signs once more, to check it can always open this address"
        onClick={() => void confirm()}
      >
        {asking ? 'Confirm in your wallet' : 'Show address'}
      </button>
    );
  }
  return (
    <>
      <span className="wcard__val" title={moorAddress}>
        {shortMoor(moorAddress)}
      </span>
      <CopyChip what="Moor address" text={moorAddress} />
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

/** "Dec 17, 2026": every history time is UTC, so one entry reads the same on every device. */
const utcDay = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;

/** "08:45:12 UTC". */
const utcClock = (d: Date, seconds: boolean) =>
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ''} UTC`;

/** "Dec 17, 2026, 08:45:12 UTC". */
const utcFull = (d: Date, seconds: boolean) => `${utcDay(d)}, ${utcClock(d, seconds)}`;

function byDay(items: Activity[]): { label: string; rows: Activity[] }[] {
  const now = new Date();
  const today = utcDay(now);
  const groups = new Map<string, Activity[]>();
  for (const a of items) {
    const at = whenDate(a, now);
    const day = at ? utcDay(at) : 'Earlier';
    const label = day === today ? 'Today' : day;
    groups.set(label, [...(groups.get(label) ?? []), a]);
  }
  return [...groups].map(([label, rows]) => ({ label, rows }));
}

const sign = (amount: string) =>
  amount.startsWith('+') ? 'in' : /^[−-]/.test(amount) ? 'out' : undefined;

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

/**
 * What came in, with a plus, over what went out, with a minus. In the list a payment out drops its minus: "Sent"
 * already says it.
 */
function Amounts({ a, className, short }: { a: Activity; className: string; short?: boolean }) {
  const spent = a.sold ? `−${a.sold.replace(/^[+−-]/, '')}` : null;
  const show = (amount: string) => (short ? shortAmount(amount) : amount);
  const main = show(a.amount);
  return (
    <span className={className} data-status={a.status.toLowerCase()}>
      <b data-sign={sign(a.amount)} title={short ? a.amount : undefined}>
        {short && !spent ? main.replace(/^[−-]/, '') : main}
      </b>
      {spent && (
        <span data-sign="out" title={short ? spent : undefined}>
          {show(spent)}
        </span>
      )}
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

/**
 * The entry's token, with a small badge on its corner: the token sold for a swap, otherwise an arrow for money in or
 * out. An entry in an unknown token keeps its action glyph.
 */
function EntryIcon({ a, size }: { a: Activity; size: ChipSize }) {
  const symbol = a.pair?.[1] ?? symbolOf(a.amount);
  if (!symbol) {
    const glyph = KIND_GLYPH[a.kind];
    return <IconChip icon={glyph.icon} hue={glyph.hue} size={size} />;
  }
  const badge = Math.round(size * 0.45);
  return (
    <span className="entry-icon" aria-hidden="true">
      <TokenIcon symbol={symbol} size={size} />
      <span className="entry-icon__badge" style={{ width: badge, height: badge }}>
        {a.pair ? (
          <TokenIcon symbol={a.pair[0]} size={badge} />
        ) : (
          <ArrowRightUpBold size={12} data-way={sign(a.amount)} />
        )}
      </span>
    </span>
  );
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
const KIND_OPTIONS = (['All', 'Swap', 'Deposit', 'Send', 'Withdraw'] as const).map((k) => ({
  value: k,
  label: k,
}));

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
  const { paidNames } = useSession();
  const list = useRef<HTMLDivElement>(null);
  // Coming back from an entry puts focus on the row it was opened from.
  useEffect(() => {
    if (!focusId) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`)
      ?.focus({ preventScroll: true });
  }, [focusId]);

  // Opening the drawer deals the rows in one after another; coming back from an entry finds them already there.
  const [fresh] = useState(focusId === null);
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
  useListFlip(list, shown.map(entryKey).join(), scroller);
  const place = new Map(shown.map((a, i) => [entryKey(a), i]));

  return (
    <div className="hist" ref={list} data-enter={fresh || undefined}>
      <div className="hist__bar">
        <Segmented label="Type" value={kind} options={KIND_OPTIONS} onChange={onKind} fill />
        {chains.length > 1 && <NetworkFilter value={net} chains={chains} onChange={onNet} />}
      </div>
      {matching.length === 0 && <HistoryEmpty>Nothing matches this filter.</HistoryEmpty>}
      {byDay(shown).map(({ label, rows }) => (
        <section key={label} className="hist__group" aria-label={label}>
          <h3 className="hist__day" data-flip={`day:${label}`}>
            {label}
          </h3>
          <ol className="hist__list">
            {rows.map((a) => (
              <li key={entryKey(a)} data-flip={entryKey(a)}>
                <button
                  type="button"
                  className="hist__row"
                  style={{ '--i': Math.min(place.get(entryKey(a)) ?? 0, 9) } as CSSProperties}
                  data-id={entryKey(a)}
                  onClick={() => onOpen(entryKey(a))}
                >
                  <span className="hist__icon">
                    <EntryIcon a={a} size={40} />
                  </span>
                  <span className="hist__main">
                    <b>{a.status === 'Completed' ? KIND_DONE[a.kind] : a.kind}</b>
                    <span className="hist__meta">
                      {/* The network is worth a mark only once the history spans more than one. */}
                      {chains.length > 1 && (
                        <span className="hist__net" title={chainOf(a.chain).name}>
                          <ChainMark id={a.chain} size={14} />
                          <span className="sr-only">{chainOf(a.chain).name}</span>
                        </span>
                      )}
                      <span className="hist__who">{counterparty(a, paidNames[a.chain] ?? [])}</span>
                      {a.status !== 'Completed' && (
                        <span className={`status status--${a.status.toLowerCase()}`}>
                          {a.status}
                        </span>
                      )}
                    </span>
                  </span>
                  <Amounts a={a} className="hist__side hist__amt" short />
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
  const head = s.startsWith('moor') ? s.indexOf('1') + 5 : 6;
  return s.length > head + 8 ? `${s.slice(0, head)}…${s.slice(-4)}` : s;
};

const KIND_TYPE: Record<Activity['kind'], string> = {
  Deposit: 'Deposit',
  Swap: 'Private swap',
  Send: 'Private send',
  Receive: 'Received',
  Withdraw: 'Withdrawal',
};

const KIND_DONE: Record<Activity['kind'], string> = {
  Deposit: 'Deposited',
  Swap: 'Swapped',
  Send: 'Sent',
  Receive: 'Received',
  Withdraw: 'Withdrawn',
};

/** Who was on the other side, or where a swap took place. Older entries kept only their one-line summary. */
function counterparty(a: Activity, paid: readonly PaidName[]) {
  if (a.kind === 'Swap') return !a.to || a.to === PRIVATE_BALANCE ? 'Private' : a.title;
  if (a.kind === 'Deposit') return a.from ? `From ${short(a.from)}` : a.title;
  if (!a.to || a.to === PRIVATE_BALANCE) return a.title;
  const name = a.kind === 'Send' ? nameWhenPaid(paid, a.to, a.time) : null;
  return `To ${name ? `@${name}` : short(a.to)}`;
}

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

/**
 * A Moor address paid, under the username it had then. A payment sent from another device has no name kept here, so it
 * shows the one the address has now.
 */
function Payee({
  chain,
  address,
  time,
}: {
  chain: ChainId;
  address: string;
  time: number | undefined;
}) {
  const { paidNames } = useSession();
  const kept = nameWhenPaid(paidNames[chain] ?? [], address, time);
  const now = useAddressName(chain, kept ? null : address, !kept);
  const name = kept ?? (now.state === 'named' ? now.name : null);
  return (
    <span className="hist__payee">
      {name && <b>@{name}</b>}
      <Hex value={address} />
    </span>
  );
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
  // A Solana wallet has no page on the explorer of an EVM network, nor the other way round.
  const addressLink = (v: string) =>
    explorer && v.startsWith('0x') === (a.chain !== 'solana')
      ? `${explorer}/address/${v}`
      : undefined;
  const link = a.link ?? (a.hash && explorer ? `${explorer}/tx/${a.hash}` : undefined);
  const selfSent = a.relayed === false;
  const relayer = selfSent ? '' : (a.sender ?? '');
  const paidTo = a.kind === 'Send' && a.to?.startsWith('moor') ? a.to : null;
  // A swap starts and ends in the private balance, which its type already says.
  const within = a.from === PRIVATE_BALANCE && a.to === PRIVATE_BALANCE;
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
        <span className="hist-detail__kind">{typeOf(a)}</span>
        <Amounts a={a} className="hist-detail__amt" />
        {a.status !== 'Completed' && (
          <span className={`status status--${a.status.toLowerCase()}`}>{a.status}</span>
        )}
      </div>
      <div className="hist-detail__facts">
        <dl className="hist__detail">
          <Row label="Time">{at ? utcFull(at, hasSeconds(a)) : '—'}</Row>
          <Row label="Network">{chainOf(a.chain).name}</Row>
          {!within && a.from && (
            <Row label="From" tip={a.from === PRIVATE_BALANCE ? PRIVATE_TIP : undefined}>
              <Party value={a.from} explorer={explorer} />
            </Row>
          )}
          {!within && a.to && (
            <Row label="To" tip={a.to === PRIVATE_BALANCE ? PRIVATE_TIP : undefined}>
              {paidTo ? (
                <Payee chain={a.chain} address={paidTo} time={a.time} />
              ) : (
                <Party value={a.to} explorer={explorer} />
              )}
            </Row>
          )}
          {/* Older entries kept only their one-line summary. */}
          {!a.from && !a.to && <Row label="Details">{a.title}</Row>}
        </dl>
        <dl className="hist__detail">
          {a.moorFee && <Row label="Moor fee">{paidText(a.moorFee, true)}</Row>}
          {a.relayerFee && (
            <Row
              label="Relayer fee"
              tip="Paid to the relayer that sent the transaction, so your wallet stays out of it. It covers the network gas."
            >
              {paidText(a.relayerFee)}
            </Row>
          )}
          {a.gas && !a.relayed && <Row label="Network gas">{paidText(a.gas)}</Row>}
        </dl>
        <dl className="hist__detail">
          {walletAddress &&
            !sameAddress(a.from, walletAddress) &&
            !sameAddress(a.to, walletAddress) && (
              <Row label="Wallet" tip="The wallet this history belongs to.">
                <Hex value={walletAddress} href={addressLink(walletAddress)} />
              </Row>
            )}
          {/* A deposit always comes from the wallet itself, which "From" already says. */}
          {selfSent
            ? a.kind !== 'Deposit' && (
                <Row label="Relayer" tip="Your wallet sent the transaction itself.">
                  Your wallet
                </Row>
              )
            : relayer && (
                <Row
                  label="Relayer"
                  tip="The relayer that sent the transaction. Your wallet does not show onchain."
                >
                  <Hex value={relayer} href={addressLink(relayer)} />
                </Row>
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
  const { connected, unlocked, reopening, allActivity, walletAddress } = useSession();
  useSeeHistory(walletAddress, allActivity);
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
  const opened = items.find((a) => entryKey(a) === openId) ?? null;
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
      ) : live && !unlocked && reopening ? (
        <HistoryEmpty>Opening your private balance…</HistoryEmpty>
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
