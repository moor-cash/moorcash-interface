import type { ListedSymbol, Symbol } from './market';
import { plainSymbol } from './tokens';

/**
 * Each listed token's own colour, taken from its logo. One that is black, or too dark to show on the dark theme, gets
 * a lighter shade of itself.
 */
const TONES: Record<ListedSymbol, string> = {
  ETH: '#627eea',
  BNB: '#f0b90b',
  SOL: '#9945ff',
  USDC: '#2775ca',
  USDT: '#26a17b',
  DAI: '#f8b62d',
  WBTC: '#f09242',
  USDG: '#a3cb3c',
  NVDA: '#77b901',
  SPY: '#7a45b8',
  SPCX: '#8e8e93',
  PONS: '#a4aba4',
  GOOGL: '#4385f5',
  META: '#0a7cff',
  AAPL: '#8e8e93',
  QQQ: '#6a3da8',
  TSLA: '#e31937',
  CASHCAT: '#a08a76',
  cbBTC: '#0051fe',
  CRCL: '#8656ef',
  GLD: '#b5652f',
  MSTR: '#d9232e',
  AMD: '#ed1d26',
  COIN: '#0051fe',
  AMC: '#ca2f2d',
};

const MARK_HUES = ['sky', 'teal', 'orange', 'green', 'pink', 'blue'];

/** The colour of the disc an unlisted token wears instead of a logo, always the same for its symbol. */
export function markTone(symbol: Symbol) {
  const seed = [...plainSymbol(symbol)].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) % 997;
  return `var(--hue-${MARK_HUES[seed % MARK_HUES.length]!})`;
}

/** The colour that stands for a token: its logo's, or its disc's. */
export const tokenTone = (symbol: Symbol): string =>
  (TONES as Partial<Record<Symbol, string>>)[symbol] ?? markTone(symbol);

/** `symbol` is missing on the one that gathers what is left. */
export type Segment = { key: string; symbol?: Symbol; v: number; tone: string };

/** More arcs than this are too thin to tell apart. */
const SHOWN = 8;

/** The parts of a total split by token, largest first, with whatever is left past the first eight as one. */
export function segmentsOf(parts: { symbol: Symbol; v: number }[]): Segment[] {
  const rest = parts.slice(SHOWN).reduce((sum, x) => sum + x.v, 0);
  return [
    ...parts.slice(0, SHOWN).map((x) => ({ key: x.symbol, ...x, tone: tokenTone(x.symbol) })),
    ...(rest > 0 ? [{ key: 'rest', v: rest, tone: 'var(--ink-3)' }] : []),
  ];
}

/** The least an arc takes of the ring, in hundredths, so a tiny share can still be seen and pointed at. */
const LEAST = 2.5;
const GAP = 1;

/** Where each value's arc starts on a ring, how far it goes and the space it leaves, in hundredths of the ring. */
export function arcsOf(values: number[]): { start: number; length: number; gap: number }[] {
  const total = values.reduce((sum, v) => sum + v, 0);
  const raised = values.map((v) => Math.max((v / total) * 100, LEAST));
  const over = raised.reduce((sum, v) => sum + v, 0) / 100;
  const gap = values.length > 1 ? GAP : 0;
  let start = 0;
  return raised.map((v) => {
    const arc = { start, length: v / over, gap };
    start += arc.length;
    return arc;
  });
}
