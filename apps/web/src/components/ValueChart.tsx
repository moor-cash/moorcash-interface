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
import { cssEase, prefersReducedMotion, SPRING, usePhone } from '../lib/motion';
import { utcTime, type Point } from '../lib/portfolioHistory';

export type Tone = 'up' | 'down' | 'flat';

/** The right-hand column that holds the value labels, so they never sit over the line. */
const AXIS_GUTTER = 64;
/**
 * Phones have no room for that column: the plot runs to both edges of the screen and carries no amounts, which the
 * total above it already gives. The line stops this far short of the edge, so its end dot shows whole.
 */
const END_INSET = 8;
/** Plot height, on a phone too, and the strip under it for the time labels. */
const PLOT_H = 273;
const PHONE_PLOT_H = 232;
const AXIS = 28;
/** Value labels stand about this far apart. */
const VALUE_STEP_PX = 26;
/** Room above and below so the stroke, the end dot and its halo are never clipped. */
const PAD = 16;
/** Room above the line on a phone, for the moment written over the finger. */
const PHONE_TOP = 40;
/** That moment stays this far from the sides of the screen. */
const WHEN_INSET = 12;
/**
 * The plot never spans less than this share of the value, so a price tick of a few dollars on a large balance draws
 * as the near-flat line it is instead of a cliff from top to bottom.
 */
const MIN_SPAN = 0.01;
/** Milliseconds the line takes to sweep in from the left the first time it has data. */
const DRAW_IN = 560;
/** Time constant of the crosshair's glide toward the picked point: it settles in about 150 ms. */
const GLIDE_MS = 42;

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
];
/** Month counts a label can step by once days no longer fit. */
const MONTH_STEPS = [1, 2, 3, 6, 12];
const MONTH = 30.44 * DAY;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const dayText = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
const clockText = (d: Date) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;

type Tick = { t: number; text: string; day: boolean };

/**
 * Time labels on round UTC moments, as many as fit. Within a day they read as clock times and the first moment of a
 * new day reads as its date, in bold; over weeks every label is a date and a new month is the bold one. Past that
 * the labels sit on month starts, and each January reads as its year in bold, so a date is never mistaken for one.
 */
function timeTicks(t0: number, t1: number, room: number): Tick[] {
  const span = t1 - t0;
  if (span <= 0) return [];
  const fit = Math.max(2, Math.floor(room / 84));
  const step = STEPS.find((s) => span / s <= fit);
  if (step === undefined) return monthTicks(t0, t1, room);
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

function monthTicks(t0: number, t1: number, room: number): Tick[] {
  // A month name is shorter than a date, so these labels can sit closer.
  const fit = Math.max(2, Math.floor(room / 56));
  const every = MONTH_STEPS.find((k) => (t1 - t0) / (k * MONTH) <= fit) ?? 12;
  const start = new Date(t0);
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth() + 1;
  m = Math.ceil(m / every) * every;
  const ticks: Tick[] = [];
  for (let t = Date.UTC(y, m, 1); t <= t1; t = Date.UTC(y, m, 1)) {
    const d = new Date(t);
    const january = d.getUTCMonth() === 0;
    ticks.push({
      t,
      text: january ? String(d.getUTCFullYear()) : MONTHS[d.getUTCMonth()]!,
      day: january,
    });
    m += every;
    y += Math.floor(m / 12);
    m %= 12;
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

/** `apart` is how far the labels stand from each other: under a cent they need more decimals to read as different. */
const compact = (v: number, apart: number) => {
  const digits = apart > 0 && apart < 0.01 ? Math.min(8, 1 - Math.floor(Math.log10(apart))) : 2;
  return `$${v.toLocaleString('en-US', {
    notation: Math.abs(v) >= 100_000 ? 'compact' : 'standard',
    minimumFractionDigits: digits > 2 ? digits : undefined,
    maximumFractionDigits: Math.abs(v) >= 100_000 ? 2 : Math.abs(v) >= 1000 ? 0 : digits,
  })}`;
};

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

/**
 * A soft line through every point: monotone cubic segments (Fritsch–Carlson), so it bends smoothly between readings
 * but never swings above or below them.
 */
function pathOf(l: Line) {
  const { xs, ys } = l;
  const n = xs.length;
  if (n === 0) return '';
  const p = (i: number) => `${xs[i]!.toFixed(1)},${ys[i]!.toFixed(1)}`;
  if (n < 3) return Array.from({ length: n }, (_, i) => `${i ? 'L' : 'M'}${p(i)}`).join('');
  const d: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = xs[i + 1]! - xs[i]! || 1e-6;
    d.push((ys[i + 1]! - ys[i]!) / dx);
  }
  m.push(d[0]!);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2);
  m.push(d[n - 2]!);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / d[i]!;
    const b = m[i + 1]! / d[i]!;
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * d[i]!;
      m[i + 1] = t * b * d[i]!;
    }
  }
  let out = `M${p(0)}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (xs[i + 1]! - xs[i]!) / 3;
    const c1 = `${(xs[i]! + dx).toFixed(1)},${(ys[i]! + m[i]! * dx).toFixed(1)}`;
    const c2 = `${(xs[i + 1]! - dx).toFixed(1)},${(ys[i + 1]! - m[i + 1]! * dx).toFixed(1)}`;
    out += `C${c1} ${c2} ${p(i + 1)}`;
  }
  return out;
}

/**
 * A light centred moving average over the drawn heights, so minute-to-minute price ticks read as a soft line instead
 * of jitter. Drawing only: every figure shown still comes from the points. The window narrows toward either end, so
 * the line starts and ends on the real values.
 */
function soften(ys: number[], radius: number): number[] {
  if (radius < 1) return ys;
  return ys.map((_, i) => {
    const r = Math.min(radius, i, ys.length - 1 - i);
    let sum = 0;
    for (let j = i - r; j <= i + r; j++) sum += ys[j]!;
    return sum / (2 * r + 1);
  });
}

/**
 * Points averaged either side: about one in a hundred, or about 6px worth where points are packed tighter than that
 * on a narrow plot, and never more than one in thirty, so a real move still reads as one.
 */
const softRadius = (n: number, px: number) =>
  Math.min(
    Math.round(n / 30),
    Math.max(Math.round(n / 100), Math.round((6 * n) / Math.max(1, px))),
  );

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
 * Value over time, edge to edge across its box: a thin soft line through the points (lightly averaged where they
 * are dense), a fill that fades out under it, a dotted grid, round value labels down the right and UTC time labels
 * below. A phone draws no grid and no amounts: a dashed level marks where the range opened, so the line reads as above
 * or below it. The latest point wears a round dot ringed in the page colour. Fewer than two points draw only a flat
 * grey line.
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
  const [box, width] = useWidth(752);
  const enough = points.length >= 2;
  const phone = usePhone();
  const fillId = useId();

  const H = phone ? PHONE_PLOT_H : PLOT_H;
  const W = Math.max(0, width);
  // With value labels, they get their own column on the right and the line runs edge to edge across the rest.
  const PW = Math.max(0, W - (phone ? END_INSET : valueAxis ? AXIS_GUTTER : 0));
  const top = phone ? PHONE_TOP : PAD;
  const t0 = points[0]?.t ?? 0;
  const t1 = points[points.length - 1]?.t ?? 0;
  const span = t1 - t0 || 1;
  const [lo, hi] = enough
    ? domainOf(Math.min(...points.map((p) => p.v)), Math.max(...points.map((p) => p.v)))
    : [0, 0];
  const range = hi - lo;
  const x = (t: number) => ((t - t0) / span) * PW;
  // A flat series sits in the middle instead of on the floor.
  const y = (v: number) => (range ? top + (1 - (v - lo) / range) * (H - top - PAD) : H / 2);

  const drawn = enough
    ? soften(
        points.map((p) => p.v),
        softRadius(points.length, PW),
      )
    : [];
  const xy = enough
    ? points.map((p, i) => [x(p.t), y(drawn[i]!)] as const)
    : ([
        [0, H / 2],
        [PW, H / 2],
      ] as const);
  const target = lineOf(xy);
  const line = pathOf(target);
  const levels =
    valueAxis && !phone && enough && showValues && range
      ? valueTicks(lo, hi, H - 2 * PAD).filter((v) => y(v) > 8 && y(v) < H - 8)
      : [];

  const levelStep = levels.length > 1 ? levels[1]! - levels[0]! : 0;
  // A label centred on its moment would hang past either end, so those near the edges give way.
  const ticks = enough ? timeTicks(t0, t1, PW).filter((k) => x(k.t) > 24 && x(k.t) < PW - 24) : [];

  const svgRef = useRef<SVGSVGElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const areaRef = useRef<SVGPathElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  const ruleRef = useRef<HTMLSpanElement>(null);
  const levelRef = useRef<HTMLSpanElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const veilRef = useRef<HTMLSpanElement>(null);
  const whenRef = useRef<HTMLSpanElement>(null);
  const captionRef = useRef<HTMLElement>(null);

  // What is on screen right now, which a morph starts from and the crosshair rides on.
  const shown = useRef<Line | null>(null);
  const drawnWidth = useRef(-1);
  const hadData = useRef(false);
  const morph = useRef<AnimationPlaybackControls | null>(null);
  const hover = useRef({ on: false, cx: 0, tx: 0, px: 0, idx: -1, raf: 0, last: 0, when: 0 });
  // The newest geometry and handlers, read by the effects and the frame loop without re-running them.
  const fill = phone ? W : PW;
  const latest = useRef({ target, points, W: PW, fill, enough, onPick, format, x });
  useLayoutEffect(() => {
    latest.current = { target, points, W: PW, fill, enough, onPick, format, x };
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
    const edge = WHEN_INSET + h.when / 2;
    move(whenRef.current, Math.min(latest.current.fill - edge, Math.max(edge, h.cx)), 0);
  };

  const draw = (l: Line, w: number) => {
    shown.current = l;
    const d = pathOf(l);
    lineRef.current?.setAttribute('d', d);
    const edge = latest.current.fill;
    const endY = l.ys[l.ys.length - 1] ?? H / 2;
    areaRef.current?.setAttribute('d', `${d}L${edge},${endY}L${edge},${H}L0,${H}Z`);
    const end = endRef.current;
    if (end) end.style.transform = `translate3d(${w}px, ${endY}px, 0)`;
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
      if (whenRef.current) {
        whenRef.current.textContent = utcTime(p.t);
        h.when = whenRef.current.offsetWidth;
      }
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
            { opacity: 0, scale: 0.5 },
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

  // The plot's left edge, read when the pointer arrives: reading it on every move would lay the page out mid-frame.
  const left = useRef(0);
  const enter = (e: PointerEvent<HTMLDivElement>) => {
    left.current = e.currentTarget.getBoundingClientRect().left;
  };
  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    if (!enough) return;
    const px = Math.min(PW, Math.max(0, e.clientX - left.current));
    hover.current.px = px;
    aim(nearestIndex(points, t0 + (px / (PW || 1)) * span));
  };
  // Arrows step one point, Home and End jump to either end, Escape lets the crosshair go.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!enough) return;
    if (e.key === 'Escape') {
      if (hover.current.on) e.preventDefault();
      release();
      return;
    }
    const last = points.length - 1;
    const h = hover.current;
    const from = h.on ? h.idx : last;
    const to: Record<string, number> = {
      ArrowLeft: from - 1,
      ArrowRight: from + 1,
      Home: 0,
      End: last,
    };
    if (!(e.key in to)) return;
    e.preventDefault();
    const next = Math.min(last, Math.max(0, to[e.key]!));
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
        onPointerEnter={enter}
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
        {enough && !phone && <span className="vchart__grid" aria-hidden="true" />}
        {enough && phone && (
          <span
            className="vchart__open"
            style={{ '--y': `${y(points[0]!.v)}px` } as CSSProperties}
            aria-hidden="true"
          />
        )}
        <svg ref={svgRef} width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          {enough && (
            <>
              <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity={0.24} />
                <stop offset="1" stopColor="currentColor" stopOpacity={0.02} />
              </linearGradient>
              <path ref={areaRef} className="vchart__area" fill={`url(#${fillId})`} />
            </>
          )}
          <path ref={lineRef} className="vchart__line" />
        </svg>
        <span className="vchart__hover" aria-hidden="true">
          <span className="vchart__veil-box">
            <span ref={veilRef} className="vchart__veil" />
          </span>
          <span ref={levelRef} className="vchart__level" />
          <span ref={ruleRef} className="vchart__rule" />
          <span ref={dotRef} className="vchart__dot" />
          {phone && <span ref={whenRef} className="vchart__when" />}
        </span>
        {levels.map((v) => (
          <span
            key={v}
            className="vchart__y"
            style={{ '--y': `${y(v)}px` } as CSSProperties}
            aria-hidden="true"
          >
            {compact(v, levelStep)}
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
