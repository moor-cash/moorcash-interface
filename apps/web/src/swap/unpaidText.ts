import { shortAmount } from '../lib/market';

export const addresses = (n: number) => (n === 1 ? '1 Moor address' : `${n} Moor addresses`);
export const paidText = (n: number) => {
  if (n === 0) return 'Everyone was paid already.';
  return n === 1
    ? 'Paid the last address of your swap.'
    : `Paid the ${n} remaining addresses of your swap.`;
};

/** What a finished swap says. `quoted` means the amounts are the quote's, because the scan is still behind the chain. */
export function swappedText(swap: {
  sold: string;
  bought: string;
  entered: number;
  out: number;
  /** Moor addresses paid out of the swap, and what they get together. */
  paid: number;
  toOthers: number;
  unfinished?: number;
  quoted?: boolean;
}) {
  const { bought, paid, unfinished = 0 } = swap;
  const entered = `Swapped ${shortAmount(swap.entered)} ${swap.sold}`;
  const brought = (n: number) => `${swap.quoted ? 'about ' : ''}${shortAmount(n)} ${bought}`;
  if (unfinished > 0)
    return `${entered} for ${brought(swap.out)}. ${addresses(unfinished)} ${unfinished === 1 ? 'is' : 'are'} still being paid.`;
  if (paid === 0) return `${entered} for ${brought(swap.out)}.`;
  // What the router really paid, less every address, follow-ups included.
  return `${entered}, paid ${addresses(paid)} and kept ${brought(Math.max(swap.out - swap.toOthers, 0))}.`;
}
