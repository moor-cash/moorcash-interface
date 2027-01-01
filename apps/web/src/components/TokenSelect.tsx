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
  CoinsBold,
  CopyLinear,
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
import { tokenAddressText } from '../lib/addressText';
import { NETWORKS } from '../lib/onchain';
import { SOLANA_CHAIN } from '../lib/solanaChain';
import { mintIn, SOLANA_LISTED, type BridgeToken } from '../lib/bridge';
import { useSession } from '../lib/session';
import { isAddress } from '../lib/tokenLookup';
import { useFreshVolumes } from '../lib/tokenVolumes';
import {
  addCustomToken,
  markPublic,
  customToken,
  isChecked,
  plainSymbol,
  rememberChecked,
  useCustomTokens,
  type CustomToken,
} from '../lib/tokens';
import { exitTween, POPOVER, SPRING, tween, useFinePointer, usePhone } from '../lib/motion';
import { matchOf, buttonSymbol, rowName, shortAddress } from '../lib/tokenRows';
import { ownsHotkey, useHotkey } from '../lib/shortcuts';
import { ChainMark, TokenIcon } from './Logos';
import { Overlay } from './Overlay';
import { PastedToken } from './PastedToken';
import { PastedOnSolana, SolanaRow, SolanaTokenMark, type OnSolana } from './SolanaToken';
import { TokenCheck, type Unchecked } from './TokenCheck';
import { TokenOnChain } from './TokenOnChain';
import { TokenPeek } from './TokenPeek';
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
  /** Whose balances lead the list: the wallet's, or the private ones where that is what gets spent. */
  held?: 'wallet' | 'private';
  /** Tokens on Solana offered next to this network's, where what is bought can go to a wallet there. */
  onSolana?: OnSolana | undefined;
  across?: Across | undefined;
};

/** A token on another network than the one on screen. */
export type TokenThere = { chain: ChainId; symbol: Symbol };
/** For a side whose token can be on another network: picking one there leaves the app on this one. */
export type Across = {
  value: TokenThere | null;
  reaches: (id: ChainId) => boolean;
  onPick: (token: TokenThere) => void;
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
const QUICK_PICKS = 5;

/** Kinds a row names, so a stock is never taken for a coin. */
const TAGGED = new Set<string>(['Stocks', 'ETFs']);

/** What a balance is worth; dust reads as under a cent, never as nothing. */
const worthText = (n: number | null) => (n !== null && n > 0 && n < 0.01 ? '<$0.01' : usdText(n));

/** Arrow keys walk the rows of a list; Up from the first row goes back to the search field. */
function walkRows(
  e: KeyboardEvent<HTMLElement>,
  list: HTMLElement | null,
  search: HTMLInputElement | null,
) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = Array.from(
    list?.querySelectorAll<HTMLElement>('button:not(:disabled, .tpick__top *)') ?? [],
  );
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
  held = 'wallet',
  onSolana,
  across,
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
  const bridged = onSolana?.value ?? null;
  const shown: TokenThere = across?.value ?? { chain, symbol: value };
  const token = bridged ?? tokenInfo(shown.symbol);
  const address = bridged ? bridged.mint : tokenInfo(shown.symbol).custom?.address;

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
  const [asked, setAsked] = useState<Unchecked | null>(null);
  const closeThen = useCallback(
    (apply: () => void) => {
      close();
      // The tap only has to start the sheet's slide down. The new token re-renders the whole swap form (and a new
      // network the whole app), so it waits until that first closing frame has painted and then renders as a
      // transition. Run sooner, its measurements would force the closing frame's style and layout inside it.
      requestAnimationFrame(() => setTimeout(() => startTransition(apply)));
    },
    [close],
  );
  const commit = useCallback(
    (s: Symbol, on: ChainId) =>
      closeThen(() => {
        if (on === chain) {
          onChange(s);
          return;
        }
        if (across?.reaches(on)) {
          across.onPick({ chain: on, symbol: s });
          return;
        }
        carry({ chain: on, label, symbol: s });
        // A switch that fails or is refused must not leave the pick waiting, or reaching that network some other
        // way later would apply it.
        void setChain(on).then((switched) => {
          if (!switched) carry(null);
        });
      }),
    // setChain comes from the session and only matters at the moment of a pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chain, label, onChange, across, closeThen],
  );
  const solanaTokens = useMemo(
    () =>
      onSolana && {
        ...onSolana,
        onPick: (t: BridgeToken) => closeThen(() => onSolana.onPick(t)),
      },
    [onSolana, closeThen],
  );
  const pick = useCallback(
    (s: Symbol, on: ChainId, found?: CustomToken) => {
      const unlisted = found ?? customToken(s);
      if (unlisted && held === 'wallet') markPublic(on, unlisted.address);
      if (unlisted && !isChecked(on, unlisted.address)) setAsked({ token: unlisted, chain: on });
      else commit(found ? addCustomToken(on, found).label : s, on);
    },
    [commit, held, setAsked],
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
          empty
            ? `${label}: select token`
            : bridged
              ? `${label}: ${bridged.symbol} on Solana`
              : `${label}: ${plainSymbol(shown.symbol)}${address ? ` ${shortAddress(address)}` : ''} on ${chainOf(shown.chain).name}`
        }
        title={address && tokenAddressText(address)}
        onClick={show}
      >
        <AutoWidth>
          <Swap
            k={empty ? 'empty' : bridged ? bridged.mint : `${shown.symbol}:${shown.chain}`}
            className="tsel__face"
            y={roll}
            scale={0.96}
          >
            {empty ? (
              <span className="tsel__select">Select token</span>
            ) : (
              <>
                {bridged ? (
                  <SolanaTokenMark token={bridged} size={28} />
                ) : (
                  <TokenOnChain symbol={shown.symbol} size={28} chain={shown.chain} />
                )}
                <span className="tsel__text">
                  <span className="tsel__sym">
                    {buttonSymbol(bridged ? bridged.symbol : plainSymbol(shown.symbol))}
                  </span>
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
          picked={empty || bridged ? undefined : shown}
          exclude={exclude}
          label={label}
          tokens={tokens}
          note={note}
          holder={held}
          onPick={pick}
          onClose={close}
          searchRef={search}
          escapeRef={escape}
          keyHint={keyHint ? HOTKEY : undefined}
          onSolana={solanaTokens}
        />
      </Overlay>
      <TokenCheck
        asked={asked}
        onBack={() => setAsked(null)}
        onContinue={({ token: t, chain: on }, quiet) => {
          if (quiet) rememberChecked(on, t.address);
          setAsked(null);
          commit(addCustomToken(on, t).label, on);
        }}
      />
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
  picked: TokenThere | undefined;
  exclude: Symbol | undefined;
  label: string;
  tokens: Token[] | undefined;
  note: string | undefined;
  holder: 'wallet' | 'private';
  onPick: (s: Symbol, on: ChainId, found?: CustomToken) => void;
  onClose: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
  /** The picker's own Escape step (closing the network menu), read by the Overlay before it closes. */
  escapeRef: RefObject<() => boolean>;
  /** The key that opens this picker, shown at the end of an empty search field. */
  keyHint: string | undefined;
  onSolana: OnSolana | undefined;
};

/** One line of the list. Those that go to a wallet on Solana carry the bridge's own record of the token. */
type Listed = { chain: ChainId; token: Token; bridged?: BridgeToken };

const listedOnSolana = ({ value }: OnSolana): Listed[] => {
  // One picked by its address stays in the list while it is the one on the form.
  const picked = value && !SOLANA_LISTED.some((t) => t.mint === value.mint) ? [value] : [];
  return [...SOLANA_LISTED, ...picked].map((t) => ({
    chain: 'solana',
    token: { symbol: t.symbol, name: t.name || t.symbol, decimals: t.decimals },
    bridged: t,
  }));
};

/** About a phone screen of token rows (72px each), with headings counted as rows. */
const FIRST_ROWS = 12;

/** Rows that fill the desktop dialog. */
const LONG_LIST = 4;

const TIP_KEY = 'moor:picker-tip:v1';

const tipDismissed = () => {
  try {
    return localStorage.getItem(TIP_KEY) !== null;
  } catch {
    return false;
  }
};

/** The one hint at the top of the list, until it is dismissed on this device. */
function PasteTip({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="tpick__tip">
      <CopyLinear size={24} aria-hidden="true" />
      <p>
        <b>Looking for a newer token?</b>
        <span>Paste its contract address above.</span>
      </p>
      <button type="button" aria-label="Dismiss" onClick={onDismiss}>
        <CloseLinear size={20} aria-hidden="true" />
      </button>
    </div>
  );
}

const TokenPickerBody = memo(function TokenPickerBody({
  picked,
  exclude,
  label,
  tokens,
  note,
  holder,
  onPick,
  onClose,
  searchRef,
  escapeRef,
  keyHint,
  onSolana,
}: BodyProps) {
  const { chain, settings, connected, publicByChain, privateByChain, allLoading, loadAllChains } =
    useSession();
  const fromWallet = holder === 'wallet';
  const balances = fromWallet ? publicByChain : privateByChain;
  // On a phone, focusing a field raises the keyboard over the list, so focus only moves there on request.
  const phone = usePhone();
  // The network filter. It only changes what the picker lists; the app switches network when a token is picked.
  // A flow that offers only some tokens opens on its own network, so its short list is not mixed with others.
  const [net, setNet] = useState<NetFilter>(tokens ? chain : 'all');
  const [choosingNet, setChoosingNet] = useState(false);
  const [query, setQuery] = useState('');
  const [netQuery, setNetQuery] = useState('');
  const [tip, setTip] = useState(() => !tipDismissed());
  const dismissTip = () => {
    setTip(false);
    if (!phone) searchRef.current?.focus();
    try {
      localStorage.setItem(TIP_KEY, 'dismissed');
    } catch {
      // Storage is blocked: the hint returns with the next picker.
    }
  };
  const list = useRef<HTMLUListElement>(null);
  // Two lists overlap while the network filter crossfades; the one leaving must not clear the ref of the one arriving.
  const setList = useCallback((el: HTMLUListElement | null) => {
    if (el) list.current = el;
  }, []);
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
    if (connected && fromWallet) loadAllChains();
    // Once per opening; loadAllChains is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, fromWallet]);

  const all = net === 'all';
  const here = net === chain;
  // The field echoes every keystroke at once; the list filters a beat behind as an interruptible render, so a fast
  // typist never waits on a list rebuild between letters.
  const listQuery = useDeferredValue(query);
  const q = listQuery.trim().toLowerCase();
  // An address on Solana is a token of the pool there, or of the wallet a swap through the bridge pays out to.
  const typedMint = mintIn(listQuery);
  const mint = onSolana ? typedMint : null;
  const coin = !onSolana && SOLANA_CHAIN ? typedMint : null;
  const pasted = isAddress(listQuery) ? listQuery.trim() : coin;
  const choices = useMemo(
    () =>
      onSolana && !NETWORK_CHOICES.some((c) => c.id === 'solana')
        ? [...NETWORK_CHOICES, chainOf('solana')]
        : NETWORK_CHOICES,
    [onSolana],
  );

  // Re-lists when a token is added here or found in the pool.
  const added = useCustomTokens(all ? chain : net);
  const volumes = useFreshVolumes();
  const rows = useMemo(() => {
    if (pasted || mint) return [];
    const listedOn = (id: ChainId): Listed[] =>
      id === 'solana' && onSolana
        ? listedOnSolana(onSolana)
        : ((id === chain ? tokens : undefined) ?? tokensFor(id)).map((token) => ({
            chain: id,
            token,
          }));
    const listed =
      net === 'all'
        ? [chain, ...choices.map((c) => c.id).filter((id) => id !== chain)].flatMap((id) =>
            listedOn(id).filter((r) => !shownByTwin(id, r.token.symbol, chain)),
          )
        : listedOn(net);
    // What goes to a wallet on Solana never comes out of the balance here, so none is named beside it.
    const held = (r: Listed) =>
      connected && !r.bridged ? (balances[r.chain]?.[r.token.symbol] ?? 0) : 0;
    const worth = (r: Listed) => usdOf(held(r), r.token.symbol) ?? 0;
    const nets = new Map<Symbol, number>();
    for (const { token } of listed) nets.set(token.symbol, (nets.get(token.symbol) ?? 0) + 1);
    const name = (r: Listed) => rowName(r.chain, r.token, nets.get(r.token.symbol)! > 1);
    const match = new Map(listed.map((r) => [r, matchOf(r.token, q, name(r))]));
    const found = listed.filter((r) => match.get(r) !== null);
    // Tokens the wallet holds lead the list, largest dollar value first. The rest follow by what they traded in the
    // last day; until that is known, or where it is not, they keep the listed order. A search puts the closest
    // matches first in both.
    const traded = (r: Listed) => volumes.by[r.chain]?.[r.token.symbol]?.volume;
    const closest = (a: Listed, b: Listed) => match.get(a)! - match.get(b)!;
    const mine = found
      .filter((r) => held(r) > 0)
      .sort((a, b) => closest(a, b) || worth(b) - worth(a));
    const rest = found
      .filter((r) => held(r) <= 0)
      .sort((a, b) => closest(a, b) || (traded(b) ?? -1) - (traded(a) ?? -1));
    // Tokens on Solana keep a heading of their own, so nobody takes one for a token of this network. A search is one list.
    const away = q ? [] : rest.filter((r) => r.bridged);
    return [
      ...mine.map((r) => ({ ...r, name: name(r), balance: held(r), group: 'mine' as const })),
      ...away.map((r) => ({ ...r, name: name(r), balance: 0, group: 'solana' as const })),
      ...rest
        .filter((r) => q || !r.bridged)
        .map((r) => ({ ...r, name: name(r), balance: 0, group: 'rest' as const })),
    ];
    // `added` is what tokensFor reads: without it a token just added would be missing from the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasted, mint, onSolana, choices, q, net, chain, tokens, connected, balances, added, volumes]);

  // A pasted address is read on the chosen network, or on all that write one like it, the current one listed first.
  const lookupNets = useMemo<ChainId[]>(() => {
    if (net !== 'all') return [net];
    if (coin) return ['solana'];
    const others = NETWORK_CHOICES.map((c) => c.id).filter((id) => id !== chain);
    return [chain, ...others].filter((id) => id !== 'solana');
  }, [net, chain, coin]);

  const netName = all ? 'All networks' : chainOf(net).name;
  const nets = choices.filter((c) => c.name.toLowerCase().includes(netQuery.trim().toLowerCase()));

  const openNets = () => {
    setNetQuery('');
    setChoosingNet(true);
  };
  const chooseNet = (id: NetFilter) => {
    setNet(id);
    setChoosingNet(false);
    setQuery('');
    if (!phone) window.setTimeout(() => searchRef.current?.focus(), 0);
  };

  // A long list keeps the dialog at full height while a search shortens it, so its edge never jumps.
  const long = !tokens && tokensFor(all ? chain : net).length > LONG_LIST;
  const quick = useMemo(() => {
    const own = tokens ?? tokensFor(chain);
    return own.length > 1 ? own.slice(0, QUICK_PICKS) : [];
  }, [tokens, chain]);

  const showTip = tip && !q && !tokens;
  const showQuick = all && !q && quick.length > 0;

  // "By volume" is only said when every network listed answered.
  const ranked = rows.every((r) => r.group !== 'rest' || r.token.custom || volumes.by[r.chain]);
  const ranking = volumes.pending && !q;

  // While the wallet's balances on every network are still being read, placeholder rows hold the place the held
  // tokens will take, so the list does not jump down under the pointer when they arrive.
  const readingMine =
    connected && fromWallet && allLoading && !q && !rows.some((r) => r.group === 'mine');

  const hidden = settings.hideBalances;
  // Rows only change with the list itself or the selection, not with the search bar or the network menu above them.
  const items = useMemo(() => {
    const masked = (text: string) => (hidden ? '••••' : text);
    const onRowKey = (e: KeyboardEvent<HTMLElement>) =>
      walkRows(e, list.current, searchRef.current);
    return rows.flatMap(({ chain: on, token: t, name, group: part, balance, bridged }, i) => {
      const address = t.custom?.address ?? NETWORKS[on]?.tokens[t.symbol]?.address;
      const current = on === chain;
      const selected = on === picked?.chain && t.symbol === picked.symbol;
      const first = i === 0 || rows[i - 1]?.group !== part;
      const group = first ? (
        <li key={`head:${part}`} className="tpick__heading">
          {part === 'mine' ? (
            <>
              <CoinsBold size={16} aria-hidden="true" />
              {fromWallet ? 'Your tokens' : 'Your private balance'}
            </>
          ) : part === 'solana' ? (
            <>
              <ChainMark id="solana" size={16} />
              On Solana
            </>
          ) : q ? (
            <>
              <MagnifierLinear size={16} aria-hidden="true" />
              Search results
            </>
          ) : (
            <>
              <TrendUp width={16} height={16} aria-hidden="true" />
              {ranked || ranking ? 'Tokens by 24H volume' : 'Popular tokens'}
            </>
          )}
        </li>
      ) : null;
      if (ranking && part === 'rest') return group ? [group] : [];
      const key = bridged ? bridged.mint : `${on}:${t.symbol}`;
      const row = bridged ? (
        <li key={key}>
          <SolanaRow
            token={bridged}
            name={name}
            selected={bridged.mint === onSolana?.value?.mint}
            onPick={(token) => onSolana?.onPick(token)}
            onKeyDown={onRowKey}
          />
        </li>
      ) : (
        <li key={key}>
          <button
            type="button"
            className="tpick__row"
            data-token={`${on}:${t.symbol}`}
            aria-current={selected || undefined}
            disabled={current && t.symbol === exclude}
            onClick={() => onPick(t.symbol, on)}
            onKeyDown={onRowKey}
          >
            <TokenOnChain symbol={t.symbol} size={40} chain={on} />
            <span className="tpick__text">
              <span className="tpick__sym">
                <span>{name}</span>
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
                <span>{plainSymbol(t.symbol)}</span>
                {address ? <span className="tpick__addr">{shortAddress(address)}</span> : null}
              </span>
            </span>
            {balance > 0 ? (
              <span className="tpick__bal">
                {/* A token Moor does not list has no price, so its amount stands alone. */}
                {!t.custom && <b>{masked(worthText(usdOf(balance, t.symbol)))}</b>}
                <span>{masked(shortAmount(balance))}</span>
              </span>
            ) : (
              TAGGED.has(t.category ?? '') && <span className="tpick__tag">{t.category}</span>
            )}
          </button>
        </li>
      );
      return group ? [group, row] : [row];
    });
  }, [
    rows,
    chain,
    picked,
    exclude,
    hidden,
    onPick,
    searchRef,
    ranked,
    ranking,
    q,
    fromWallet,
    onSolana,
  ]);
  const shown = useMemo(() => (allRows ? items : items.slice(0, FIRST_ROWS)), [allRows, items]);
  // A new search starts at its closest match, wherever the list was scrolled to.
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [q]);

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
            onChange={(e) => setQuery(e.target.value)}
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
            <PastedToken
              key={`${net}:${coin ?? pasted.toLowerCase()}`}
              address={pasted}
              networks={lookupNets}
              chain={chain}
              fixed={!!tokens}
              exclude={exclude}
              rpc={settings.rpc || undefined}
              onPick={onPick}
              onChooseNetwork={openNets}
              listRef={setList}
              onRowKey={(e) => walkRows(e, list.current, searchRef.current)}
            />
          </m.div>
        ) : mint && onSolana ? (
          <m.div key="on-solana" className="tpick__body" aria-live="polite" {...blockFade}>
            <PastedOnSolana
              key={mint}
              mint={mint}
              tokens={onSolana}
              listRef={setList}
              onRowKey={(e) => walkRows(e, list.current, searchRef.current)}
            />
          </m.div>
        ) : (
          <m.div key={net} className="tpick__body" {...blockFade}>
            <Reveal show={rows.length === 0}>
              <p className="tpick__none">No token matches “{listQuery}”.</p>
            </Reveal>
            {readingMine && (
              <p className="sr-only" role="status">
                Reading your balances
              </p>
            )}
            <ul
              className="tpick__list"
              ref={setList}
              aria-label={label}
              data-long={long || undefined}
            >
              {/* These scroll away with the rows, so a short dialog still gives the list its whole height. */}
              {(showTip || showQuick) && (
                <li className="tpick__top">
                  {showTip && <PasteTip onDismiss={dismissTip} />}
                  {showQuick && (
                    <div className="tpick__quick" role="group" aria-label="Quick picks">
                      {quick.map((t) => (
                        <button
                          key={t.symbol}
                          type="button"
                          className="tpick__chip"
                          aria-label={`${t.symbol} on ${chainOf(chain).name}`}
                          aria-current={
                            (t.symbol === picked?.symbol && picked.chain === chain) || undefined
                          }
                          disabled={t.symbol === exclude}
                          onClick={() => onPick(t.symbol, chain)}
                        >
                          <TokenIcon symbol={t.symbol} size={24} />
                          <span>{t.symbol}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              )}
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
