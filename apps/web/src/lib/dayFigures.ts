import type { Point } from './portfolioHistory';

/** A price in dollars: cents from $1 up, four significant figures below it. */
export const priceText = (n: number) =>
  n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    ...(n >= 1 ? {} : { minimumFractionDigits: 2, maximumSignificantDigits: 4 }),
  });

const compact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

/** "$1.7M" */
export const compactUsd = (n: number) => compact.format(n);

/** How far the price has moved since the day's first reading, as a fraction; null when there is none. */
export function dayChange(path: Point[] | undefined, now: number | null): number | null {
  const first = path?.[0]?.v;
  return first && now !== null ? now / first - 1 : null;
}

/** SVG path data for a price line across a box, with the last point's place. Flat prices sit at mid height. */
export function sparkline(path: Point[], width: number, height: number) {
  const first = path[0];
  const last = path[path.length - 1];
  if (!first || !last || path.length < 2) return null;
  const low = Math.min(...path.map((p) => p.v));
  const span = Math.max(...path.map((p) => p.v)) - low;
  // Under a tenth of a percent is a peg holding, which must not be drawn as a mountain range.
  const flat = span / last.v < 0.001;
  const x = (p: Point) => ((p.t - first.t) / (last.t - first.t)) * width;
  const y = (p: Point) => (flat ? height / 2 : height - ((p.v - low) / span) * height);
  const line = path.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p).toFixed(1)}`).join('');
  return { line, end: { x: x(last), y: y(last) } };
}
