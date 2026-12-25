import { NETWORKS } from '../lib/onchain';
import type { PoolChain } from '../lib/poolChains';

/**
 * The chain id a chain's key root is kept under in this browser. One signature opens every chain (ADR-0055 K1), so they all
 * share Robinhood Chain's. The dev-only local chain keeps its own, so opening it never opens the live ones.
 */
export const keyRootChainId = (chain: Pick<PoolChain, 'id' | 'chainId'>): number =>
  chain.id === 'local' ? chain.chainId : NETWORKS.robinhood.chainId;
