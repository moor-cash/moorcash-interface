import { AllNetworksMark } from './AllNetworksMark';
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AltArrowDownLinear,
  CloseLinear,
  DangerCircleBold,
  MagnifierLinear,
  TrendUp,
} from './icons';

import {
  chainOf,
  copiesListed,
  NETWORK_CHOICES,
  shortAmount,
  shownByTwin,
  tokenInfo,
  tokensFor,
  usdOf,
  usdText,
  type ChainId,
  type Symbol,
  type Token,
} from '../lib/market';
import { NETWORKS } from '../lib/onchain';
import { useSession } from '../lib/session';
import { isAddress, lookupToken, type FoundToken } from '../lib/tokenLookup';
import { poolChain } from '../lib/poolChains';
import { useFreshVolumes } from '../lib/tokenVolumes';
import { addCustomToken, customTokenAt, describeToken, useCustomTokens } from '../lib/tokens';
import {
  exitTween,
  POPOVER,
  prefersReducedMotion,
  SPRING,
  tween,
  useFinePointer,
  usePhone,
} from '../lib/motion';
import { useListFlip } from '../lib/listFlip';
import { useRowGlow } from '../lib/rowGlow';
import { groupTokens } from '../lib/tokenGroups';
import { ownsHotkey, useHotkey } from '../lib/shortcuts';
import { ChainMark, TokenIcon } from './Logos';
import { Overlay } from './Overlay';
import { AutoHeight } from './AutoHeight';
import { TokenOnChain } from './TokenOnChain';
import { TokenPeek } from './TokenPeek';
import { ImpersonatorMark } from './ImpersonatorMark';
import { AutoWidth, Pop, Reveal, Swap } from './Presence';
import { carriedPick, carry } from './tokenCarry';

type Props = {
  value: Symbol;
  onChange: (s: Symbol) => void;
  exclude?: Symbol | undefined;
  label: string;
  /** Replaces the chain's usual token list, when a flow offers only some tokens. */
  tokens?: Token[] | undefined;
  /** One line above the list explaining why it differs from the usual one. */
  note?: string | undefined;
  /** Pixels a new token rises from in the pill; the Buy side passes a negative value so a flip reads as a swap. */
  roll?: number;
  /** No token chosen yet: the pill reads "Select token" in the accent colour. */
  empty?: boolean;
  /**
   * Lets "/" open this picker from anywhere on the page. Every picker offers it, but only the first one in page order
   * answers, which on the trade forms is the side being paid with.
   */
  hotkey?: boolean;
};

const HOTKEY = '/';

type NetFilter = ChainId | 'all';

// A new list settles in 4px over the old one, which is nearly gone by then: two lists half-visible together read as
// lag, a hard cut reads as a flash.
const blockFade = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { default: SPRING.soft, opacity: tween(0.18) } },
  exit: { opacity: 0, transition: exitTween(0.08) },
};

// The network menu opens like every popover but closes in 120 ms, so the next tap never waits on its exit.
const NET_MENU = {
  ...POPOVER,
  exit: { ...POPOVER.exit, transition: exitTween(0.12) },
};

/** Quick picks above the list: the current network's first few tokens, one tap each. */
const QUICK_PICKS = 4;

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

/** What a balance is worth; dust reads as under a cent, never as nothing. */
const worthText = (n: number | null) => (n !== null && n > 0 && n < 0.01 ? '<$0.01' : usdText(n));

type Lookup =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'found'; token: FoundToken }
  | { state: 'none' };

/** Arrow keys walk the rows of a list; Up from the first row goes back to the search field. */
function walkRows(
  e: KeyboardEvent<HTMLElement>,
  list: HTMLElement | null,
  search: HTMLInputElement | null,
) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = Array.from(list?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
  if (!rows.length) return;
  e.preventDefault();
  const i = rows.indexOf(document.activeElement as HTMLElement);
  if (i === -1) {
    rows[e.key === 'ArrowDown' ? 0 : rows.length - 1]?.focus();
  } else if (e.key === 'ArrowUp' && i === 0) {
    search?.focus();
  } else {
    rows[Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))]?.focus();
  }
}

export function TokenSelect(props: Props) {
  // Callers pass a fresh onChange each render; a stable one lets the memo below skip re-renders while they type.
  const latest = useRef(props.onChange);
  useLayoutEffect(() => {
    latest.current = props.onChange;
  });
  const onChange = useCallback((s: Symbol) => latest.current(s), []);
  return <TokenSelectView {...props} onChange={onChange} />;
}

const TokenSelectView = memo(function TokenSelectView({
  value,
  onChange,
  exclude,
  label,
  tokens,
  note,
  roll = 6,
  empty = false,
  hotkey = true,
}: Props) {
  const { chain, setChain } = useSession();
  const [open, setOpen] = useState(false);
  // Each opening mounts a fresh picker body, so its search and network filter start over.
  const [opening, setOpening] = useState(0);
  // The "/" hint only shows in the picker that key actually opens, and only where there is a keyboard to press it.
  const [keyHint, setKeyHint] = useState(false);
  const finePointer = useFinePointer();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const escape = useRef<() => boolean>(() => false);
  const token = tokenInfo(value);

  // A layout effect, so the carried token replaces the network's default before the browser paints either.
  useLayoutEffect(() => {
    const pick = carriedPick(chain, label);
    if (!pick) return;
    carry(null);
    if (pick !== exclude) onChange(pick);
    // Runs when the network changes; onChange and exclude are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain, label]);

  const show = () => {
    setKeyHint(hotkey && finePointer && ownsHotkey(HOTKEY, trigger.current));
    setOpening((n) => n + 1);
    setOpen(true);
  };
  useHotkey(HOTKEY, trigger, show, hotkey);
  const close = useCallback(() => setOpen(false), []);
  const pick = useCallback(
    (s: Symbol, on: ChainId) => {
      close();
      // The tap only has to start the sheet's slide down. The new token re-renders the whole swap form (and a new
      // network the whole app), so it waits until that first closing frame has painted and then renders as a
      // transition. Run sooner, its measurements would force the closing frame's style and layout inside it.
      requestAnimationFrame(() =>
        setTimeout(() =>
          startTransition(() => {
            if (on === chain) {
              onChange(s);
              return;
            }
            carry({ chain: on, label, symbol: s });
            // A switch that fails or is refused must not leave the pick waiting, or reaching that network some other
            // way later would apply it.
            void setChain(on).then((switched) => {
              if (!switched) carry(null);
            });
          }),
        ),
      );
    },
    // setChain comes from the session and only matters at the moment of a pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chain, label, onChange, close],
  );

  return (
    <div className="tsel">
      <button
        ref={trigger}
        type="button"
        className={empty ? 'tsel__btn tsel__btn--empty' : 'tsel__btn'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          empty ? `${label}: select token` : `${label}: ${value} on ${chainOf(chain).name}`
        }
        onClick={show}
      >
        <AutoWidth>
          <Swap
            k={empty ? 'empty' : `${value}:${chain}`}
            className="tsel__face"
            y={roll}
            scale={0.96}
          >
            {empty ? (
              <span className="tsel__select">Select token</span>
            ) : (
              <>
                <TokenOnChain symbol={value} size={28} chain={chain} badge={false} />
                <span className="tsel__text">
                  <span className="tsel__sym">{value}</span>
                  <span className="tsel__name">{token.name}</span>
                </span>
              </>
            )}
          </Swap>
        </AutoWidth>
        <AltArrowDownLinear className="tsel__caret" size={20} aria-hidden="true" />
      </button>
      <Overlay
        open={open}
        onClose={close}
        label="Select a token"
        desktop="modal"
        className="tpick"
        initialFocus={search}
        onEscape={() => escape.current()}
      >
        {/* Only rendered while the picker is up, so typing elsewhere on the page never rebuilds the token list. */}
        <TokenPickerBody
          key={opening}
          value={empty ? undefined : value}
          exclude={exclude}
          label={label}
          tokens={tokens}
          note={note}
          onPick={pick}
          onClose={close}
          searchRef={search}
          escapeRef={escape}
          keyHint={keyHint ? HOTKEY : undefined}
        />
      </Overlay>
    </div>
  );
});

/** Stand-ins for rows still being read: logo, name and figure shapes, no text. */
function SkeletonRows({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <li key={`skel:${i}`} className="tpick__skel" aria-hidden="true">
          <span className="tpick__skelicon" />
          <span className="tpick__skeltext">
            <span />
            <span />
          </span>
          <span className="tpick__skelbal" />
        </li>
      ))}
    </>
  );
}

type BodyProps = {
  /** Unset while the trigger is still empty, so its placeholder token is never marked as picked. */
  value: Symbol | undefined;
  exclude: Symbol | undefined;
  label: string;
  tokens: Token[] | undefined;
  note: string | undefined;
  onPick: (s: Symbol, on: ChainId) => void;
  onClose: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
  /** The picker's own Escape step (closing the network menu), read by the Overlay before it closes. */
  escapeRef: RefObject<() => boolean>;
  /** The key that opens this picker, shown at the end of an empty search field. */
  keyHint: string | undefined;
};

/** About a phone screen of token rows (72px each), with headings counted as rows. */
const FIRST_ROWS = 12;

/** Network marks shown on a token that is on several. */
const STACK = 3;

/** Rows that fill the desktop dialog. */
const LONG_LIST = 4;

const TokenPickerBody = memo(function TokenPickerBody({
  value,
  exclude,
  label,
  tokens,
  note,
  onPick,
  onClose,
  searchRef,
  escapeRef,
  keyHint,
}: BodyProps) {
  const { chain, settings, connected, publicByChain, allLoading, loadAllChains } = useSession();
  // On a phone, focusing a field raises the keyboard over the list, so focus only moves there on request.
  const phone = usePhone();
  // The network filter. It only changes what the picker lists; the app switches network when a token is picked.
  // A flow that offers only some tokens opens on its own network, so its short list is not mixed with others.
  const [net, setNet] = useState<NetFilter>(tokens ? chain : 'all');
  const [choosingNet, setChoosingNet] = useState(false);
  const [query, setQuery] = useState('');
  const [netQuery, setNetQuery] = useState('');
  /** The token whose networks are spread out under its row. */
  const [openToken, setOpenToken] = useState<Symbol | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const netList = useRef<HTMLUListElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  // The first frame lays out and paints only a screenful of rows; the rest of the list follows once it has painted,
  // so neither frame carries the whole list on a slow phone.
  const [allRows, setAllRows] = useState(false);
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

  useEffect(() => {
    escapeRef.current = () => {
      if (!choosingNet) return false;
      setChoosingNet(false);
      if (!phone) window.setTimeout(() => searchRef.current?.focus(), 0);
      return true;
    };
    // The sheet can outlive this body for a moment while it closes, and an Escape then must not reach a stale filter.
    return () => {
      escapeRef.current = () => false;
    };
  }, [escapeRef, choosingNet, phone, searchRef]);

  // The network menu is a dropdown under its button: a press anywhere outside the search bar closes it.
  useEffect(() => {
    if (!choosingNet) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setChoosingNet(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [choosingNet]);

  // Opening the picker with a wallet reads its balance on every network, so held tokens can lead the list.
  useEffect(() => {
    if (connected) loadAllChains();
    // Once per opening; loadAllChains is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const all = net === 'all';
  const here = net === chain;
  // The field echoes every keystroke at once; the list filters a beat behind as an interruptible render, so a fast
  // typist never waits on a list rebuild between letters.
  const listQuery = useDeferredValue(query);
  const q = listQuery.trim().toLowerCase();
  const pasted = isAddress(listQuery) ? listQuery.trim() : null;

  // Re-lists when a token is added here or found in the pool.
  const added = useCustomTokens(all ? chain : net);
  const volumes = useFreshVolumes();
  const rows = useMemo(() => {
    if (pasted) return [];
    const matches = (t: Token) =>
      !q || t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q);
    const listed: { chain: ChainId; token: Token }[] =
      net === 'all'
        ? [chain, ...NETWORK_CHOICES.map((c) => c.id).filter((id) => id !== chain)].flatMap((id) =>
            (id === chain && tokens ? tokens : tokensFor(id))
              .filter((token) => !shownByTwin(id, token.symbol, chain))
              .map((token) => ({ chain: id, token })),
          )
        : ((net === chain ? tokens : undefined) ?? tokensFor(net)).map((token) => ({
            chain: net,
            token,
          }));
    const held = (r: { chain: ChainId; token: Token }) =>
      connected ? (publicByChain[r.chain]?.[r.token.symbol] ?? 0) : 0;
    const worth = (r: { chain: ChainId; token: Token }) => usdOf(held(r), r.token.symbol) ?? 0;
    const found = listed.filter((r) => matches(r.token));
    // Tokens the wallet holds lead the list, largest dollar value first. The rest follow by what they traded in the
    // last day; until that is known, or where it is not, they keep the listed order.
    const traded = (r: { chain: ChainId; token: Token }) =>
      volumes.by[r.chain]?.[r.token.symbol]?.volume;
    const mine = found.filter((r) => held(r) > 0).sort((a, b) => worth(b) - worth(a));
    const rest = groupTokens(
      found.filter((r) => held(r) <= 0),
      chain,
      traded,
    );
    return [
      ...mine.map((r) => ({ ...r, nets: [r.chain], balance: held(r), mine: true })),
      ...rest.map((r) => ({ ...r, balance: 0, mine: false })),
    ];
    // `added` is what tokensFor reads: without it a token just added would be missing from the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasted, q, net, chain, tokens, connected, publicByChain, added, volumes]);

  // A pasted contract address is read on the chosen network, or on the current one when every network is shown.
  const lookupNet: ChainId = all ? chain : net;
  const key = pasted ? `${lookupNet}:${pasted.toLowerCase()}` : '';
  const [result, setResult] = useState<{ key: string; token: FoundToken | null } | null>(null);
  useEffect(() => {
    if (!pasted) return;
    let live = true;
    void lookupToken(lookupNet, pasted, settings.rpc || undefined).then((t) => {
      if (live) setResult({ key: `${lookupNet}:${pasted.toLowerCase()}`, token: t });
    });
    return () => {
      live = false;
    };
  }, [pasted, lookupNet, settings.rpc]);
  // The address of a token the list already has picks that row, so nothing is added twice.
  const known: Symbol | undefined = pasted
    ? (poolChain(lookupNet)?.tokens.find((t) => t.address.toLowerCase() === pasted.toLowerCase())
        ?.symbol ?? customTokenAt(lookupNet, pasted)?.label)
    : undefined;
  // Any ERC-20 can be added where a pool is live, unless a flow offers a fixed list (ADR-0047).
  const canAdd = !!poolChain(lookupNet) && !(tokens && lookupNet === chain);
  const add = (token: FoundToken) =>
    onPick(known ?? addCustomToken(lookupNet, describeToken(token)).label, lookupNet);
  const lookup: Lookup = !pasted
    ? { state: 'idle' }
    : result?.key !== key
      ? { state: 'loading' }
      : result.token
        ? { state: 'found', token: result.token }
        : { state: 'none' };

  const netName = all ? 'All networks' : chainOf(net).name;
  const lookupName = chainOf(lookupNet).name;
  const nets = NETWORK_CHOICES.filter((c) =>
    c.name.toLowerCase().includes(netQuery.trim().toLowerCase()),
  );

  const openNets = () => {
    setNetQuery('');
    setChoosingNet(true);
  };
  const chooseNet = (id: NetFilter) => {
    setNet(id);
    setChoosingNet(false);
    setQuery('');
    setOpenToken(null);
    if (!phone) window.setTimeout(() => searchRef.current?.focus(), 0);
  };

  // A long list keeps the dialog at full height while a search shortens it, so its edge never jumps.
  const long = !tokens && tokensFor(all ? chain : net).length > LONG_LIST;
  const quick = useMemo(() => {
    const own = tokens ?? tokensFor(chain);
    return own.length > 1 ? own.slice(0, QUICK_PICKS) : [];
  }, [tokens, chain]);

  // "By volume" is only said when every network listed answered.
  const ranked = rows.every((r) => r.mine || r.token.custom || r.nets.every((n) => volumes.by[n]));
  const ranking = volumes.pending && !q;

  // While the wallet's balances on every network are still being read, placeholder rows hold the place the held
  // tokens will take, so the list does not jump down under the pointer when they arrive.
  const readingMine = connected && allLoading && !q && !rows.some((r) => r.mine);

  const hidden = settings.hideBalances;
  // Rows only change with the list itself or the selection, not with the search bar or the network menu above them.
  const items = useMemo(() => {
    const masked = (text: string) => (hidden ? '••••' : text);
    return rows.flatMap(({ chain: on, token: t, nets, mine, balance }, i) => {
      const address = t.custom?.address ?? NETWORKS[on]?.tokens[t.symbol]?.address;
      const current = on === chain;
      const selected = current && t.symbol === value;
      const first = i === 0 || rows[i - 1]?.mine !== mine;
      const group = first ? (
        <li key={`head:${mine}`} className="tpick__heading" data-flip={`head:${mine}`}>
          {mine ? (
            'Your tokens'
          ) : (
            <>
              <TrendUp width={20} height={20} aria-hidden="true" />
              {ranked || ranking ? 'Tokens by 24H volume' : 'Popular tokens'}
            </>
          )}
        </li>
      ) : null;
      if (ranking && !mine) return group ? [group] : [];
      const several = nets.length > 1;
      const key = several ? `all:${t.symbol}` : `${on}:${t.symbol}`;
      const expanded = several && openToken === t.symbol;
      const toggle = () => setOpenToken(expanded ? null : t.symbol);
      const row = (
        <li key={key} data-flip={key} data-row="" className={several ? 'tpick__multi' : undefined}>
          <button
            type="button"
            className="tpick__row"
            data-token={`${on}:${t.symbol}`}
            aria-current={selected || undefined}
            disabled={current && t.symbol === exclude}
            // A tap takes the token on the current network; where it is only on others, it asks which.
            aria-expanded={several && !current ? expanded : undefined}
            onClick={() => (several && !current ? toggle() : onPick(t.symbol, on))}
            onKeyDown={(e) => walkRows(e, list.current, searchRef.current)}
          >
            <TokenOnChain symbol={t.symbol} size={40} chain={on} badge={!several} />
            <span className="tpick__text">
              {/* A token's own contract picks its name, so an unlisted one leads with the label that carries its address. */}
              <span className="tpick__sym">
                <span>{t.custom ? t.symbol : t.name}</span>
                {t.custom && copiesListed(t.custom) && (
                  <DangerCircleBold
                    className="fakemark"
                    size={20}
                    role="img"
                    aria-label="Possible impersonator"
                  />
                )}
              </span>
              <span className="tpick__sub">
                {t.custom ? t.name : t.symbol}
                {several ? (
                  <span className="tpick__addr">{nets.length} networks</span>
                ) : (
                  address && <span className="tpick__addr">{short(address)}</span>
                )}
              </span>
            </span>
            {several ? null : balance > 0 ? (
              <span className="tpick__bal">
                {/* A token Moor does not list has no price, so its amount stands alone. */}
                {!t.custom && <b>{masked(worthText(usdOf(balance, t.symbol)))}</b>}
                <span>{masked(shortAmount(balance))}</span>
              </span>
            ) : (
              t.category && <span className="tpick__tag">{t.category}</span>
            )}
          </button>
          {several && (
            <button
              type="button"
              className="tpick__where"
              aria-label={`${t.symbol} on ${nets.length} networks`}
              aria-expanded={expanded}
              onClick={toggle}
              onKeyDown={(e) => walkRows(e, list.current, searchRef.current)}
            >
              <span className="tpick__stack">
                {nets
                  .filter((n) => n !== 'local')
                  .slice(0, STACK)
                  .map((n) => (
                    <ChainMark key={n} id={n} size={20} />
                  ))}
              </span>
              <AltArrowDownLinear size={16} aria-hidden="true" />
            </button>
          )}
        </li>
      );
      const choices = expanded
        ? nets.map((n) => (
            <li key={`${n}:${t.symbol}`} data-flip={`${n}:${t.symbol}`} data-row="">
              <button
                type="button"
                className="tpick__row tpick__row--on"
                data-token={`${n}:${t.symbol}`}
                aria-current={(n === chain && t.symbol === value) || undefined}
                disabled={n === chain && t.symbol === exclude}
                onClick={() => onPick(t.symbol, n)}
                onKeyDown={(e) => walkRows(e, list.current, searchRef.current)}
              >
                <ChainMark id={n} size={24} />
                <span className="tpick__on">{chainOf(n).name}</span>
                {NETWORKS[n]?.tokens[t.symbol] && (
                  <span className="tpick__addr">
                    {short(NETWORKS[n].tokens[t.symbol]!.address)}
                  </span>
                )}
              </button>
            </li>
          ))
        : [];
      return group ? [group, row, ...choices] : [row, ...choices];
    });
  }, [rows, chain, value, exclude, hidden, onPick, searchRef, ranked, ranking, openToken]);
  const shown = useMemo(() => (allRows ? items : items.slice(0, FIRST_ROWS)), [allRows, items]);
  // A search or a balance arriving moves rows: they glide to their new places and new ones rise in.
  useListFlip(list, shown);
  const glow = useRef<HTMLLIElement>(null);
  useRowGlow(list, glow, !pasted);
  // A token opened near the bottom edge brings its networks into view.
  useEffect(() => {
    if (!openToken) return;
    const rows = list.current?.querySelectorAll<HTMLElement>('.tpick__row--on');
    rows?.[rows.length - 1]?.scrollIntoView({
      block: 'nearest',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, [openToken]);

  return (
    <>
      <div className="tpick__head">
        <h2>Select a token</h2>
        <button
          type="button"
          className="tpick__icon tpick__close"
          aria-label="Close"
          onClick={onClose}
        >
          <CloseLinear size={24} aria-hidden="true" />
        </button>
      </div>

      <div className="tpick__bar" ref={bar}>
        <div className="tpick__search">
          <MagnifierLinear size={20} aria-hidden="true" />
          <input
            ref={searchRef}
            type="text"
            inputMode="search"
            placeholder="Search or paste address"
            name="token-search"
            autoComplete="off"
            spellCheck={false}
            aria-label="Search tokens"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpenToken(null);
            }}
            onKeyDown={(e) => walkRows(e, list.current, e.currentTarget)}
          />
          {keyHint && !query && (
            <kbd className="tpick__kbd" aria-hidden="true">
              {keyHint}
            </kbd>
          )}
          <Pop show={!!query} className="tpick__pop">
            <button
              type="button"
              className="tpick__clear"
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
            >
              <CloseLinear size={16} aria-hidden="true" />
            </button>
          </Pop>
          <button
            type="button"
            className="tpick__net"
            data-tip={netName}
            aria-label={`Network: ${netName}`}
            aria-haspopup="true"
            aria-expanded={choosingNet}
            onClick={() => (choosingNet ? setChoosingNet(false) : openNets())}
          >
            <Swap k={net} className="tpick__netmark" y={0} scale={0.9} enter={0.16}>
              {all ? <AllNetworksMark size={22} /> : <ChainMark id={net} size={20} />}
            </Swap>
            <AltArrowDownLinear size={16} aria-hidden="true" />
          </button>
        </div>
        <AnimatePresence>
          {choosingNet && (
            <m.div className="tnets" role="group" aria-label="Network" {...NET_MENU}>
              <label className="tnets__search">
                <MagnifierLinear size={20} aria-hidden="true" />
                <input
                  type="text"
                  placeholder="Search networks"
                  aria-label="Search networks"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus={!phone}
                  value={netQuery}
                  onChange={(e) => setNetQuery(e.target.value)}
                  onKeyDown={(e) => walkRows(e, netList.current, e.currentTarget)}
                />
              </label>
              <ul className="tnets__list" ref={netList}>
                {!netQuery.trim() && (
                  <>
                    <li>
                      <button
                        type="button"
                        className="tnets__row"
                        aria-pressed={all}
                        onClick={() => chooseNet('all')}
                        onKeyDown={(e) => walkRows(e, netList.current, null)}
                      >
                        <AllNetworksMark size={22} />
                        <span className="tnets__name">All networks</span>
                      </button>
                    </li>
                    <li className="tnets__heading" aria-hidden="true">
                      Networks
                    </li>
                  </>
                )}
                {nets.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="tnets__row"
                      title={c.name}
                      aria-pressed={c.id === net}
                      onClick={() => chooseNet(c.id)}
                      onKeyDown={(e) => walkRows(e, netList.current, null)}
                    >
                      <ChainMark id={c.id} size={22} />
                      <span className="tnets__name">{c.name}</span>
                    </button>
                  </li>
                ))}
                {nets.length === 0 && (
                  <li className="tnets__none">No network matches “{netQuery}”.</li>
                )}
              </ul>
            </m.div>
          )}
        </AnimatePresence>
      </div>
      <Reveal show={!!note && !q && (here || all)}>
        <p className="tpick__note">{note}</p>
      </Reveal>
      <AnimatePresence mode="popLayout" initial={false}>
        {pasted ? (
          <m.div key="found" className="tpick__found" aria-live="polite" {...blockFade}>
            <AutoHeight>
              <Swap k={lookup.state} as="div" enter={0.18} exit={0.1}>
                {lookup.state === 'loading' && (
                  <p className="tpick__none tpick__reading">
                    Reading the contract on {lookupName}…
                  </p>
                )}
                {lookup.state === 'none' && (
                  <p className="tpick__none">
                    No token at this address on {lookupName}.{' '}
                    <button type="button" className="tpick__link" onClick={openNets}>
                      Try another network
                    </button>
                  </p>
                )}
                {lookup.state === 'found' && (
                  <>
                    <div className="tpick__hit">
                      {known ? (
                        <TokenOnChain symbol={known} size={48} chain={lookupNet} />
                      ) : (
                        <span className="tpick__blank" aria-hidden="true" />
                      )}
                      <span className="tpick__text">
                        <span className="tpick__sym">
                          <span>{lookup.token.name}</span>
                          {!known && copiesListed(lookup.token) && (
                            <ImpersonatorMark symbol={lookup.token.symbol} />
                          )}
                        </span>
                        <span className="tpick__sub">
                          {lookup.token.symbol}
                          {!canAdd && ` · ${lookupName}`}
                          <span className="tpick__addr">{short(lookup.token.address)}</span>
                        </span>
                      </span>
                      {canAdd ? (
                        <button
                          type="button"
                          className="tpick__add"
                          disabled={!!known && lookupNet === chain && known === exclude}
                          onClick={() => add(lookup.token)}
                        >
                          {known ? 'Select' : 'Add token'}
                        </button>
                      ) : (
                        <span className="tpick__soon">Swaps soon</span>
                      )}
                    </div>
                  </>
                )}
              </Swap>
            </AutoHeight>
          </m.div>
        ) : (
          <m.div key={net} className="tpick__body" {...blockFade}>
            {all && !q && quick.length > 0 && (
              <div className="tpick__quick" role="group" aria-label="Quick picks">
                {quick.map((t) => (
                  <button
                    key={t.symbol}
                    type="button"
                    className="tpick__chip"
                    aria-label={`${t.symbol} on ${chainOf(chain).name}`}
                    aria-current={t.symbol === value || undefined}
                    disabled={t.symbol === exclude}
                    onClick={() => onPick(t.symbol, chain)}
                  >
                    <TokenIcon symbol={t.symbol} size={20} />
                    <span>{t.symbol}</span>
                  </button>
                ))}
              </div>
            )}
            <Reveal show={rows.length === 0}>
              <p className="tpick__none">No token matches “{listQuery}”.</p>
            </Reveal>
            {readingMine && (
              <p className="sr-only" role="status">
                Reading your balances
              </p>
            )}
            <ul className="tpick__list" ref={list} aria-label={label} data-long={long || undefined}>
              <li className="tpick__glow" ref={glow} aria-hidden="true" />
              {readingMine && <SkeletonRows count={2} />}
              {shown}
              {ranking && <SkeletonRows count={7} />}
            </ul>
            {!phone && <TokenPeek list={list} />}
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
});
