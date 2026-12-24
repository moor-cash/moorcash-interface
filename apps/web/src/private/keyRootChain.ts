import { CHAINS, type ChainId } from '../lib/chains';
import { NETWORKS } from '../lib/onchain';
import type { PoolChain } from '../lib/poolChains';

export interface KeyRootChain {
  id: ChainId;
  chainId: number;
  name: string;
  native: PoolChain['native'];
}

/**
 * The chain whose key-root message opens every chain (ADR-0055 K1): Robinhood Chain, where the first Pool went live,
 * so the keys and notes already there stay as they are. The dev-only local chain signs its own, since its test wallet
 * cannot switch networks.
 */
export function keyRootChainOf(
  chain: Pick<PoolChain, 'id' | 'chainId' | 'name' | 'native'>,
): KeyRootChain {
  if (chain.id === 'local') return chain;
  const home = CHAINS.find((c) => c.id === 'robinhood')!;
  return {
    id: 'robinhood',
    chainId: NETWORKS.robinhood.chainId,
    name: home.name,
    native: home.native,
  };
}
