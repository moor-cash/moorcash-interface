import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { animate, type AnimationPlaybackControls } from 'motion/react';
import { cssEase, prefersReducedMotion, SPRING } from '../lib/motion';
import { utcTime, type Point } from '../lib/portfolioHistory';

export type Tone = 'up' | 'down' | 'flat';

/** Plot height and the strip under it for the time labels. */
const H = 273;
const AXIS = 28;
/** Value labels stand about this far apart. */
const VALUE_STEP_PX = 40;
/** Room above and below so the stroke and the end marker are never clipped. */
const PAD = 16;
/**
 * The plot never spans less than this share of the value, so a price tick of a few dollars on a large balance draws
 * as the near-flat line it is instead of a cliff from top to bottom.
 */
const MIN_SPAN = 0.01;
/** Milliseconds the line takes to sweep in from the left the first time it has data. */
const DRAW_IN = 560;
/** Time constant of the crosshair's glide toward the picked point: it settles in about 150 ms. */
const GLIDE_MS = 42;
/** A value label this close to the resting end marker steps aside, so the two never overlap. */
const END_CLEAR = 20;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Steps a time label can fall on, smallest first. */
const STEPS = [
  MIN,
  5 * MIN,
  10 * MIN,
  15 * MIN,
  30 * MIN,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
  14 * DAY,
  30 * DAY,
  91 * DAY,
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const dayText = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
const clockText = (d: Date) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;

type Tick = { t: number; text: string; day: boolean };

/**
 * Time labels on round UTC moments, as many as fit. Within a day they read as clock times and the first moment of a
 * new day reads as its date, in bold; over longer spans every label is a date and a new month is the bold one.
 */
function timeTicks(t0: number, t1: number, room: number): Tick[] {
  const span = t1 - t0;
  if (span <= 0) return [];
  const fit = Math.max(2, Math.floor(room / 84));
  const step = STEPS.find((s) => span / s <= fit) ?? 365 * DAY;
  const ticks: Tick[] = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
    const d = new Date(t);
    if (step < DAY) {
      const midnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
      ticks.push({ t, text: midnight ? dayText(d) : clockText(d), day: midnight });
    } else {
      const month = d.getUTCDate() <= step / DAY;
      ticks.push({ t, text: dayText(d), day: month });
    }
  }
  return ticks;
}

/** Round values between lo and hi, on a 1, 2, 2.5 or 5 step, as many as fit `room` pixels. */
function valueTicks(lo: number, hi: number, room: number): number[] {
  const span = hi - lo;
  if (span <= 0) return [];
  const raw = span / Math.max(2, Math.floor(room / VALUE_STEP_PX));
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const first = Math.ceil(lo / step);
  const ticks: number[] = [];
  for (let i = first; i * step <= hi; i++) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

const compact = (v: number) =>
  `$${v.toLocaleString('en-US', {
    notation: Math.abs(v) >= 100_000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(v) >= 100_000 ? 2 : Math.abs(v) >= 1000 ? 0 : 2,
  })}`;

/** Widens [lo, hi] around its middle to at least MIN_SPAN of the value. */
function domainOf(lo: number, hi: number): [number, number] {
  const floor = Math.max(Math.abs(hi), Math.abs(lo)) * MIN_SPAN;
  if (hi - lo >= floor) return [lo, hi];
  const mid = (hi + lo) / 2;
  return [mid - floor / 2, mid + floor / 2];
}

/** Width of the element, tracked as it resizes; a fixed guess where ResizeObserver is missing. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A polyline in plot pixels, x ascending. */
type Line = { xs: Float64Array; ys: Float64Array };

const lineOf = (xy: readonly (readonly [number, number])[]): Line => ({
  xs: Float64Array.from(xy, (p) => p[0]),
  ys: Float64Array.from(xy, (p) => p[1]),
});

/** Index of the last x at or before `x` (0 when x is left of everything). */
function floorIndex(xs: ArrayLike<number>, x: number) {
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (xs[mid]! <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The line's height at `x`, straight between its points, held level past either end. */
function yAt(l: Line, x: number) {
  const n = l.xs.length;
  if (n === 0) return H / 2;
  if (x <= l.xs[0]!) return l.ys[0]!;
  if (x >= l.xs[n - 1]!) return l.ys[n - 1]!;
  const i = floorIndex(l.xs, x);
  const x0 = l.xs[i]!;
  const x1 = l.xs[i + 1]!;
  const k = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
  return l.ys[i]! + (l.ys[i + 1]! - l.ys[i]!) * k;
}

/** The same line read at `n` evenly spaced x positions, so two lines of different lengths can blend point by point. */
function resample(l: Line, n: number, w: number): Line {
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = (i / (n - 1)) * w;
    ys[i] = yAt(l, xs[i]!);
  }
  return { xs, ys };
}

function pathOf(l: Line) {
  let d = '';
  for (let i = 0; i < l.xs.length; i++)
    d += `${i ? 'L' : 'M'}${l.xs[i]!.toFixed(1)},${l.ys[i]!.toFixed(1)}`;
  return d;
}

/** Nearest point to moment `t` in a time-sorted series. */
function nearestIndex(points: Point[], t: number) {
  const i = floorIndex(
    points.map((p) => p.t),
    t,
  );
  const next = points[i + 1];
  return next && Math.abs(next.t - t) < Math.abs(points[i]!.t - t) ? i + 1 : i;
}

/**
 * Value over time, edge to edge across its box: a line that fades in from the left, a fill that fades to nothing, a
 * lime dot grid, round value labels down the right and UTC time labels below. The latest point wears a small
 * diamond. Fewer than two points draw only a flat grey line.
 *
 * Motion runs outside React: the first data sweeps in from the left, a new range or scope morphs the old line into
 * the new one on a spring, and the crosshair glides after the pointer on its own frame loop, so moving across the
 * chart never re-renders anything but whatever `onPick` updates.
 */
export function ValueChart({
  points,
  tone,
  label,
  format,
  showValues = true,
  valueAxis = false,
  onPick,
  className,
}: {
  points: Point[];
  tone: Tone;
  label: string;
  format: (v: number) => string;
  /** Off while balances are hidden, so the value labels do not give them away. */
  showValues?: boolean;
  /** Round value labels down the right edge, inside the plot. */
  valueAxis?: boolean;
  onPick?: (index: number | null) => void;
  className?: string | undefined;
}) {
  const id = useId();
  const [box, width] = useWidth(752);
  const enough = points.length >= 2;

  const W = Math.max(0, width);
  const t0 = points[0]?.t ?? 0;
  const t1 = points[points.length - 1]?.t ?? 0;
  const span = t1 - t0 || 1;
  const [lo, hi] = enough
    ? domainOf(Math.min(...points.map((p) => p.v)), Math.max(...points.map((p) => p.v)))
    : [0, 0];
  const range = hi - lo;
  const x = (t: number) => ((t - t0) / span) * W;
  // A flat series sits in the middle instead of on the floor.
  const y = (v: number) => (range ? PAD + (1 - (v - lo) / range) * (H - 2 * PAD) : H / 2);

  const xy = enough
    ? points.map((p) => [x(p.t), y(p.v)] as const)
    : ([
        [0, H / 2],
        [W, H / 2],
      ] as const);
  const target = lineOf(xy);
  const line = pathOf(target);
  const endY = xy[xy.length - 1]![1];
  const levels =
    valueAxis && enough && showValues && range
      ? valueTicks(lo, hi, H - 2 * PAD).filter(
          (v) => y(v) > 10 && y(v) < H - 10 && Math.abs(y(v) - endY) > END_CLEAR,
        )
      : [];

  // A label centred on its moment would hang past either end, so those near the edges give way.
  const ticks = enough ? timeTicks(t0, t1, W).filter((k) => x(k.t) > 24 && x(k.t) < W - 24) : [];

  const svgRef = useRef<SVGSVGElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const areaRef = useRef<SVGPathElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  const ruleRef = useRef<HTMLSpanElement>(null);
  const levelRef = useRef<HTMLSpanElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const veilRef = useRef<HTMLSpanElement>(null);
  const captionRef = useRef<HTMLElement>(null);

  // What is on screen right now, which a morph starts from and the crosshair rides on.
  const shown = useRef<Line | null>(null);
  const drawnWidth = useRef(-1);
  const hadData = useRef(false);
  const morph = useRef<AnimationPlaybackControls | null>(null);
  const hover = useRef({ on: false, cx: 0, tx: 0, px: 0, idx: -1, raf: 0, last: 0 });
  // The newest geometry and handlers, read by the effects and the frame loop without re-running them.
  const latest = useRef({ target, points, W, enough, onPick, format, x });
  useLayoutEffect(() => {
    latest.current = { target, points, W, enough, onPick, format, x };
  });

  /** Puts the crosshair, the level line, the marker and the veil at the glide's current x, on the line as drawn. */
  const place = () => {
    const h = hover.current;
    const l = shown.current;
    if (!l) return;
    const cy = yAt(l, h.cx);
    const move = (el: HTMLElement | null, tx: number, ty: number) => {
      if (el) el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    };
    move(ruleRef.current, h.cx, 0);
    move(veilRef.current, h.cx, 0);
    move(levelRef.current, 0, cy);
    move(dotRef.current, h.cx, cy);
  };

  const draw = (l: Line, w: number) => {
    shown.current = l;
    const d = pathOf(l);
    lineRef.current?.setAttribute('d', d);
    areaRef.current?.setAttribute('d', `${d}L${w},${H}L0,${H}Z`);
    const end = endRef.current;
    if (end) end.style.transform = `translate3d(${w}px, ${l.ys[l.ys.length - 1] ?? H / 2}px, 0)`;
    if (hover.current.on) place();
  };

  const tick = (now: number) => {
    const h = hover.current;
    const dt = h.last ? Math.min(64, now - h.last) : 16;
    h.last = now;
    h.cx += (h.tx - h.cx) * (1 - Math.exp(-dt / GLIDE_MS));
    const done = Math.abs(h.tx - h.cx) < 0.1;
    if (done) h.cx = h.tx;
    place();
    h.raf = done ? 0 : requestAnimationFrame(tick);
    if (done) h.last = 0;
  };

  /** Aims the crosshair at point `i`: it glides there, and `onPick` hears about each new point. */
  const aim = (i: number) => {
    const { points: pts, x: xOf, onPick: pick, format: fmt } = latest.current;
    const p = pts[i];
    if (!p) return;
    const h = hover.current;
    h.tx = xOf(p.t);
    if (!h.on) {
      h.on = true;
      h.cx = h.tx;
      box.current?.setAttribute('data-hover', '');
    }
    if (i !== h.idx) {
      h.idx = i;
      pick?.(i);
      if (captionRef.current) captionRef.current.textContent = `${fmt(p.v)}, ${utcTime(p.t)}`;
    }
    if (prefersReducedMotion() || typeof requestAnimationFrame === 'undefined') {
      h.cx = h.tx;
      place();
      return;
    }
    if (!h.raf) {
      place();
      h.raf = requestAnimationFrame(tick);
    }
  };

  const release = () => {
    const h = hover.current;
    if (!h.on) return;
    h.on = false;
    h.idx = -1;
    box.current?.removeAttribute('data-hover');
    latest.current.onPick?.(null);
    if (captionRef.current) captionRef.current.textContent = '';
  };

  // Draws each new line: the first data sweeps in, later changes morph from what is on screen, a resize jumps.
  useLayoutEffect(() => {
    const { target: next, W: w, enough: has } = latest.current;
    morph.current?.stop();
    morph.current = null;
    const from = shown.current;
    const sameWidth = drawnWidth.current === w;
    const arriving = has && !hadData.current;
    drawnWidth.current = w;
    hadData.current = has;
    const still = prefersReducedMotion();

    if (arriving || !from || !sameWidth || still) {
      draw(next, w);
      const svg = svgRef.current;
      if (arriving && !still && typeof svg?.animate === 'function') {
        svg.animate(
          [
            { clipPath: `inset(-${PAD}px 100% -${PAD}px -${PAD}px)` },
            { clipPath: `inset(-${PAD}px -${PAD}px -${PAD}px -${PAD}px)` },
          ],
          { duration: DRAW_IN, easing: cssEase('settle') },
        );
        endRef.current?.firstElementChild?.animate(
          [
            { opacity: 0, scale: 0 },
            { opacity: 1, scale: 1 },
          ],
          { duration: 260, delay: DRAW_IN * 0.7, easing: cssEase('settle'), fill: 'backwards' },
        );
      }
    } else {
      // Both lines read at the same x positions, one sample every 3px, then blended on a spring.
      const n = Math.max(24, Math.min(320, Math.round(w / 3)));
      const a = resample(from, n, w);
      const b = resample(next, n, w);
      const mid: Line = { xs: b.xs, ys: new Float64Array(n) };
      morph.current = animate(0, 1, {
        ...SPRING.gentle,
        onUpdate: (k) => {
          for (let i = 0; i < n; i++) mid.ys[i] = a.ys[i]! + (b.ys[i]! - a.ys[i]!) * k;
          draw(mid, w);
        },
        onComplete: () => {
          morph.current = null;
          draw(next, w);
        },
      });
    }

    // A pointer resting on the chart keeps its place in time while the line changes under it.
    const h = hover.current;
    const pts = latest.current.points;
    if (h.on) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (has && first && last)
        aim(nearestIndex(pts, first.t + (h.px / (w || 1)) * (last.t - first.t)));
      else release();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the drawn path string is the geometry's identity
  }, [line, W]);

  useEffect(
    () => () => {
      morph.current?.stop();
      cancelAnimationFrame(hover.current.raf);
    },
    [],
  );

  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    if (!enough) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = Math.min(W, Math.max(0, e.clientX - rect.left));
    hover.current.px = px;
    aim(nearestIndex(points, t0 + (px / (W || 1)) * span));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!enough || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const h = hover.current;
    const from = h.on ? h.idx : points.length - 1;
    const next = Math.min(points.length - 1, Math.max(0, from + (e.key === 'ArrowLeft' ? -1 : 1)));
    h.px = x(points[next]!.t);
    aim(next);
  };

  return (
    <figure className={`vchart vchart--${enough ? tone : 'none'} ${className ?? ''}`}>
      <div
        ref={box}
        className="vchart__plot"
        style={{ height: H }}
        role="img"
        aria-label={label}
        tabIndex={enough ? 0 : undefined}
        onPointerDown={fromPointer}
        onPointerMove={fromPointer}
        onPointerLeave={release}
        onPointerCancel={release}
        onPointerUp={(e) => {
          if (e.pointerType !== 'mouse') release();
        }}
        onKeyDown={onKey}
        onBlur={release}
      >
        {enough && <span className="vchart__grid" aria-hidden="true" />}
        <svg ref={svgRef} width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs>
            <linearGradient
              id={`${id}-fill`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={PAD}
              x2="0"
              y2={H}
            >
              <stop offset="0" stopColor="currentColor" stopOpacity="0.3" />
              <stop offset="0.45" stopColor="currentColor" stopOpacity="0.1" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            {/* The line gathers strength from the left, so the latest stretch reads first. */}
            <linearGradient
              id={`${id}-stroke`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2={W}
              y2="0"
            >
              <stop offset="0" stopColor="currentColor" stopOpacity="0.35" />
              <stop offset="0.3" stopColor="currentColor" stopOpacity="1" />
            </linearGradient>
          </defs>
          {enough && <path ref={areaRef} className="vchart__area" fill={`url(#${id}-fill)`} />}
          <path
            ref={lineRef}
            className="vchart__line"
            style={enough ? { stroke: `url(#${id}-stroke)` } : undefined}
          />
        </svg>
        <span className="vchart__hover" aria-hidden="true">
          <span className="vchart__veil-box">
            <span ref={veilRef} className="vchart__veil" />
          </span>
          <span ref={levelRef} className="vchart__level" />
          <span ref={ruleRef} className="vchart__rule" />
          <span ref={dotRef} className="vchart__dot" />
        </span>
        {levels.map((v) => (
          <span
            key={v}
            className="vchart__y"
            style={{ '--y': `${y(v)}px` } as CSSProperties}
            aria-hidden="true"
          >
            {compact(v)}
          </span>
        ))}
        {enough && (
          <span ref={endRef} className="vchart__end" aria-hidden="true">
            <span className="vchart__end-mark" />
          </span>
        )}
      </div>
      <div className="vchart__axis" style={{ height: AXIS }} aria-hidden="true">
        {ticks.map((k) => (
          <span
            key={k.t}
            className={k.day ? 'vchart__x vchart__x--day' : 'vchart__x'}
            style={{ left: x(k.t) }}
          >
            {k.text}
          </span>
        ))}
      </div>
      <figcaption ref={captionRef} className="sr-only" aria-live="polite" />
    </figure>
  );
}
