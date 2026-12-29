/** Four numbers of an address, 0 to 255: its first bytes, or for a Solana address, which is no hex, its first letters. */
function numbersOf(address: string): [number, number, number, number] {
  const hex = /^0x([0-9a-f]{8})/i.exec(address)?.[1];
  const at = (i: number) =>
    hex
      ? parseInt(hex.slice(i * 2, i * 2 + 2), 16)
      : ((address.charCodeAt(i * 2) || 0) * 31 + (address.charCodeAt(i * 2 + 1) || 0) * 7) % 256;
  return [at(0), at(1), at(2), at(3)];
}

/**
 * A small mark that is always the same for one address and almost always different between two: two hues and an
 * angle read from the address. Lightness and chroma stay fixed, so every wallet gets an equally calm pair.
 */
export function avatarStyle(address: string) {
  const [a, b, c, d] = numbersOf(address);
  const hue = (a * 256 + b) % 360;
  const shift = 60 + (c % 120);
  return {
    background: `linear-gradient(${d}deg, oklch(0.82 0.11 ${hue}), oklch(0.62 0.14 ${(hue + shift) % 360}))`,
  };
}
