import type { ChainId } from './chains';
import { LOCAL_CHAIN } from './localChain';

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
  /**
   * The 7-day yearly rate and the dollars in the vault on 2026-12-24, the date the Earn docs give. Lists show them until
   * the vault itself is read; a deposit goes by what was read.
   */
  onRecord: { rate: number; total: number };
};

/** Dev only: a local fork of Robinhood Chain has its vaults at the same addresses. */
const HOME: ChainId = LOCAL_CHAIN?.swap?.kind === 'uniswap' ? 'local' : 'robinhood';

/**
 * Only vaults Moor checked by hand. Steakhouse USDG, checked on chain 2026-12-24: a Morpho Vault V2 with no
 * performance or management fee and no gate on who may hold, deposit or withdraw. USDG comes back at once only while
 * the vault has it on hand; a withdrawal it cannot pay in full is refused whole.
 */
export const EARN_VAULTS: readonly EarnVault[] = [
  {
    chain: HOME,
    symbol: 'steakUSDG',
    name: 'Steakhouse USDG',
    address: '0xBeEff033F34C046626B8D0A041844C5d1A5409dd',
    decimals: 18,
    asset: 'USDG',
    assetAddress: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    assetDecimals: 6,
    curator: 'Steakhouse Financial',
    curatorLogo: 'steakhouse',
    onRecord: { rate: 0.0313, total: 599_140_000 },
  },
];

/** A coin Earn means to add, and the vault it would go to. Nothing can be lent there yet, so nothing is read. */
export type EarnNext = Pick<EarnVault, 'chain' | 'name' | 'asset' | 'onRecord'>;

/**
 * Networks whose pools do not take deposits yet; each gets a vault of its own once they do (ADR-0054). Both are Morpho
 * Vaults V2 with no fee and no gate, checked on chain 2026-12-24.
 */
export const EARN_NEXT: readonly EarnNext[] = [
  {
    chain: 'base',
    name: 'Steakhouse Prime USDC',
    asset: 'USDC',
    onRecord: { rate: 0.0466, total: 298_000_000 },
  },
  {
    chain: 'ethereum',
    name: 'Steakhouse Prime USDT',
    asset: 'USDT',
    onRecord: { rate: 0.0225, total: 53_730_000 },
  },
];

/** The vault whose shares go by this symbol, or null for any other token. */
export const earnVaultOf = (symbol: string): EarnVault | null =>
  EARN_VAULTS.find((v) => v.symbol === symbol) ?? null;
