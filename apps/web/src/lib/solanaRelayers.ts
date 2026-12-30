import { toBase58, type SolanaAddress } from '@moor/shielded/solana';
import { zeroAddress, type Hex } from 'viem';
import {
  SolanaRelayError,
  solanaRelay,
  type SolanaEnvelope,
  type SolanaRelay,
  type SolanaTerms,
} from '../private/solanaRelay';
import { setSolanaRelayers } from './market';
import { SOLANA_CHAIN } from './solanaChain';

export type SolanaRelayer = {
  address: SolanaAddress;
  relay: SolanaRelay;
  fees: SolanaTerms['fees'];
  middles: SolanaTerms['middles'];
};

let listed: SolanaRelayer[] = [];
/** The relayers of the pool on Solana, with what each asks per token, as last read. */
export const solanaRelayers = (): readonly SolanaRelayer[] => listed;
const NO_MIDDLES: SolanaTerms['middles'] = new Map();
/** What the first of them keeps for swaps through a third token. Whoever pays for the swap can use them. */
export const solanaMiddles = (): SolanaTerms['middles'] => listed[0]?.middles ?? NO_MIDDLES;

/** Reads what they ask again. One that does not answer is not offered. */
export async function loadSolanaRelayers(): Promise<void> {
  if (!SOLANA_CHAIN) return;
  const { relayerUrl, pool, chainId } = SOLANA_CHAIN;
  const relay = solanaRelay(relayerUrl, pool, chainId);
  const { relayer, fees, middles } = await relay.terms();
  listed = [{ address: relayer, relay, fees, middles }];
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

/**
 * Has a relayer write a deposit down, so the wallet signs one small transaction. Null when none does it now and the
 * wallet has to. Reads the relayers first when nothing has: a deposit can be the first thing on the page to need one.
 */
export async function writtenByRelayer(
  payload: Hex,
  tokenProgram: SolanaAddress,
): Promise<SolanaEnvelope | null> {
  if (listed.length === 0) await loadSolanaRelayers().catch(() => undefined);
  const [relayer] = listed;
  if (!relayer) return null;
  try {
    return await relayer.relay.prepareDeposit(payload, tokenProgram);
  } catch (e) {
    // Then it is the pool that refuses, and it would refuse the wallet as well.
    if (e instanceof SolanaRelayError && e.code === 'simulation_failed' && e.reason) throw e;
    return null;
  }
}
