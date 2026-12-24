import type { ChainId } from './chains';

/**
 * A lending vault Earn offers (ADR-0054). A private balance holds the vault's own share token, bought and sold
 * in a Private Swap whose route is the vault's deposit or redeem call, so the pool needs nothing new. Shares never
 * change in number; each one is worth a little more of `asset` as borrowers pay interest.
 */
export type EarnVault = {
  chain: ChainId;
  /** The share token as the app keys it, and as its contract names it. */
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
  /** What the vault lends. */
  asset: string;
  assetAddress: `0x${string}`;
  assetDecimals: number;
  curator: string;
  /** The curator's file in /logos/lending. */
  curatorLogo: 'steakhouse';
};

/**
 * Only vaults Moor checked by hand. Steakhouse USDG, checked on chain 2026-12-24: a Morpho Vault V2 with no
 * performance or management fee and no gate on who may hold, deposit or withdraw. USDG comes back at once only while
 * the vault has it on hand; a withdrawal it cannot pay in full is refused whole.
 */
export const EARN_VAULTS: readonly EarnVault[] = [
  {
    chain: 'robinhood',
    symbol: 'steakUSDG',
    name: 'Steakhouse USDG',
    address: '0xBeEff033F34C046626B8D0A041844C5d1A5409dd',
    decimals: 18,
    asset: 'USDG',
    assetAddress: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    assetDecimals: 6,
    curator: 'Steakhouse Financial',
    curatorLogo: 'steakhouse',
  },
];

/** The vault whose shares go by this symbol, or null for any other token. */
export const earnVaultOf = (symbol: string): EarnVault | null =>
  EARN_VAULTS.find((v) => v.symbol === symbol) ?? null;
