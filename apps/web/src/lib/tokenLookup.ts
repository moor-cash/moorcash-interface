import { decodeAbiParameters, hexToString, type Hex } from 'viem';

import { rpc, rpcFor } from './onchain';
import type { ChainId } from './market';

export type FoundToken = { address: string; name: string; symbol: string; decimals: number };

export const isAddress = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s.trim());

const NAME = '0x06fdde03';
const SYMBOL = '0x95d89b41';
const DECIMALS = '0x313ce567';
/** More than any real token uses; the app cannot size amounts past it. */
const MAX_DECIMALS = 36;

/** Most tokens return an ABI string; a few old ones return bytes32. */
function text(hex: string): string {
  if (hex.length === 66) return hexToString(hex as Hex, { size: 32 }).replace(/\0+$/, '');
  const [s] = decodeAbiParameters([{ type: 'string' }], hex as Hex);
  return s;
}

const cache = new Map<string, Promise<FoundToken | null>>();

/**
 * Reads a token's name, symbol and decimals straight from the chain, through the same RPC the app uses for balances.
 * No token list or third-party API is asked: what someone pastes is nobody else's business.
 */
export function lookupToken(
  chain: ChainId,
  address: string,
  rpcOverride?: string,
): Promise<FoundToken | null> {
  const key = `${chain}:${address.toLowerCase()}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = (async () => {
      const url = await rpcFor(chain, rpcOverride);
      const call = (data: string) => rpc(url, 'eth_call', [{ to: address, data }, 'latest']);
      try {
        const [name, symbol, decimals] = await Promise.all([
          call(NAME),
          call(SYMBOL),
          call(DECIMALS),
        ]);
        if (name === '0x' || symbol === '0x') return null;
        const places = Number(BigInt(decimals));
        if (places > MAX_DECIMALS) return null;
        return { address, name: text(name), symbol: text(symbol), decimals: places };
      } catch {
        return null;
      }
    })();
    hit.then((r) => r ?? cache.delete(key)).catch(() => cache.delete(key));
    cache.set(key, hit);
  }
  return hit;
}
