import { formatUnits } from 'viem';

import type { ChainId } from './market';
import { NETWORKS } from './onchain';

/** Number formatting shared by every page that reads contracts: the vote pages and the relayer pages. */

const DAY = 86_400;

/** Basis points as a percentage without trailing zeros: 100 → "1", 1050 → "10.5", 1 → "0.01". */
export const bpsText = (bps: number) => (bps / 100).toFixed(2).replace(/\.?0+$/, '');

/** A fraction from 0 to 1 as a percentage without trailing zeros: 0.25 → "25", 1/3 → "33.33". */
export const fractionText = (fraction: number) => (fraction * 100).toFixed(2).replace(/\.?0+$/, '');

/** `part` as a percentage of `whole`, to two places at most; "0" when there is no whole. */
export function pctText(part: bigint, whole: bigint): string {
  if (whole <= 0n) return '0';
  const hundredths = (part * 10_000n) / whole;
  return (Number(hundredths) / 100).toFixed(2).replace(/\.?0+$/, '');
}

/** Token amounts in base units, grouped, with up to `places` decimals and no float rounding of large values. */
export function amountText(v: bigint, decimals: number, places = 2): string {
  const [whole = '0', frac = ''] = formatUnits(v, decimals).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cut = frac.slice(0, places).replace(/0+$/, '');
  if (!cut && v > 0n && whole === '0') return `<0.${'0'.repeat(Math.max(places - 1, 0))}1`;
  return cut ? `${grouped}.${cut}` : grouped;
}

const SCALES = [
  [10n ** 12n, 'T'],
  [10n ** 9n, 'B'],
  [10n ** 6n, 'M'],
  [10n ** 3n, 'K'],
] as const;

/**
 * An amount to read at a glance: 1M, 1.25M, 25K. Always rounded down, so a stake just under the minimum never reads as
 * the minimum. Under 10,000 the digits are as short, and stay. Anything a person acts on shows `amountText`.
 */
export function amountShort(v: bigint, decimals: number): string {
  const whole = v / 10n ** BigInt(decimals);
  const scale = whole >= 10_000n && SCALES.find(([size]) => whole >= size);
  if (!scale) return amountText(v, decimals);
  const [size, letter] = scale;
  return amountText((whole * 100n) / size, 2) + letter;
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/**
 * Time left until a deadline. `long` reads "3 days 4 hours" and counts seconds in the last hour; `short` is for
 * list rows ("3d 4h"). Zero or less reads as "0 seconds" / "0s".
 */
export function timeLeft(seconds: number, style: 'long' | 'short' = 'long'): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / DAY);
  const h = Math.floor((s % DAY) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (style === 'short') {
    if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
    if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
    if (m > 0) return `${m}m`;
    return `${sec}s`;
  }
  if (d > 0) return h > 0 ? `${plural(d, 'day')} ${plural(h, 'hour')}` : plural(d, 'day');
  if (h > 0) return m > 0 ? `${plural(h, 'hour')} ${plural(m, 'minute')}` : plural(h, 'hour');
  if (m > 0)
    return sec > 0 ? `${plural(m, 'minute')} ${plural(sec, 'second')}` : plural(m, 'minute');
  return plural(sec, 'second');
}

/** A whole-day duration reads "7 days"; anything else falls back to hours. */
export function durationText(seconds: number): string {
  if (seconds % DAY === 0) return plural(seconds / DAY, 'day');
  if (seconds % 3600 === 0) return plural(seconds / 3600, 'hour');
  return timeLeft(seconds);
}

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
export const dateText = (unix: number) => dateFmt.format(new Date(unix * 1000));
export const dateTimeText = (unix: number) => dateTimeFmt.format(new Date(unix * 1000));

export const explorerAddress = (chain: ChainId, a: string) =>
  NETWORKS[chain].explorer ? `${NETWORKS[chain].explorer}/address/${a}` : null;
export const explorerTx = (chain: ChainId, hash: string) =>
  NETWORKS[chain].explorer ? `${NETWORKS[chain].explorer}/tx/${hash}` : null;
