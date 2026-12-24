import { usdOf, type Symbol } from '../lib/market';

/** A rate as a yearly percentage, "3.24%"; a dash while unknown. */
export const rateText = (rate: number | null) =>
  rate === null ? '—' : `${(rate * 100).toFixed(2)}%`;

const COMPACT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** A large amount of a token in short dollars, "$598.85M"; a dash while either figure is unknown. */
export function bigUsd(amount: number | null | undefined, symbol: Symbol): string {
  const value = amount === null || amount === undefined ? null : usdOf(amount, symbol);
  return value === null ? '—' : COMPACT.format(value);
}

/** A stretch of days in the unit people would say it in: "5 days", "6 weeks", "4 months". */
export function daysText(days: number): string {
  const [n, unit] =
    days < 14 ? [days, 'day'] : days < 90 ? [days / 7, 'week'] : [days / 30.4, 'month'];
  const whole = Math.max(1, Math.round(n));
  return `${whole} ${unit}${whole === 1 ? '' : 's'}`;
}
