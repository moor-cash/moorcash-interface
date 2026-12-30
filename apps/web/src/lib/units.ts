import { formatUnits } from 'viem';

/** Decimal input text to base units, without going through floating point. */
export function toUnits(text: string, decimals: number) {
  const [whole = '0', frac = '', ...more] = text.trim().split('.');
  if (more.length > 0 || !/^\d*$/.test(whole) || !/^\d*$/.test(frac)) return 0n;
  return BigInt((whole || '0') + frac.slice(0, decimals).padEnd(decimals, '0'));
}

/** The nearest number there is. Dividing one by another rounds twice, and could show a balance a cent short. */
export const fromUnits = (v: bigint, decimals: number) => Number(formatUnits(v, decimals));
