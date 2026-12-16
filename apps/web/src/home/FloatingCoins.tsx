import './coins.css';
import { useEffect, useRef, useState, type RefObject } from 'react';

import { APP_PATH } from '../content/pages';
import { navigate } from '../lib/router';

type Logo = { symbol: string; color: string; src: string };

// Each logo once: the image the Uniswap app shows for that token (see public/logos/SOURCES.md), with its brand colour for the label.
const LOGOS: Logo[] = [
  { symbol: 'ETH', color: '#627eea', src: '/logos/eth.webp' },
  { symbol: 'AAPL', color: '#555555', src: '/logos/aapl.webp' },
  { symbol: 'USDC', color: '#2775ca', src: '/logos/usdc.webp' },
  { symbol: 'TSLA', color: '#cc0000', src: '/logos/tsla.webp' },
  { symbol: 'WBTC', color: '#c86a1c', src: '/logos/wbtc.webp' },
  { symbol: 'NVDA', color: '#4d7a00', src: '/logos/nvda.webp' },
  { symbol: 'USDT', color: '#1f8565', src: '/logos/usdt.webp' },
  { symbol: 'USDG', color: '#2f6b4f', src: '/logos/usdg.webp' },
  { symbol: 'UNI', color: '#d6006a', src: '/logos/uni.webp' },
  { symbol: 'DAI', color: '#b67a14', src: '/logos/dai.webp' },
  { symbol: 'LINK', color: '#2a5ada', src: '/logos/link.webp' },
  { symbol: 'ARB', color: '#1f7fc0', src: '/logos/arb.webp' },
  { symbol: 'AAVE', color: '#6b67e0', src: '/logos/aave.webp' },
  { symbol: 'OP', color: '#d90019', src: '/logos/op.webp' },
  { symbol: 'BNB', color: '#b08400', src: '/logos/bnb.webp' },
  { symbol: 'PEPE', color: '#3d8130', src: '/logos/pepe.webp' },
  { symbol: 'CRV', color: '#3466f2', src: '/logos/crv.webp' },
  { symbol: 'SHIB', color: '#c4630a', src: '/logos/shib.webp' },
  { symbol: 'POL', color: '#8247e5', src: '/logos/matic.webp' },
];

const HEADER = 72;
const PHONE = 520;

type Rect = { left: number; top: number; right: number; bottom: number };

/** Positions are kept as fractions of the field, so a resize scales the scene instead of re-rolling it. */
type Item = {
  logo: Logo;
  fx: number;
  fy: number;
  size: number;
  blur: number;
  opacity: number;
  rotate: number;
  floatS: number;
  spinS: number;
  enterS: number;
};

/** A small seeded generator: the composition is the same on every visit, so it can be tuned by eye. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** True when a coin at (x, y), grown to its hover size plus a margin, would touch any of the kept-clear boxes. */
function hits(x: number, y: number, size: number, rects: Rect[]) {
  const r = (size * 1.2) / 2 + 28;
  return rects.some((b) => x + r > b.left && x - r < b.right && y + r > b.top && y - r < b.bottom);
}

/**
 * One coin per cell of a staggered grid. Cells that would sit under the headline, card, subtitle or the header's
 * right-hand buttons are dropped, and the grid gets denser until every logo has a clear cell (or we run out of
 * tries and show fewer coins). Nothing is ever drawn behind the content.
 */
function layout(w: number, h: number, rects: Rect[]): Item[] {
  const phone = w <= PHONE;
  const rand = mulberry32(19);
  const between = (a: number, b: number) => a + rand() * (b - a);
  const fh = h - HEADER;
  const n = LOGOS.length;
  let best: { x: number; y: number; size: number }[] = [];
  // A roomy pass first; if a short or zoomed-in screen can't fit every coin, tighter gaps and edges get more in.
  for (const [gapWide, edgeWide] of [
    [32, 48],
    [16, 24],
  ] as const)
    for (let extra = 0; extra < 8 && best.length < n; extra++) {
      const cols = Math.max(3, Math.round(Math.sqrt((n * w) / fh)) + extra);
      const rows = Math.max(2, Math.ceil(n / cols) + extra);
      const cw = w / cols;
      const ch = fh / rows;
      const clear: { x: number; y: number; size: number }[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const size = Math.round(phone ? between(36, 60) : between(48, 88));
          const shift = r % 2 && c < cols - 1 ? 0.5 : 0;
          const cx = cw * (c + 0.5 + shift);
          const cy = HEADER + ch * (r + 0.5);
          const edge = phone ? 20 : edgeWide;
          const x = Math.min(w - edge, Math.max(edge, cx + between(-0.3, 0.3) * cw));
          const y = Math.min(h - 48, Math.max(HEADER + 32, cy + between(-0.3, 0.3) * ch));
          const gap = phone ? 12 : gapWide;
          const roomy = clear.every(
            (o) => Math.hypot(o.x - x, o.y - y) > (o.size + size) / 2 + gap,
          );
          if (roomy && !hits(x, y, size, rects)) clear.push({ x, y, size });
        }
      }
      if (clear.length > best.length) best = clear;
    }
  // Coins nearest the card come first, so ETH and the stables sit closest to the swap they belong to.
  const centre = { x: w / 2, y: h / 2 };
  const ordered = [...best]
    .sort(
      (p, q) =>
        Math.hypot(p.x - centre.x, p.y - centre.y) - Math.hypot(q.x - centre.x, q.y - centre.y),
    )
    .slice(0, n);
  return ordered.map(({ x, y, size }, i) => ({
    logo: LOGOS[i]!,
    fx: x / w,
    fy: y / h,
    size,
    // The reference's rule: smaller coins sit further back, so they blur more.
    // On phones the coins sit behind the text, so they stay soft enough not to fight it.
    blur: phone ? 260 / size : 420 / size,
    opacity: phone ? between(0.5, 0.75) : between(0.55, 0.95),
    rotate: Math.round(between(-12, 12)),
    floatS: between(5, 8),
    spinS: between(9, 15),
    enterS: 0.2 + Math.abs(x - w / 2) / 1600,
  }));
}

function measure(el: HTMLElement, content: HTMLElement | null): Rect[] {
  const origin = el.getBoundingClientRect();
  // A phone has no room beside the card, so the coins fill the hero as a soft backdrop instead.
  if (origin.width <= PHONE) return [];
  const rel = (r: DOMRect): Rect => ({
    left: r.left - origin.left,
    top: r.top - origin.top,
    right: r.right - origin.left,
    bottom: r.bottom - origin.top,
  });
  const rects = content ? [...content.children].map((b) => rel(b.getBoundingClientRect())) : [];
  // The "See what it does" scroll hint at the bottom of the hero, with a little room around it.
  const hint = el.closest('section')?.querySelector('.home-scroll');
  if (hint) {
    const r = rel(hint.getBoundingClientRect());
    rects.push({ left: r.left - 24, top: r.top - 24, right: r.right + 24, bottom: r.bottom + 24 });
  }
  // The header's right cluster (preferences, Connect) plus a margin under it.
  rects.push({ left: origin.width - 320, top: 0, right: origin.width, bottom: HEADER + 96 });
  return rects;
}

/**
 * The hero's token field, blurred like the reference and kept clear of the content. The layout is seeded and built
 * once; a resize scales it and hides any coin that would now touch the content, without remounting a single coin.
 * On phones they become a faint backdrop behind the content.
 */
export function FloatingCoins({ content }: { content: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let built: Item[] | null = null;
    let laidOut = { w: 0, h: 0 };
    const update = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      const rects = measure(el, content.current);
      // The field is laid out again for every new size (zoom, window resize), so the coins always fill the room
      // that is left beside the content instead of being scaled down or hidden. The seeded layout keeps it stable.
      if (!built || w !== laidOut.w || h !== laidOut.h) {
        built = layout(w, h, rects);
        laidOut = { w, h };
        setItems(built);
      }
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
      const blocked = built
        .filter((c) => hits(c.fx * w, c.fy * h, c.size, rects))
        .map((c) => c.logo.symbol);
      setHidden((prev) =>
        prev.size === blocked.length && blocked.every((s) => prev.has(s)) ? prev : new Set(blocked),
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (content.current) ro.observe(content.current);
    // Forty looping coin animations cost frames for nothing once the hero has scrolled away or the tab is hidden.
    let onScreen = true;
    const sync = () => el.toggleAttribute('data-paused', document.hidden || !onScreen);
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      sync();
    });
    io.observe(el);
    document.addEventListener('visibilitychange', sync);
    return () => {
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [content]);

  return (
    <div className="fc-field" ref={ref} aria-hidden="true">
      {items.map((c) => {
        const x = c.fx * size.w;
        return (
          <button
            type="button"
            key={c.logo.symbol}
            className={`fc${x > size.w - 180 ? ' fc--label-left' : ''}`}
            data-hidden={hidden.has(c.logo.symbol) || undefined}
            tabIndex={-1}
            onClick={() => navigate(APP_PATH)}
            style={{
              left: x,
              top: c.fy * size.h,
              ['--s' as string]: `${c.size}px`,
              ['--blur' as string]: `${c.blur.toFixed(1)}px`,
              ['--o' as string]: c.opacity.toFixed(2),
              ['--rot' as string]: `${c.rotate}deg`,
              ['--float' as string]: `${c.floatS.toFixed(2)}s`,
              ['--spin' as string]: `${c.spinS.toFixed(2)}s`,
              ['--enter' as string]: `${c.enterS.toFixed(2)}s`,
              ['--tone' as string]: c.logo.color,
            }}
          >
            <div className="fc__float">
              <div className="fc__spin">
                <div className="fc__coin">
                  <img
                    decoding="async"
                    src={c.logo.src}
                    alt=""
                    width={c.size}
                    height={c.size}
                    draggable={false}
                  />
                </div>
              </div>
            </div>
            <span className="fc__label">{c.logo.symbol}</span>
          </button>
        );
      })}
    </div>
  );
}
