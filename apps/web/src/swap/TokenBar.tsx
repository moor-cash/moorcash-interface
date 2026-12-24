import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { TokenIcon } from '../components/Logos';
import type { Symbol } from '../lib/market';
import { segmentsOf } from '../lib/tokenTone';
import { plainSymbol } from '../lib/tokens';

/**
 * What one side of the balance is made of, a stretch per token in the token's colour. Pointing at a stretch, or
 * tapping it, names the token over the bar's right end with its value and its share of that side.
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
  // The line fades out with the words it last held.
  const [last, setLast] = useState<number | null>(null);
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
    const next = under < 0 ? ends.length - 1 : under;
    setPicked(next);
    setLast(next);
  };

  // A finger has no way to leave the bar, so a tap anywhere else puts the line away.
  const open = picked !== null;
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => {
      if (!bar.current?.parentElement?.contains(e.target as Node)) setPicked(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const shown = last === null ? undefined : segments[last];
  const text = shown && textOf(shown);
  return (
    <div className="pfd__tbar">
      <p className="pfd__tbar-read" data-on={open || undefined} aria-hidden="true">
        {text && (
          <>
            <span className="pfd__tbar-token">
              {shown.symbol && <TokenIcon symbol={shown.symbol} size={16} />}
              {text.token}
            </span>
            <span>{text.value}</span>
            <span className="pfd__split-pct">{text.share}</span>
          </>
        )}
      </p>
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
        <div
          ref={bar}
          className="pfd__split-bar pfd__split-bar--coins"
          data-picked={open || undefined}
        >
          {segments.map((x, i) => (
            <span
              key={x.key}
              className="pfd__coin-seg"
              data-on={i === picked || undefined}
              style={
                {
                  flexGrow: x.v,
                  '--tone': x.tone,
                  '--before': segments[i - 1]?.tone,
                } as CSSProperties
              }
            />
          ))}
        </div>
      </div>
    </div>
  );
}
