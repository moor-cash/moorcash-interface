import { toBase58, type SolanaAddress } from '@moor/shielded/solana';
import { zeroAddress } from 'viem';
import { solanaRelay, type SolanaRelay, type SolanaTerms } from '../private/solanaRelay';
import { setSolanaRelayers } from './market';
import { SOLANA_CHAIN } from './solanaChain';

export type SolanaRelayer = {
  address: SolanaAddress;
  relay: SolanaRelay;
  fees: SolanaTerms['fees'];
};

let listed: SolanaRelayer[] = [];
/** The relayers of the pool on Solana, with what each asks per token, as last read. */
export const solanaRelayers = (): readonly SolanaRelayer[] => listed;

/** Reads what they ask again. One that does not answer is not offered. */
export async function loadSolanaRelayers(): Promise<void> {
  if (!SOLANA_CHAIN) return;
  const { relayerUrl, pool, chainId } = SOLANA_CHAIN;
  const relay = solanaRelay(relayerUrl, pool, chainId);
  const { relayer, fees } = await relay.terms();
  listed = [{ address: relayer, relay, fees }];
  const shown = toBase58(relayer);
  const inSol = fees.get(zeroAddress);
  setSolanaRelayers(
    inSol
      ? [
          {
            address: relayer,
            short: `${shown.slice(0, 6)}…${shown.slice(-4)}`,
            url: relayerUrl,
            host: new URL(relayerUrl).host,
            staked: 0n,
            fees: { solana: { SOL: Number(inSol.transaction) / 1e9 } },
          },
        ]
      : [],
  );
}
