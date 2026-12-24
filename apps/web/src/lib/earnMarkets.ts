import { keccak256, parseAbi, type Address, type PublicClient } from 'viem';

import { readMany, type Read } from './chainClient';
import type { EarnVault } from './earnVaults';
import { fromUnits } from './units';

/** What borrowers put up for part of a vault's money. */
export type Collateral = {
  address: Address;
  /** As its contract names it. */
  symbol: string;
  /** Lent against it, in the vault's asset. */
  lent: number;
};

/** Where a vault's money is, in its asset. */
export type VaultLending = {
  /** Read at, in milliseconds. */
  at: number;
  /** In the vault, lent to nobody. */
  idle: number;
  /** What the vault can pay out at once: the idle part, and what its withdrawal market has not lent. */
  liquidity: number;
  /** Largest first. */
  collateral: Collateral[];
};

const VAULT = parseAbi([
  'function adaptersLength() view returns (uint256)',
  'function adapters(uint256 index) view returns (address)',
  'function liquidityAdapter() view returns (address)',
  'function liquidityData() view returns (bytes)',
]);
const ADAPTER = parseAbi([
  'function morpho() view returns (address)',
  'function marketIdsLength() view returns (uint256)',
  'function marketIds(uint256 index) view returns (bytes32)',
  'function expectedSupplyAssets(bytes32 id) view returns (uint256)',
]);
const MORPHO = parseAbi([
  'function idToMarketParams(bytes32 id) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)',
  'function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)',
]);
const ERC20 = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function symbol() view returns (string)',
]);

const count = (n: unknown) => Array.from({ length: Number(n) }, (_, i) => BigInt(i));
const smaller = (a: bigint, b: bigint) => (a < b ? a : b);

type Market = { id: string; adapter: string; supplied: bigint; free: bigint; collateral: Address };

/** Adds up markets that take the same collateral, largest first. */
export function byCollateral(markets: readonly Pick<Market, 'collateral' | 'supplied'>[]) {
  const sums = new Map<Address, bigint>();
  for (const { collateral, supplied } of markets)
    if (supplied > 0n) sums.set(collateral, (sums.get(collateral) ?? 0n) + supplied);
  return [...sums].sort(([, a], [, b]) => (a < b ? 1 : a > b ? -1 : 0));
}

/**
 * Reads where a Morpho Vault V2 lends, from the vault, its adapters and Morpho itself. Every call is one round trip for
 * all adapters or markets, so the whole read costs six requests however many markets there are.
 */
export async function readLending(client: PublicClient, vault: EarnVault): Promise<VaultLending> {
  const read = (calls: Read[]) => readMany(client, { chain: vault.chain, multicall: true }, calls);
  const ofVault = { address: vault.address, abi: VAULT };
  const [idle, adapterCount, exit, exitData] = (await read([
    { address: vault.assetAddress, abi: ERC20, functionName: 'balanceOf', args: [vault.address] },
    { ...ofVault, functionName: 'adaptersLength' },
    { ...ofVault, functionName: 'liquidityAdapter' },
    { ...ofVault, functionName: 'liquidityData' },
  ])) as [bigint, bigint, Address, `0x${string}`];

  const adapters = (await read(
    count(adapterCount).map((i) => ({ ...ofVault, functionName: 'adapters', args: [i] })),
  )) as Address[];
  const heads = (await read(
    adapters.flatMap((address) => [
      { address, abi: ADAPTER, functionName: 'morpho' },
      { address, abi: ADAPTER, functionName: 'marketIdsLength' },
    ]),
  )) as (Address | bigint)[];
  const slots = adapters.flatMap((adapter, a) =>
    count(heads[a * 2 + 1]).map((i) => ({ adapter, morpho: heads[a * 2] as Address, i })),
  );
  const ids = (await read(
    slots.map(({ adapter, i }) => ({
      address: adapter,
      abi: ADAPTER,
      functionName: 'marketIds',
      args: [i],
    })),
  )) as `0x${string}`[];
  const figures = await read(
    slots.flatMap(({ adapter, morpho }, k) => [
      { address: adapter, abi: ADAPTER, functionName: 'expectedSupplyAssets', args: [ids[k]] },
      { address: morpho, abi: MORPHO, functionName: 'idToMarketParams', args: [ids[k]] },
      { address: morpho, abi: MORPHO, functionName: 'market', args: [ids[k]] },
    ]),
  );
  const markets = slots.map(({ adapter }, k): Market => {
    const supplied = figures[k * 3] as bigint;
    const params = figures[k * 3 + 1] as readonly [Address, Address];
    const state = figures[k * 3 + 2] as readonly [bigint, bigint, bigint];
    return {
      id: ids[k]!,
      adapter,
      supplied,
      free: smaller(supplied, state[0] > state[2] ? state[0] - state[2] : 0n),
      collateral: params[1],
    };
  });

  const exitId = exitData === '0x' ? '' : keccak256(exitData);
  const exitMarket = markets.find(
    (m) => m.id === exitId && m.adapter.toLowerCase() === exit.toLowerCase(),
  );
  const sums = byCollateral(markets);
  const symbols = (await read(
    sums.map(([address]) => ({ address, abi: ERC20, functionName: 'symbol' })),
  )) as string[];
  const amount = (raw: bigint) => fromUnits(raw, vault.assetDecimals);
  return {
    at: Date.now(),
    idle: amount(idle),
    liquidity: amount(idle + (exitMarket?.free ?? 0n)),
    collateral: sums.map(([address, raw], k) => ({
      address,
      symbol: symbols[k]!.slice(0, 16),
      lent: amount(raw),
    })),
  };
}
