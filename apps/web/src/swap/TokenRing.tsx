import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { TokenIcon } from '../components/Logos';
import type { Symbol } from '../lib/market';
import { arcsOf, segmentsOf } from '../lib/tokenTone';
import { plainSymbol } from '../lib/tokens';

const BOX = 104;
const STROKE = 11;
const CENTER = BOX / 2;
const RADIUS = (BOX - STROKE) / 2;

/** How far an arc goes on under the next one, in hundredths of the ring, so no light shows between two that meet. */
const UNDER = 0.3;

/** The largest tokens get a line beside the ring; the ring has them all. */
const LINES = 3;

/**
 * What one side of the balance is made of: a ring with an arc per token in the token's colour, and a line for each of
 * the largest beside it. Pointing at an arc or a line, or tapping it, picks the token out: the middle of the ring
 * names it with its share, and its line shows the value.
 */
export function TokenRing({
  name,
  parts,
  hidden,
  money,
  percent,
  mask,
  children,
}: {
  name: string;
  parts: { symbol: Symbol; v: number }[];
  /** Balances are hidden: the ring stays plain and the lines carry no figures. */
  hidden: boolean;
  money: (v: number) => string;
  percent: (share: number) => string;
  mask: (text: string) => string;
  /** What stands beside the ring while there are no tokens to list. */
  children?: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const segments = segmentsOf(parts);
  const arcs = arcsOf(segments.map((x) => x.v));
  const sum = segments.reduce((all, x) => all + x.v, 0);
  const textOf = (x: (typeof segments)[number]) => ({
    token: x.symbol ? plainSymbol(x.symbol) : 'Other tokens',
    value: money(x.v),
    share: percent(x.v / sum),
  });
  const drawn = segments.length > 0 && !hidden;
  const middle = drawn && picked !== null && segments[picked] ? textOf(segments[picked]) : null;

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    // Clockwise from the top, in hundredths of the ring, as the arcs are laid.
    const at = ((Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1) * 100;
    setPicked(arcs.findIndex((arc) => at < arc.start + arc.length));
  };
  const letGo = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') setPicked(null);
  };

  // A finger has no way to leave the ring, so a tap anywhere else lets go of it.
  const open = drawn && picked !== null;
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setPicked(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  return (
    <div ref={root} className="pfd__mixed" data-picked={open || undefined}>
      <div className="pfd__ring">
        <svg
          viewBox={`0 0 ${BOX} ${BOX}`}
          {...(drawn
            ? {
                role: 'img',
                'aria-label': `${name} by token: ${segments
                  .map(textOf)
                  .map((x) => `${x.token} ${x.value}, ${x.share}`)
                  .join('; ')}`,
                onPointerMove: pick,
                onPointerDown: pick,
                onPointerLeave: letGo,
              }
            : { 'aria-hidden': true })}
        >
          {drawn ? (
            <>
              <mask id={id}>
                <circle
                  className="pfd__ring-draw"
                  cx={CENTER}
                  cy={CENTER}
                  r={RADIUS}
                  pathLength={100}
                />
              </mask>
              <g mask={`url(#${id})`}>
                {segments.map((x, i) => {
                  const { start, length } = arcs[i]!;
                  // The first one goes on under the last, at the top where the ring starts.
                  const from = i === 0 && segments.length > 1 ? start - UNDER : start;
                  const to = i < segments.length - 1 ? start + length + UNDER : 100;
                  return (
                    <circle
                      key={x.key}
                      className="pfd__arc"
                      data-on={i === picked || undefined}
                      cx={CENTER}
                      cy={CENTER}
                      r={RADIUS}
                      pathLength={100}
                      style={
                        {
                          '--tone': x.tone,
                          strokeDasharray: `${to - from} ${100 - to + from}`,
                          strokeDashoffset: -from,
                        } as CSSProperties
                      }
                    />
                  );
                })}
              </g>
            </>
          ) : (
            <circle className="pfd__ring-track" cx={CENTER} cy={CENTER} r={RADIUS} />
          )}
        </svg>
        <p className="pfd__ring-mid" aria-hidden="true">
          <b>{middle?.token ?? name}</b>
          {middle && <span>{middle.share}</span>}
        </p>
      </div>
      {segments.length > 0 ? (
        <ul className="pfd__mix" aria-hidden={drawn || undefined}>
          {segments.slice(0, LINES).map((x, i) => {
            const text = textOf(x);
            return (
              <li
                key={x.key}
                data-on={i === picked || undefined}
                onPointerEnter={() => setPicked(i)}
                onPointerDown={() => setPicked(i)}
                onPointerLeave={letGo}
              >
                <TokenIcon symbol={x.symbol!} size={20} />
                <span className="pfd__mix-name">{text.token}</span>
                <span className="pfd__mix-num">
                  {hidden ? mask(text.share) : i === picked ? text.value : text.share}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        children
      )}
    </div>
  );
}
