import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { utcTime, type Point } from '../lib/portfolioHistory';

export type Tone = 'up' | 'down' | 'flat';

/** Plot height and the strip under it for the time labels. */
const H = 273;
const AXIS = 28;
/** Room on the right for the value labels. */
const GUTTER = 66;
/** Clear space between the end dot and the value beside it. */
const LABEL_GAP = 10;
/** Room above and below so the stroke, the end dot and its halo are never clipped. */
const PAD = 16;
/**
 * The plot never spans less than this share of the value, so a price tick of a few dollars on a large balance draws
 * as the near-flat line it is instead of a cliff from top to bottom.
 */
const MIN_SPAN = 0.01;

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

/**
 * Value over time: a thin line drawn straight from one recorded point to the next, a fill that fades to nothing, a
 * dotted grid, the latest value on the right and UTC time labels below. Fewer than two points draw only a flat grey
 * line. Pointer, touch drag or arrow keys pick a point: the line past it fades and `onPick` gets its index, so the
 * page can show that moment's value in its own headline.
 */
export function ValueChart({
  points,
  tone,
  label,
  format,
  showValues = true,
  onPick,
  className,
}: {
  points: Point[];
  tone: Tone;
  label: string;
  format: (v: number) => string;
  /** Off while balances are hidden, so the value label does not give them away. */
  showValues?: boolean;
  onPick?: (index: number | null) => void;
  className?: string | undefined;
}) {
  const id = useId();
  const [box, width] = useWidth(752);
  const [at, setAtState] = useState<number | null>(null);
  const enough = points.length >= 2;
  const setAt = (next: number | null) => {
    setAtState(next);
    onPick?.(next);
  };
  // A pick past the end of a series that just shrank (a new range) reads as no pick.
  const picked = at !== null && at < points.length ? at : null;

  const W = Math.max(0, width - GUTTER);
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
  const line = xy
    .map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`)
    .join('');
  const area = `${line}L${W},${H}L0,${H}Z`;
  const top = enough ? Math.min(...xy.map(([, py]) => py)) : H / 2;
  const end = xy[xy.length - 1]!;
  const last = points[points.length - 1];

  // A label centred on its moment would hang past either end, so those near the edges give way.
  const ticks = enough ? timeTicks(t0, t1, W).filter((k) => x(k.t) > 24 && x(k.t) < W - 24) : [];

  const nearest = (px: number) => {
    const t = t0 + (px / (W || 1)) * span;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(p.t - t) < Math.abs(points[best]!.t - t)) best = i;
    });
    return best;
  };
  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    if (!enough) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const next = nearest(Math.min(W, Math.max(0, e.clientX - rect.left)));
    if (next !== picked) setAt(next);
  };
  const clear = () => {
    if (picked !== null) setAt(null);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!enough || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const step = e.key === 'ArrowLeft' ? -1 : 1;
    setAt(Math.min(points.length - 1, Math.max(0, (picked ?? points.length - 1) + step)));
  };

  const shown = picked === null ? null : points[picked];
  const sx = shown ? x(shown.t) : W;
  const sy = shown ? y(shown.v) : 0;
  const trace = (
    <>
      {enough && <path className="vchart__area" d={area} fill={`url(#${id}-fill)`} />}
      <path className="vchart__line" d={line} />
    </>
  );
  return (
    <figure className={`vchart vchart--${enough ? tone : 'none'} ${className ?? ''}`}>
      <div
        ref={box}
        className="vchart__plot"
        style={{ height: H }}
        role="img"
        aria-label={label}
        tabIndex={enough ? 0 : undefined}
        onPointerDown={pickAt}
        onPointerMove={pickAt}
        onPointerLeave={clear}
        onPointerCancel={clear}
        onPointerUp={(e) => {
          if (e.pointerType !== 'mouse') clear();
        }}
        onKeyDown={onKey}
        onBlur={clear}
      >
        {enough && <span className="vchart__grid" aria-hidden="true" />}
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs>
            <linearGradient
              id={`${id}-fill`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={top}
              x2="0"
              y2={H}
            >
              <stop offset="0" stopColor="currentColor" stopOpacity="0.37" />
              <stop offset="0.3" stopColor="currentColor" stopOpacity="0.18" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            <clipPath id={`${id}-past`}>
              <rect x={-PAD} y={-PAD} width={Math.max(0, sx + PAD)} height={H + 2 * PAD} />
            </clipPath>
            <clipPath id={`${id}-after`}>
              <rect x={sx} y={-PAD} width={Math.max(0, W - sx + PAD)} height={H + 2 * PAD} />
            </clipPath>
          </defs>
          {shown ? (
            <>
              <g clipPath={`url(#${id}-past)`}>{trace}</g>
              <g className="vchart__after" clipPath={`url(#${id}-after)`}>
                {trace}
              </g>
              <line className="vchart__level" x1={0} x2={W} y1={sy} y2={sy} />
              <line className="vchart__rule" x1={sx} x2={sx} y1={0} y2={H} />
            </>
          ) : (
            trace
          )}
        </svg>
        {enough && showValues && last && !shown && (
          <span
            className="vchart__y"
            style={{ left: end[0] + LABEL_GAP, top: end[1] }}
            aria-hidden="true"
          >
            {compact(last.v)}
          </span>
        )}
        {enough && !shown && (
          <span className="vchart__end" style={{ left: end[0], top: end[1] }} aria-hidden="true" />
        )}
        {shown && <span className="vchart__dot" style={{ left: sx, top: sy }} aria-hidden="true" />}
      </div>
      <div className="vchart__axis" style={{ height: AXIS, width: W }} aria-hidden="true">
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
      <figcaption className="sr-only" aria-live="polite">
        {shown ? `${format(shown.v)}, ${utcTime(shown.t)}` : ''}
      </figcaption>
    </figure>
  );
}
