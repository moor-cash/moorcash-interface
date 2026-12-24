import { TokenIcon, UnlistedMark } from '../components/Logos';
import type { Collateral } from '../lib/earnMarkets';
import type { EarnVault } from '../lib/earnVaults';
import { listedSymbolAt } from '../lib/market';

const WETH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73';
/** Collateral Moor does not list but can name for certain, by its address on Robinhood Chain. */
const FILES: Record<string, LendingLogo> = {
  '0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34': 'usde',
  '0x40858070814a57fdf33a613ae84fe0a8b4a874f7': 'syrupusdg',
  '0xfed493f38c1aacb4ea4e6a11f8b9287849ee0096': 'mglo',
  '0xde770c84fe66e063336b31737cfe9790f18c4087': 'spusdg',
};

type LendingLogo = 'usde' | 'syrupusdg' | 'mglo' | 'spusdg' | 'morpho' | 'steakhouse';

/** The logo of a token or a firm that only Earn names. */
export function LendingMark({ name, size }: { name: LendingLogo; size: number }) {
  return (
    <img
      className="logo logo--round"
      src={`/logos/lending/${name}.svg`}
      width={size}
      height={size}
      alt=""
      decoding="async"
    />
  );
}

/** A logo goes by the contract's address, never by the name it gives itself; an unknown one gets its initials. */
export function CollateralMark({
  vault,
  of,
  size,
}: {
  vault: EarnVault;
  of: Pick<Collateral, 'address' | 'symbol'>;
  size: number;
}) {
  const address = of.address.toLowerCase();
  const file = FILES[address];
  if (file) return <LendingMark name={file} size={size} />;
  const listed = address === WETH ? 'ETH' : listedSymbolAt(vault.chain, address);
  return listed ? (
    <TokenIcon symbol={listed} size={size} />
  ) : (
    <UnlistedMark symbol={of.symbol} size={size} />
  );
}
