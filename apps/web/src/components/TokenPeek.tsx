import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { copiesListed, priceOf, tokenInfo, type ChainId, type Symbol } from '../lib/market';
import { compactUsd, dayChange, priceText, sparkline } from '../lib/dayFigures';
import { useDayCharts } from '../lib/dayCharts';
import { useWithInterest } from '../lib/earn';
import { usePrices } from '../lib/prices';
import { useVolumes } from '../lib/tokenVolumes';
import { exitTween, SPRING, tween, useFinePointer } from '../lib/motion';
import { TokenOnChain } from './TokenOnChain';

type Peek = { chain: ChainId; symbol: Symbol; row: DOMRect; dialog: DOMRect };

const WIDTH = 320;
const GAP = 12;
const EDGE = 12;
const OPEN_MS = 120;
const CLOSE_MS = 100;
/** How long after its last movement a scrolled list counts as still. */
const SETTLE_MS = 140;
const CHART = { width: 264, height: 88 };

/** The hovered or keyboard-focused row of the list, by its data-token ("chain:symbol"). */
function useHoveredRow(list: RefObject<HTMLUListElement | null>): Peek | null {
  const [peek, setPeek] = useState<Peek | null>(null);
  useEffect(() => {
    const ul = list.current;
    if (!ul) return;
    let timer = 0;
    let open = false;
    let settle = 0;
    const show = (target: EventTarget | null) => {
      const row = (target as Element | null)?.closest<HTMLElement>('[data-token]');
      const dialog = ul.closest('.tpick');
      // Rows passing under a still pointer are not being pointed at.
      if (settle || !row || !dialog) return;
      const [chain, symbol] = row.dataset.token!.split(/:(.*)/) as [ChainId, Symbol];
      clearTimeout(timer);
      // The first card waits for the pointer to settle; once one is up, the next row's takes its place at once.
      timer = window.setTimeout(
        () => {
          open = true;
          setPeek({
            chain,
            symbol,
            row: row.getBoundingClientRect(),
            dialog: dialog.getBoundingClientRect(),
          });
        },
        open ? 0 : OPEN_MS,
      );
    };
    const hide = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        open = false;
        setPeek(null);
      }, CLOSE_MS);
    };
    const scroll = () => {
      if (open) hide();
      else clearTimeout(timer);
      clearTimeout(settle);
      settle = window.setTimeout(() => {
        settle = 0;
        show(ul.querySelector('[data-token]:hover'));
      }, SETTLE_MS);
    };
    const over = (e: PointerEvent) => e.pointerType === 'mouse' && show(e.target);
    const focus = (e: FocusEvent) =>
      (e.target as Element).matches(':focus-visible') && show(e.target);
    ul.addEventListener('pointerover', over);
    ul.addEventListener('pointerleave', hide);
    ul.addEventListener('scroll', scroll, { passive: true });
    ul.addEventListener('focusin', focus);
    ul.addEventListener('focusout', hide);
    return () => {
      clearTimeout(timer);
      clearTimeout(settle);
      ul.removeEventListener('pointerover', over);
      ul.removeEventListener('pointerleave', hide);
      ul.removeEventListener('scroll', scroll);
      ul.removeEventListener('focusin', focus);
      ul.removeEventListener('focusout', hide);
    };
  }, [list]);
  return peek;
}

/**
 * The card beside the token picker for the row under the pointer: price, how it moved today, the day's line, and
 * what the token traded and holds in pools on that network. Extra figures only, so screen readers skip it, and it
 * stays away where there is no mouse or no room beside the picker.
 */
export function TokenPeek({ list }: { list: RefObject<HTMLUListElement | null> }) {
  const mouse = useFinePointer();
  const peek = useHoveredRow(list);
  const card = useRef<HTMLDivElement>(null);
  /** Where the card sits, and whether it was already up: then it glides to the next row instead of jumping. */
  const [place, setPlace] = useState({ top: 0, glide: false });
  const up = useRef(false);
  // Read once the picker is open, so the first card already has its line.
  const { charts: day, settled } = useDayCharts(mouse);
  const charts = useWithInterest(day) ?? day;

  useLayoutEffect(() => {
    if (!peek || !card.current) {
      up.current = false;
      return;
    }
    const height = card.current.offsetHeight;
    const centred = peek.row.top + peek.row.height / 2 - height / 2;
    const top = Math.max(EDGE, Math.min(centred, window.innerHeight - height - EDGE));
    setPlace({ top: Math.round(top), glide: up.current });
    up.current = true;
  }, [peek, settled]);

  if (!mouse) return null;
  const right = peek ? peek.dialog.right + GAP : 0;
  const room = peek && right + WIDTH + EDGE <= document.documentElement.clientWidth;
  const token = peek && tokenInfo(peek.symbol);
  const flagged = !!token?.custom && copiesListed(token.custom);
  // A token Moor does not list is never asked about, so there is nothing to show unless its name is a copy.
  const show = room && token && (flagged || !token.custom);
  return createPortal(
    <AnimatePresence>
      {show && (
        <m.div
          ref={card}
          className="peek"
          aria-hidden="true"
          data-glide={place.glide || undefined}
          style={{ left: right, top: 0, translate: `0 ${place.top}px`, width: WIDTH }}
          initial={{ opacity: 0, x: -6 }}
          animate={{
            opacity: 1,
            x: 0,
            transition: { default: SPRING.snappy, opacity: tween(0.14) },
          }}
          exit={{ opacity: 0, transition: exitTween(0.1) }}
        >
          <div className="peek__head">
            <TokenOnChain symbol={peek.symbol} size={40} chain={peek.chain} />
            <span>
              <b>{token.custom?.symbol ?? token.symbol}</b>
              <span>{token.name}</span>
            </span>
          </div>
          {flagged ? (
            <p className="peek__flag">
              <strong>Possible impersonator</strong>
              {token.custom!.symbol} goes by the name of a token Moor lists, at a different address.
              It may not be the token you are looking for.
            </p>
          ) : (
            <Figures chain={peek.chain} symbol={peek.symbol} path={charts[peek.symbol]} />
          )}
        </m.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function Figures({
  chain,
  symbol,
  path,
}: {
  chain: ChainId;
  symbol: Symbol;
  path: { t: number; v: number }[] | undefined;
}) {
  usePrices();
  const traded = useVolumes().by[chain]?.[symbol];
  const price = priceOf(symbol);
  const change = dayChange(path, price);
  const line = path && sparkline(path, CHART.width, CHART.height);
  // Rounded first, so a move too small to show counts as none.
  const moved = change === null ? null : Math.round(change * 10_000) / 100;
  const tone = !moved ? 'flat' : moved > 0 ? 'up' : 'down';
  return (
    <div className="peek__body" data-tone={tone}>
      <p className="peek__price">
        <b>{price === null ? '$ —' : priceText(price)}</b>
        {moved !== null && (
          <span>
            {moved !== 0 && <i className="peek__arrow" />}
            {Math.abs(moved).toFixed(2)}% today
          </span>
        )}
      </p>
      {line && (
        <svg
          className="peek__chart"
          viewBox={`-2 -10 ${CHART.width + 14} ${CHART.height + 20}`}
          fill="none"
        >
          <defs>
            <linearGradient id="peek-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.28" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            <pattern id="peek-dots" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="12" cy="12" r="1" className="peek__dot" />
            </pattern>
          </defs>
          <rect y={-10} width={CHART.width} height={CHART.height + 20} fill="url(#peek-dots)" />
          <path
            d={`${line.line}V${CHART.height + 10}H0Z`}
            fill="url(#peek-fill)"
            className="peek__area"
          />
          <path
            d={line.line}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle cx={line.end.x} cy={line.end.y} r="9" fill="currentColor" fillOpacity="0.25" />
          <circle cx={line.end.x} cy={line.end.y} r="4" fill="currentColor" />
        </svg>
      )}
      {traded && (
        <p className="peek__foot">
          <span>{compactUsd(traded.volume)} 24H vol</span>
          {traded.tvl !== null && <span>{compactUsd(traded.tvl)} TVL</span>}
        </p>
      )}
    </div>
  );
}
