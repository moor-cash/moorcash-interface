import { LOCAL_CHAIN } from '../lib/localChain';
import { NETWORKS } from '../lib/onchain';
import type { ChainId } from '../lib/chains';
import { poolChain, type PoolChain } from '../lib/poolChains';

/**
 * The chain id a chain's key root is kept under in this browser. One signature opens every chain (ADR-0055 K1), so they all
 * share Robinhood Chain's. The dev-only local chain keeps its own, so opening it never opens the live ones.
 */
export const keyRootChainId = (chain: Pick<PoolChain, 'id' | 'chainId'>): number =>
  chain.id === 'local' ? chain.chainId : NETWORKS.robinhood.chainId;

/** Solana shares it too; on a computer with a local chain, that chain's, so one signature opens both there. */
export const solanaRootChainId = (): number =>
  LOCAL_CHAIN ? LOCAL_CHAIN.chainId : NETWORKS.robinhood.chainId;

/** The same for a chain with a private balance, by its name. */
export const keyRootOf = (id: ChainId): number =>
  id === 'solana' ? solanaRootChainId() : keyRootChainId(poolChain(id)!);
