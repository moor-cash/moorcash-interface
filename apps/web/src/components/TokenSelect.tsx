import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AltArrowDownLinear, CloseLinear, MagnifierLinear } from './icons';

import {
  chainOf,
  NETWORK_CHOICES,
  tokenInfo,
  tokensFor,
  type ChainId,
  type Symbol,
  type Token,
} from '../lib/market';
import { NETWORKS } from '../lib/onchain';
import { useSession } from '../lib/session';
import { isAddress, lookupToken, type FoundToken } from '../lib/tokenLookup';
import { DURATION, EASE_OUT, SPRING, usePhone } from '../lib/motion';
import { ChainMark, TokenIcon } from './Logos';
import { InfoTip } from './InfoTip';
import { Mark } from './Mark';
import { Overlay } from './Overlay';
import { AutoHeight } from './AutoHeight';
import { AutoWidth, Pop, Reveal, Swap } from './Presence';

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
};

/**
 * A token picked on another network. The trade form resets its tokens when the network changes, so the pick waits
 * here and the matching picker applies it before the new network's card is painted.
 */
let carried: { chain: ChainId; label: string; symbol: Symbol } | null = null;
const carry = (pick: typeof carried) => {
  carried = pick;
};

/** "All networks": four chain marks in a 2x2 grid, the way the network filter shows it. */
function AllNetworksMark({ size }: { size: number }) {
  const cell = Math.round(size * 0.46);
  return (
    <span className="tallnets" style={{ width: size, height: size }} aria-hidden="true">
      {NETWORK_CHOICES.slice(0, 4).map((c) => (
        <ChainMark key={c.id} id={c.id} size={cell} />
      ))}
    </span>
  );
}

type NetFilter = ChainId | 'all';

/** A token logo with the network it lives on, as a small badge on its corner. */
function TokenOnChain({ symbol, size, chain }: { symbol: Symbol; size: number; chain: ChainId }) {
  return (
    <span className="tchain" style={{ width: size, height: size }}>
      <TokenIcon symbol={symbol} size={size} />
      <span className="tchain__badge">
        <ChainMark id={chain} size={Math.round(size * 0.42)} />
      </span>
    </span>
  );
}

// The token list and the address lookup crossfade as whole blocks when the network or the mode changes.
const blockFade = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } },
};

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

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

export function TokenSelect({ value, onChange, exclude, label, tokens, note, roll = 6 }: Props) {
  const { chain, setChain, settings } = useSession();
  // On a phone, focusing a field raises the keyboard over the list, so focus only moves there on request.
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  // The network filter. It only changes what the picker lists; the app switches network when a token is picked.
  const [net, setNet] = useState<NetFilter>(tokens ? chain : 'all');
  const [choosingNet, setChoosingNet] = useState(false);
  // Rows stagger in only when the list changes network, not every time the picker opens.
  const [stagger, setStagger] = useState(false);
  const [query, setQuery] = useState('');
  const [netQuery, setNetQuery] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const netList = useRef<HTMLUListElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  // The network menu is a dropdown under its button: a press anywhere outside the search bar closes it.
  useEffect(() => {
    if (!choosingNet) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setChoosingNet(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [choosingNet]);
  const token = tokenInfo(value);

  // A layout effect, so the carried token replaces the network's default before the browser paints either.
  useLayoutEffect(() => {
    if (carried?.chain !== chain || carried.label !== label) return;
    const pick = carried.symbol;
    carry(null);
    if (pick !== exclude) onChange(pick);
    // Runs when the network changes; onChange and exclude are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain, label]);

  const all = net === 'all';
  const here = net === chain;
  const q = query.trim().toLowerCase();
  const pasted = isAddress(query) ? query.trim() : null;
  const matches = (t: Token) =>
    !q || t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q);
  // With every network shown, the current network's tokens come first, then each other network in menu order.
  const listed: { chain: ChainId; token: Token }[] = all
    ? [chain, ...NETWORK_CHOICES.map((c) => c.id).filter((id) => id !== chain)].flatMap((id) =>
        (id === chain && tokens ? tokens : tokensFor(id)).map((token) => ({ chain: id, token })),
      )
    : ((here ? tokens : undefined) ?? tokensFor(net)).map((token) => ({ chain: net, token }));
  const rows = pasted ? [] : listed.filter((r) => matches(r.token));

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
  const lookup: Lookup = !pasted
    ? { state: 'idle' }
    : result?.key !== key
      ? { state: 'loading' }
      : result.token
        ? { state: 'found', token: result.token }
        : { state: 'none' };

  const netName = all ? 'All networks' : chainOf(net).name;
  const lookupName = chainOf(lookupNet).name;
  const addressOf = (id: ChainId, s: Symbol) => NETWORKS[id]?.tokens[s]?.address;
  const nets = NETWORK_CHOICES.filter((c) =>
    c.name.toLowerCase().includes(netQuery.trim().toLowerCase()),
  );

  const show = () => {
    setQuery('');
    // A flow that offers only some tokens opens on its own network, so its short list is not mixed with others.
    setNet(tokens ? chain : 'all');
    setChoosingNet(false);
    setStagger(false);
    setOpen(true);
  };
  const close = () => setOpen(false);
  const pick = (s: Symbol, on: ChainId) => {
    close();
    if (on === chain) {
      onChange(s);
      return;
    }
    carry({ chain: on, label, symbol: s });
    void setChain(on);
  };
  const openNets = () => {
    setNetQuery('');
    setChoosingNet(true);
  };
  const chooseNet = (id: NetFilter) => {
    setStagger(id !== net);
    setNet(id);
    setChoosingNet(false);
    setQuery('');
    if (!phone) window.setTimeout(() => search.current?.focus(), 0);
  };

  return (
    <div className="tsel">
      <button
        type="button"
        className="tsel__btn"
        ref={trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${value} on ${chainOf(chain).name}`}
        onClick={show}
      >
        <AutoWidth>
          <Swap k={`${value}:${chain}`} className="tsel__face" y={roll} scale={0.96}>
            <TokenOnChain symbol={value} size={28} chain={chain} />
            <span className="tsel__text">
              <span className="tsel__sym">{value}</span>
              <span className="tsel__name">{token.name}</span>
            </span>
          </Swap>
        </AutoWidth>
        <AltArrowDownLinear className="tsel__caret" size={16} aria-hidden="true" />
      </button>
      <Overlay
        open={open}
        onClose={close}
        label="Select a token"
        desktop="modal"
        className="tpick"
        initialFocus={search}
        onEscape={() => {
          if (!choosingNet) return false;
          setChoosingNet(false);
          if (!phone) window.setTimeout(() => search.current?.focus(), 0);
          return true;
        }}
      >
        <div className="tpick__head">
          <h2>Select a token</h2>
          <button
            type="button"
            className="tpick__icon tpick__close"
            aria-label="Close"
            onClick={close}
          >
            <CloseLinear size={20} aria-hidden="true" />
          </button>
        </div>

        <>
          <div className="tpick__bar" ref={bar}>
            <div className="tpick__search">
              <MagnifierLinear size={20} aria-hidden="true" />
              <input
                ref={search}
                type="text"
                inputMode="search"
                placeholder="Search tokens"
                name="token-search"
                autoComplete="off"
                spellCheck={false}
                aria-label="Search tokens"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => walkRows(e, list.current, e.currentTarget)}
              />
              <Pop show={!!query} className="tpick__pop">
                <button
                  type="button"
                  className="tpick__clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery('');
                    search.current?.focus();
                  }}
                >
                  <CloseLinear size={16} aria-hidden="true" />
                </button>
              </Pop>
              <button
                type="button"
                className="tpick__net"
                aria-label={`Network: ${netName}`}
                aria-haspopup="true"
                aria-expanded={choosingNet}
                onClick={() => (choosingNet ? setChoosingNet(false) : openNets())}
              >
                <Swap k={net} className="tpick__netmark" y={0} scale={0.9} enter={0.16}>
                  {all ? <AllNetworksMark size={20} /> : <ChainMark id={net} size={20} />}
                </Swap>
                <span className="tpick__netname" aria-hidden="true">
                  {netName}
                </span>
                <AltArrowDownLinear size={16} aria-hidden="true" />
              </button>
            </div>
            <AnimatePresence>
              {choosingNet && (
                <m.div
                  className="tnets"
                  role="group"
                  aria-label="Network"
                  initial={{ opacity: 0, y: -4, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING.snappy }}
                  exit={{ opacity: 0, y: -4, transition: { duration: 0.12, ease: EASE_OUT } }}
                >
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
                  <ul className="tnets__list" ref={netList} data-lenis-prevent="">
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
                            {all && <Mark tone="ok" size={16} />}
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
                          {c.id === net && <Mark tone="ok" size={16} />}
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
                      <div className="tpick__hit">
                        <span className="tpick__blank" aria-hidden="true" />
                        <span className="tpick__text">
                          <span className="tpick__sym">{lookup.token.name}</span>
                          <span className="tpick__sub">
                            {lookup.token.symbol} · {lookupName} · {short(lookup.token.address)}
                          </span>
                        </span>
                        <span className="tpick__soon">Swaps soon</span>
                      </div>
                    )}
                  </Swap>
                </AutoHeight>
              </m.div>
            ) : (
              <m.div key={net} className="tpick__body" {...blockFade}>
                <p className="tpick__heading">
                  {all ? 'Tokens on every network' : `Tokens on ${netName}`}{' '}
                  <InfoTip label="About this list">
                    Moor lists the tokens it supports on each network. The small mark on a logo is
                    the network that token lives on. To find another token, paste its contract
                    address into the search.
                  </InfoTip>
                </p>
                <Reveal show={rows.length === 0}>
                  <p className="tpick__none">No token matches “{query}”.</p>
                </Reveal>
                <ul className="tpick__list" ref={list} aria-label={label} data-lenis-prevent="">
                  <AnimatePresence initial={stagger}>
                    {rows.flatMap(({ chain: on, token: t }, i) => {
                      const address = addressOf(on, t.symbol);
                      const current = on === chain;
                      const selected = current && t.symbol === value;
                      // Only rows near the top animate, so a long list filters without stutter.
                      const moves = i < 12;
                      // With every network listed, each network's tokens sit under its name, so a symbol on two chains never reads as a duplicate.
                      const group =
                        all && rows[i - 1]?.chain !== on ? (
                          <m.li
                            key={`net:${on}`}
                            className="tpick__group"
                            layout={moves ? 'position' : false}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1, transition: { duration: DURATION.fast } }}
                            exit={{ opacity: 0, transition: { duration: 0.1 } }}
                          >
                            <ChainMark id={on} size={16} />
                            {chainOf(on).name}
                            {on === chain && (
                              <span className="tpick__groupnow">Current network</span>
                            )}
                          </m.li>
                        ) : null;
                      const row = (
                        <m.li
                          key={`${on}:${t.symbol}`}
                          layout={moves ? 'position' : false}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{
                            opacity: 1,
                            y: 0,
                            transition: {
                              duration: moves ? DURATION.fast : 0,
                              ease: EASE_OUT,
                              delay: stagger && i < 8 ? i * 0.02 : 0,
                            },
                          }}
                          exit={{ opacity: 0, transition: { duration: moves ? 0.1 : 0 } }}
                          transition={SPRING.snappy}
                        >
                          <button
                            type="button"
                            className="tpick__row"
                            aria-current={selected || undefined}
                            disabled={current && t.symbol === exclude}
                            onClick={() => pick(t.symbol, on)}
                            onKeyDown={(e) => walkRows(e, list.current, search.current)}
                          >
                            <TokenOnChain symbol={t.symbol} size={40} chain={on} />
                            <span className="tpick__text">
                              <span className="tpick__sym">{t.name}</span>
                              <span className="tpick__sub">
                                {t.symbol}
                                {!all && address ? (
                                  <span className="tpick__addr">{short(address)}</span>
                                ) : null}
                              </span>
                            </span>
                            {selected && <Mark tone="ok" size={20} />}
                          </button>
                        </m.li>
                      );
                      return group ? [group, row] : [row];
                    })}
                  </AnimatePresence>
                </ul>
              </m.div>
            )}
          </AnimatePresence>
        </>
      </Overlay>
    </div>
  );
}
