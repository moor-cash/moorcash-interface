const HEX = '0123456789abcdef';

/** Repeatable hex noise, so one seed draws the same text on every render. */
export function noise(seed: number, n: number) {
  let h = seed * 2_654_435_761;
  return Array.from({ length: n }, () => {
    h = Math.imul(h ^ (h >>> 15), 2_246_822_519) + 0x9e3779b9;
    return HEX[(h >>> 11) & 15];
  }).join('');
}
