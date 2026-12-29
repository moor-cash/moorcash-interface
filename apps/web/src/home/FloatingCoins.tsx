import './coins.css';
import { useEffect, useRef, useState, type RefObject } from 'react';

import { APP_PATH } from '../content/pages';
import { prefersReducedMotion } from '../lib/motion';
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
  { symbol: 'GRT', color: '#5f45d8', src: '/logos/grt.webp' },
  { symbol: 'AAVE', color: '#6b67e0', src: '/logos/aave.webp' },
  { symbol: 'YFI', color: '#0a63c9', src: '/logos/yfi.webp' },
  { symbol: 'BNB', color: '#b08400', src: '/logos/bnb.webp' },
  { symbol: 'PEPE', color: '#3d8130', src: '/logos/pepe.webp' },
  { symbol: 'CRV', color: '#3466f2', src: '/logos/crv.webp' },
  { symbol: 'SHIB', color: '#c4630a', src: '/logos/shib.webp' },
  { symbol: 'POL', color: '#8247e5', src: '/logos/matic.webp' },
];

/**
 * Blur radii, as a share of the logo's size, that scripts/soften-logos.mjs draws ahead of time, and the room it leaves
 * around each logo. The blur is in the picture because Safari on iPhone cuts a CSS blur off square, at the edge of the
 * box, once anything around it moves.
 */
const SOFT_LEVELS = [0.035, 0.075, 0.14, 0.25];
const SOFT_PAD = 0.75;

/** The drawn blur nearest to the wanted one, by ratio. */
function softLevel(blur: number, size: number) {
  const off = (level: number) => Math.abs(Math.log(level / (blur / size)));
  return SOFT_LEVELS.reduce(
    (best, level, i) => (off(level) < off(SOFT_LEVELS[best]!) ? i : best),
    0,
  );
}

const HEADER = 72;
const PHONE = 520;

type Rect = { left: number; top: number; right: number; bottom: number };

/** Positions are kept as fractions of the field, so a resize scales the scene instead of re-rolling it. */
type Item = {
  logo: Logo;
  fx: number;
  fy: number;
  size: number;
  soft: number;
  opacity: number;
  rotate: number;
  lift: number;
  floatS: number;
  phase: number;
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

/**
 * True when a coin at (x, y) would touch any of the kept-clear boxes, counting the size it grows to on hover and a
 * margin. A phone has no hover and little room, so there it counts only the coin, its blur and its drift.
 */
function hits(x: number, y: number, size: number, rects: Rect[], phone: boolean) {
  const r = phone ? size / 2 + 14 : (size * 1.2) / 2 + 28;
  return rects.some((b) => x + r > b.left && x - r < b.right && y + r > b.top && y - r < b.bottom);
}

/**
 * Places the coins evenly over the whole field, the header band included: each coin takes, from a batch of candidate
 * spots, the one farthest from the coins already placed (best-candidate sampling), so gaps come out even without a
 * visible grid, and the two halves take turns so left and right hold the same number. Sizes run from small to large and are shuffled, so neighbours differ. Spots that would touch the
 * content, the header's links or its buttons are never used. Seeded, so the scene is the same on every visit.
 */
function layout(w: number, h: number, rects: Rect[]): Item[] {
  const phone = w <= PHONE;
  const rand = mulberry32(19);
  const between = (a: number, b: number) => a + rand() * (b - a);
  // Fewer coins on a narrower window, so a small screen stays calm: all of them from 1600px, down to 8 at 900px.
  const n = phone
    ? 8
    : Math.round(8 + (LOGOS.length - 8) * Math.min(1, Math.max(0, (w - 900) / 700)));
  const [small, large] = phone ? [32, 64] : [40, 112];
  const sizes = Array.from({ length: n }, (_, i) =>
    Math.round(small + ((large - small) * i) / Math.max(1, n - 1)),
  );
  for (let i = sizes.length - 1; i > 0; i--) {
    const k = Math.floor(rand() * (i + 1));
    [sizes[i], sizes[k]] = [sizes[k]!, sizes[i]!];
  }
  const edge = phone ? 16 : 28;
  const top = 12;
  const placed: { x: number; y: number; size: number }[] = [];
  // Big coins go down first and take the open spots; the small ones then fill the gaps between them, which keeps a
  // tight screen tidy instead of letting a late big coin squeeze in beside the others.
  for (const want of [...sizes].sort((p, q) => q - p)) {
    // A coin that finds no room at its own size tries again at the smallest size in the range, so a short screen
    // still shows every logo.
    for (const size of want > small ? [want, small] : [want]) {
      // Coins alternate between the two halves, whichever has fewer so far, so both sides carry the same number.
      const left = placed.filter((o) => o.x < w / 2).length;
      const toLeft = left <= placed.length - left;
      const [lo, hi] = toLeft
        ? [edge + size / 2, w / 2 - size]
        : [w / 2 + size, w - edge - size / 2];
      let pick: { x: number; y: number; score: number } | null = null;
      for (let tries = 0; tries < 600; tries++) {
        const x = between(lo, hi);
        const y = between(top + size / 2, h - (phone ? 0 : 48) - size / 2);
        if (hits(x, y, size, rects, phone)) continue;
        // Distance to the nearest coin, edge to edge, so a big coin claims more room than a small one.
        const score = placed.length
          ? Math.min(...placed.map((o) => Math.hypot(o.x - x, o.y - y) - (o.size + size) / 2))
          : Infinity;
        if (!pick || score > pick.score) pick = { x, y, score };
      }
      // The farthest spot is always taken; only a screen with no room left at all gets a coin closer than 6px to another.
      if (pick && pick.score > 6) {
        placed.push({ x: pick.x, y: pick.y, size });
        break;
      }
    }
  }
  // Coins nearest the card come first, so ETH and the stables sit closest to the swap they belong to.
  const centre = { x: w / 2, y: h / 2 };
  const ordered = [...placed].sort(
    (p, q) =>
      Math.hypot(p.x - centre.x, p.y - centre.y) - Math.hypot(q.x - centre.x, q.y - centre.y),
  );
  return ordered.map(({ x, y, size }, i) => ({
    logo: LOGOS[i]!,
    fx: x / w,
    fy: y / h,
    size,
    // Smaller coins sit further back, so they blur more.
    // On phones the coins sit behind the text, so they stay soft enough not to fight it.
    soft: softLevel((phone ? 260 : 420) / size, size),
    opacity: phone ? between(0.4, 0.6) : between(0.55, 0.95),
    rotate: Math.round(between(-12, 12)),
    lift: phone ? 12 : Math.round(13 + size * 0.07),
    floatS: between(2.6, 3.8),
    phase: between(0, 2),
    enterS: 0.2 + Math.abs(x - w / 2) / 1600,
  }));
}

function measure(el: HTMLElement, content: HTMLElement | null): Rect[] {
  const origin = el.getBoundingClientRect();
  const rel = (r: DOMRect): Rect => ({
    left: r.left - origin.left,
    top: r.top - origin.top,
    right: r.right - origin.left,
    bottom: r.bottom - origin.top,
  });
  // A phone has no room beside the text, so the coins sit softly behind it. The card is kept clear, because its solid
  // ground would cut them off straight, and so are the wordmark and Connect.
  if (origin.width <= PHONE) {
    const corner = { top: 0, bottom: HEADER - 8 };
    const kept: Rect[] = [
      { ...corner, left: 0, right: 72 },
      { ...corner, left: origin.width - 104, right: origin.width },
    ];
    const card = content?.children[1];
    if (content && card instanceof HTMLElement) {
      // Offsets, unlike the drawn box, are not thrown off by the card still sliding in.
      const top =
        content.getBoundingClientRect().top -
        origin.top +
        card.offsetTop -
        (card.offsetParent === content ? 0 : content.offsetTop);
      kept.push({ left: 0, right: origin.width, top, bottom: top + card.offsetHeight });
    }
    return kept;
  }
  const rects = content ? [...content.children].map((b) => rel(b.getBoundingClientRect())) : [];
  // The "See what it does" scroll hint at the bottom of the hero, with a little room around it.
  const hint = el.closest('section')?.querySelector('.home-scroll');
  if (hint) {
    const r = rel(hint.getBoundingClientRect());
    rects.push({ left: r.left - 24, top: r.top - 24, right: r.right + 24, bottom: r.bottom + 24 });
  }
  // The header's logo and links on the left and its buttons on the right; the band between them is open to coins.
  const links = document.querySelector('.nav')?.getBoundingClientRect();
  rects.push({
    left: 0,
    top: 0,
    right: (links ? links.right - origin.left : 560) + 24,
    bottom: HEADER + 8,
  });
  rects.push({ left: origin.width - 220, top: 0, right: origin.width, bottom: HEADER + 8 });
  return rects;
}

/** Degrees a second while pointed at, and how fast a coin gathers and loses that speed. */
const SPIN = 80;
const GATHER = 4;

/**
 * Turns the sharp logo for as long as the pointer is on its coin. The blurred picture under it never turns: once the
 * pointer leaves, the sharp logo slows down as it fades, and goes back upright when it is out of sight.
 */
function spinWhilePointed(button: HTMLButtonElement | null) {
  if (!button) return;
  let raf = 0;
  let last = 0;
  let angle = 0;
  let speed = 0;
  let pointed = false;

  const turn = (now: number) => {
    const sharp = button.querySelector<HTMLElement>('.fc__sharp');
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    speed += ((pointed ? SPIN : 0) - speed) * Math.min(1, dt * GATHER);
    angle += speed * dt;
    if (!sharp || (!pointed && speed < 1)) {
      raf = angle = speed = 0;
      sharp?.style.removeProperty('rotate');
      return;
    }
    sharp.style.rotate = `${angle.toFixed(2)}deg`;
    raf = requestAnimationFrame(turn);
  };
  const enter = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || prefersReducedMotion()) return;
    pointed = true;
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(turn);
  };
  const leave = () => {
    pointed = false;
  };
  button.addEventListener('pointerenter', enter);
  button.addEventListener('pointerleave', leave);
  return () => {
    cancelAnimationFrame(raf);
    button.removeEventListener('pointerenter', enter);
    button.removeEventListener('pointerleave', leave);
  };
}

/**
 * The hero's token field, blurred and kept clear of the content. The layout is seeded and built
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
        .filter((c) => hits(c.fx * w, c.fy * h, c.size, rects, w <= PHONE))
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
            ref={spinWhilePointed}
            className={`fc${x > size.w - 180 ? ' fc--label-left' : ''}`}
            data-hidden={hidden.has(c.logo.symbol) || undefined}
            tabIndex={-1}
            onClick={() => navigate(APP_PATH)}
            style={{
              left: x,
              top: c.fy * size.h,
              ['--s' as string]: `${c.size}px`,
              ['--o' as string]: c.opacity.toFixed(2),
              ['--rot' as string]: `${c.rotate}deg`,
              ['--float' as string]: `${c.floatS.toFixed(2)}s`,
              ['--phase' as string]: `${(-c.phase * c.floatS).toFixed(2)}s`,
              ['--lift' as string]: `${c.lift}px`,
              ['--enter' as string]: `${c.enterS.toFixed(2)}s`,
              ['--tone' as string]: c.logo.color,
            }}
          >
            <div className="fc__float">
              <div className="fc__coin">
                <img
                  className="fc__soft"
                  decoding="async"
                  src={c.logo.src.replace('/logos/', '/logos/soft/').replace('.', `-${c.soft}.`)}
                  alt=""
                  style={{ inset: `${-100 * SOFT_PAD}%`, width: `${100 + 200 * SOFT_PAD}%` }}
                  draggable={false}
                />
                {size.w > PHONE && (
                  <img
                    className="fc__sharp"
                    decoding="async"
                    src={c.logo.src}
                    alt=""
                    width={c.size}
                    height={c.size}
                    draggable={false}
                  />
                )}
              </div>
            </div>
            <span className="fc__label">{c.logo.symbol}</span>
          </button>
        );
      })}
    </div>
  );
}
