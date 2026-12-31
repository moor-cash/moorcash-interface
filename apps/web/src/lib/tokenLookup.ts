import { decodeAbiParameters, hexToString, type Address, type Hex } from 'viem';

import { rpc, RpcError, rpcFor } from './onchain';
import type { ChainId } from './market';

export type FoundToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  /** On Solana: which of the token programs it belongs to. */
  program?: Address;
  /**
   * On Solana, why it cannot be added: its pools are too small to buy and sell it at a fair price, it keeps some of every
   * transfer, or wallets show another amount of it than the one that moves.
   */
  refused?: 'thin' | 'keeps-part' | 'scaled';
  /** On Solana: what its issuer can do to every holder. */
  canFreeze?: boolean;
  canTakeBack?: boolean;
};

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
 * No token list or third-party API is asked: what someone pastes is nobody else's business. Null when there is no
 * token at the address; rejects when the network did not answer, which says nothing about the address.
 */
export function lookupToken(
  chain: ChainId,
  address: string,
  rpcOverride?: string,
): Promise<FoundToken | null> {
  const onSolana = chain === 'solana';
  // An address is one of a single kind of network, so on any other there is nothing at it.
  if (isAddress(address) === onSolana) return Promise.resolve(null);
  const key = onSolana ? `${chain}:${address.trim()}` : `${chain}:${address.toLowerCase()}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = (async () => {
      if (onSolana) return (await import('./solanaCoins')).lookUpCoin(address.trim(), rpcOverride);
      const url = await rpcFor(chain, rpcOverride);
      const call = (data: string) => rpc(url, 'eth_call', [{ to: address, data }, 'latest']);
      const answers = await Promise.all([call(NAME), call(SYMBOL), call(DECIMALS)]).catch((e) => {
        if (e instanceof RpcError) return null;
        throw e;
      });
      if (!answers) return null;
      try {
        const [name, symbol, decimals] = answers;
        if (name === '0x' || symbol === '0x') return null;
        const places = Number(BigInt(decimals));
        if (places > MAX_DECIMALS) return null;
        return { address, name: text(name), symbol: text(symbol), decimals: places };
      } catch {
        return null;
      }
    })();
    // Its pools can fill up, so a thin one is looked at again.
    const forget = () => cache.delete(key);
    hit.then((r) => (!r || r.refused) && forget(), forget);
    cache.set(key, hit);
  }
  return hit;
}
