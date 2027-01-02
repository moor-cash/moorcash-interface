import { expect, it } from 'vitest';

import { swappedText } from '../src/swap/unpaidText';

const swap = { sold: 'ETH', bought: 'USDG', entered: 0.002, out: 3.03, paid: 0, toOthers: 0 };

it('names what a swap brought, and only calls it about that while the chain has not been read', () => {
  expect(swappedText(swap)).toBe('Swapped 0.002 ETH for 3.03 USDG.');
  expect(swappedText({ ...swap, quoted: true })).toBe('Swapped 0.002 ETH for about 3.03 USDG.');
});

it('names the addresses paid, also while the chain has not been read', () => {
  const paying = { ...swap, paid: 1, toOthers: 1 };
  expect(swappedText(paying)).toBe('Swapped 0.002 ETH, paid 1 Moor address and kept 2.03 USDG.');
  expect(swappedText({ ...paying, paid: 2, quoted: true })).toBe(
    'Swapped 0.002 ETH, paid 2 Moor addresses and kept about 2.03 USDG.',
  );
});

it('says who is still being paid', () => {
  expect(swappedText({ ...swap, paid: 2, toOthers: 2, unfinished: 1 })).toBe(
    'Swapped 0.002 ETH for 3.03 USDG. 1 Moor address is still being paid.',
  );
});
