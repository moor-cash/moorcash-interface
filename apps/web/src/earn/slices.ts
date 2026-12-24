import type { Collateral, VaultLending } from '../lib/earnMarkets';

const HUES = ['sky', 'orange', 'robin', 'amber', 'teal'];
/** Under a thousandth of the vault, a line tells a reader nothing. */
const SMALL = 0.001;

export type Slice = { key: string; name: string; amount: number; hue: string; of: Collateral[] };

/** What a vault's money stands behind, one slice per collateral, the crumbs together and the idle cash last. */
export function slicesOf(lending: VaultLending, asset: string): Slice[] {
  const all = lending.collateral.reduce((sum, c) => sum + c.lent, lending.idle);
  const main = lending.collateral.filter((c) => c.lent >= all * SMALL);
  const rest = lending.collateral.slice(main.length);
  const slices: Slice[] = main.map((c, i) => ({
    key: c.address,
    name: c.symbol,
    amount: c.lent,
    hue: HUES[i % HUES.length]!,
    of: [c],
  }));
  const crumbs = rest.reduce((sum, c) => sum + c.lent, 0);
  if (crumbs > 0)
    slices.push({
      key: 'rest',
      name: `${rest.length} others`,
      amount: crumbs,
      hue: 'red',
      of: rest,
    });
  if (lending.idle > 0)
    slices.push({
      key: 'idle',
      name: `${asset}, not lent`,
      amount: lending.idle,
      hue: 'idle',
      of: [],
    });
  return slices;
}
