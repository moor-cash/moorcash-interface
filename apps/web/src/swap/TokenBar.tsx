import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { TokenIcon } from '../components/Logos';
import type { Symbol } from '../lib/market';
import { segmentsOf } from '../lib/tokenTone';
import { plainSymbol } from '../lib/tokens';

/**
 * What one side of the balance is made of: a stretch per token in the token's colour, and a line for each below it.
 * Pointing at a stretch, or tapping it, picks out its line and turns the share there into the value.
 */
export function TokenBar({
  name,
  parts,
  money,
  percent,
}: {
  name: string;
  parts: { symbol: Symbol; v: number }[];
  money: (v: number) => string;
  percent: (share: number) => string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const segments = segmentsOf(parts);
  const total = segments.reduce((sum, x) => sum + x.v, 0);
  const textOf = (x: (typeof segments)[number]) => ({
    token: x.symbol ? plainSymbol(x.symbol) : 'Other tokens',
    value: money(x.v),
    share: percent(x.v / total),
  });

  const pick = (e: PointerEvent) => {
    const ends = [...(bar.current?.children ?? [])].map((x) => x.getBoundingClientRect().right);
    if (!ends.length) return;
    const under = ends.findIndex((right) => e.clientX < right);
    setPicked(under < 0 ? ends.length - 1 : under);
  };

  // A finger has no way to leave the bar, so a tap anywhere else lets go of it.
  const open = picked !== null;
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => {
      if (!bar.current?.parentElement?.contains(e.target as Node)) setPicked(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  return (
    <div className="pfd__tbar">
      <div
        className="pfd__tbar-hit"
        {...(segments.length > 0 && {
          role: 'img',
          'aria-label': `${name} by token: ${segments
            .map(textOf)
            .map((x) => `${x.token} ${x.value}, ${x.share}`)
            .join('; ')}`,
        })}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setPicked(null);
        }}
      >
        <div ref={bar} className="pfd__split-bar" data-picked={open || undefined}>
          {segments.map((x, i) => (
            <span
              key={x.key}
              className="pfd__coin-seg"
              data-on={i === picked || undefined}
              style={
                {
                  // Shares, not amounts: grow factors that add up to less than 1 leave the rest of the bar empty.
                  flexGrow: x.v / total,
                  '--tone': x.tone,
                } as CSSProperties
              }
            />
          ))}
        </div>
      </div>
      {segments.length > 0 && (
        <ul className="pfd__mix" data-picked={open || undefined} aria-hidden="true">
          {segments.map((x, i) => {
            const text = textOf(x);
            return (
              <li key={x.key} data-on={i === picked || undefined}>
                {x.symbol ? (
                  <TokenIcon symbol={x.symbol} size={16} />
                ) : (
                  <span className="pfd__mix-rest" />
                )}
                <span className="pfd__mix-name">{text.token}</span>
                <span className="pfd__mix-num">{i === picked ? text.value : text.share}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
