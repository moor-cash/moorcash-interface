import { createPublicClient, defineChain, http, type Address, type PublicClient } from 'viem';

import { chainOf, type ChainId } from './market';
import { MULTICALL3, NETWORKS } from './onchain';

/** Where a contract lives and whether its chain has Multicall3 (every public chain Moor serves; local Anvil has none). */
export type ChainTarget = { chain: ChainId; multicall: boolean };

/** A viem client for one of Moor's chains over the given RPC. */
export function chainClient(target: ChainTarget, rpcUrl: string): PublicClient {
  const net = NETWORKS[target.chain];
  const chain = defineChain({
    id: net.chainId,
    name: chainOf(target.chain).name,
    nativeCurrency: { name: 'Ether', symbol: chainOf(target.chain).native, decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
    ...(target.multicall ? { contracts: { multicall3: { address: MULTICALL3 } } } : {}),
  });
  return createPublicClient({ chain, transport: http(rpcUrl) });
}

export type Read = {
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
};

/** Many reads in one Multicall3 round trip where the chain has it; one call each on the local chain. */
export async function readMany(
  client: PublicClient,
  target: ChainTarget,
  calls: Read[],
): Promise<unknown[]> {
  if (calls.length === 0) return [];
  if (target.multicall) {
    return client.multicall({
      // viem types each call from its own ABI; these are checked where the results are read.
      contracts: calls as never,
      allowFailure: false,
    });
  }
  return Promise.all(calls.map((c) => client.readContract(c as never)));
}
