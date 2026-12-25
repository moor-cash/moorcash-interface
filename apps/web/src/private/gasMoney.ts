import { formatEther, type Address, type PublicClient } from 'viem';

import { shortHex } from '../lib/address';
import { DEPOSIT_GAS_RESERVE, fmt } from '../lib/market';
import type { PoolChain } from '../lib/poolChains';

/** The wallet that would send a transaction has too little of the chain's coin; the message is for the user. */
export class GasMoneyError extends Error {}

/**
 * The gas limits an action from the wallet asks for at the least, to tell before the proof is made. Robinhood Chain,
 * 2026-12-25: 1.56 million for a withdrawal and 2.26 million for a swap.
 */
export const LEAST_GAS = { payment: 1_500_000n, swap: 2_000_000n } as const;

/**
 * Refuses when `from` cannot cover `gas` at the current price. A wallet turns such a transaction down too, but only
 * after the proof, and rarely says how much is missing. A node that does not answer leaves it to the wallet.
 */
export async function needGasMoney(
  client: Pick<PublicClient, 'getBalance' | 'getGasPrice'>,
  chain: Pick<PoolChain, 'id' | 'name' | 'native'>,
  from: Address,
  gas: bigint,
): Promise<void> {
  const read = await Promise.all([
    client.getBalance({ address: from }),
    client.getGasPrice(),
  ]).catch(() => null);
  if (!read) return;
  const [balance, price] = read;
  const need = gas * price;
  if (balance >= need) return;
  // Wallets offer more than the current price, and one transaction is rarely the last.
  const enough = Math.max(DEPOSIT_GAS_RESERVE[chain.id], Number(formatEther(need * 3n)));
  throw new GasMoneyError(
    `Your wallet ${shortHex(from)} has ${fmt(Number(formatEther(balance)), 6)} ${chain.native}, too little for network gas. Add about ${fmt(enough, 4)} ${chain.native} on ${chain.name}, then try again.`,
  );
}
