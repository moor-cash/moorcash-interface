const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** A token's address as its own network writes it. The app holds one on Solana as its 32 bytes in hex. */
export function tokenAddressText(address: string): string {
  if (!/^0x[0-9a-f]{64}$/.test(address)) return address;
  let text = '';
  for (let n = BigInt(address); n > 0n; n /= 58n) text = BASE58[Number(n % 58n)]! + text;
  const zeros = /^(00)*/.exec(address.slice(2))![0].length / 2;
  return '1'.repeat(zeros) + text;
}
