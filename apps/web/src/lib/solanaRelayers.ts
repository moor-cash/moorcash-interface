import { toBase58, type SolanaAddress } from '@moor/shielded/solana';
import { zeroAddress, type Hex } from 'viem';
import {
  SolanaRelayError,
  solanaRelay,
  type SolanaCoin,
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
  sponsor: SolanaTerms['sponsor'];
};

type Listed = SolanaRelayer & { terms: SolanaTerms };

let listed: Listed[] = [];
const COIN_FRESH_MS = 60_000;
/** What the first of them said last of the coins somebody looked at. */
const coins = new Map<SolanaAddress, { at: number; coin: SolanaCoin }>();
const asking = new Map<SolanaAddress, Promise<SolanaCoin>>();

/** What it asks in the listed tokens and, as far as it was asked, in others. */
const allFees = ({ fees }: SolanaTerms): SolanaTerms['fees'] =>
  new Map([
    ...[...coins].flatMap(([mint, { coin }]) => (coin.fees ? [[mint, coin.fees] as const] : [])),
    ...fees,
  ]);

/** The relayers of the pool on Solana, with what each asks per token, as last read. */
export const solanaRelayers = (): readonly SolanaRelayer[] => listed;
const NO_MIDDLES: SolanaTerms['middles'] = new Map();
/** What the first of them keeps for swaps through a third token. Whoever pays for the swap can use them. */
export const solanaMiddles = (): SolanaTerms['middles'] => listed[0]?.middles ?? NO_MIDDLES;

/** Reads what they ask again. One that does not answer is not offered. */
export async function loadSolanaRelayers(): Promise<void> {
  if (!SOLANA_CHAIN?.relayerUrl) return;
  const { relayerUrl, pool, chainId } = SOLANA_CHAIN;
  const relay = solanaRelay(relayerUrl, pool, chainId);
  const terms = await relay.terms();
  const { relayer, fees, middles, sponsor } = terms;
  listed = [{ address: relayer, relay, fees: allFees(terms), middles, sponsor, terms }];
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
 * Where a coin trades that Moor does not list, and what a payment in it costs. The relayer looks that up, so nobody else
 * learns who asks. When it is out of reach, what it said before still counts.
 */
export async function coinOffer(mint: SolanaAddress): Promise<SolanaCoin> {
  const known = coins.get(mint);
  if (known && Date.now() - known.at < COIN_FRESH_MS) return known.coin;
  let answer = asking.get(mint);
  if (!answer) {
    answer = askAbout(mint).finally(() => asking.delete(mint));
    asking.set(mint, answer);
  }
  return answer.catch((e: unknown) => {
    if (known) return known.coin;
    throw e;
  });
}

async function askAbout(mint: SolanaAddress): Promise<SolanaCoin> {
  if (listed.length === 0) await loadSolanaRelayers();
  const [relayer] = listed;
  if (!relayer) throw new SolanaRelayError('unavailable', 'no relayer');
  const coin = await relayer.relay.coin(mint);
  coins.set(mint, { at: Date.now(), coin });
  listed = listed.map((r) => ({ ...r, fees: allFees(r.terms) }));
  return coin;
}

/** Whether a relayer has said what it asks in a coin, or that it takes none of it. */
export const isCoinKnown = (mint: SolanaAddress) => coins.has(mint);

/** For tests: as if the page had just been opened. */
export const forgetCoins = () => coins.clear();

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
