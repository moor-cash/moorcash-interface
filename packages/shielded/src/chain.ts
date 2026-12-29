import { CHAIN_FAMILY_EVM } from '@moor/circuits';

/**
 * Chains a MOOR address can name, and the bech32m prefix of each: `moor` on the six with a Moor pool (ADR-0031), `moort` on
 * test networks, the local Anvil chain included. The chain id inside the address keeps two chains with the same prefix
 * apart. Any other chain is refused rather than given a default prefix, so a mainnet address can never be printed with
 * the test prefix or the reverse.
 */
const ADDRESS_PREFIXES = new Map<bigint, string>([
  [1n, 'moor'],
  [10n, 'moor'],
  [56n, 'moor'],
  [4663n, 'moor'],
  [8453n, 'moor'],
  [42161n, 'moor'],
  [84532n, 'moort'],
  [31337n, 'moort'],
]);

export const MAINNET_PREFIX = 'moor';
export const TESTNET_PREFIX = 'moort';

export interface ChainRef {
  chainFamily: number;
  chainId: bigint;
}

export function evmChain(chainId: bigint | number): ChainRef {
  return { chainFamily: CHAIN_FAMILY_EVM, chainId: BigInt(chainId) };
}

export function addressPrefix(chain: ChainRef): string {
  const prefix =
    chain.chainFamily === CHAIN_FAMILY_EVM ? ADDRESS_PREFIXES.get(chain.chainId) : undefined;
  if (prefix === undefined) {
    throw new RangeError(`no MOOR address prefix for chain ${chain.chainFamily}/${chain.chainId}`);
  }
  return prefix;
}
