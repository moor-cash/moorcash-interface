import type { ChainId } from './market';
import { poolChain, poolChainIds } from './poolChains';
import { SOLANA_CHAIN, SOLANA_MAINNET } from './solanaChain';

/** Whether swaps can leave a network for another one, and arrive on it, in this build (ADR-0072). */
export const crosses = (id: ChainId): boolean =>
  id === 'solana' ? !!SOLANA_CHAIN?.crossings : !!poolChain(id)?.crossings && !!poolChain(id)?.swap;

/** The network a swap between two of them names by its number. Every Solana goes by the one of the real network. */
export const chainNumbered = (number: number): ChainId | null =>
  number === SOLANA_MAINNET
    ? 'solana'
    : (poolChainIds.find((id) => poolChain(id)?.chainId === number) ?? null);
