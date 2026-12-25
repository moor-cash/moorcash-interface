import type { LocalPool } from '../private/localPool';
import { untilAnswered } from './keepAsking';
import type { ChainId } from './market';
import { poolChain } from './poolChains';

/** A transaction of this account that landed after the last block the private balance has read. */
export type Arriving = {
  chain: ChainId;
  hash: string;
  block: number;
  /** What it adds, such as "0.05 ETH"; null when it only moves or spends money already here. */
  amount: string | null;
  /** Someone else's payment, seen before the scan reached it. */
  received?: boolean;
};

/** Whether the scan stays behind the chain's head, so that new money shows after a wait (poolChains.ts). */
export const scanLags = (chain: ChainId) => (poolChain(chain)?.confirmations ?? 0n) > 0n;

/** The result line of a deposit. */
export const depositedText = (amount: string, chain: ChainId) =>
  scanLags(chain)
    ? `${amount} deposited. Shows in about a minute.`
    : `${amount} is now in your private balance.`;

const RESCAN_MS = 3_000;
/** Scans in a row that failed over what they read; a network that does not answer is waited out. */
const RESCAN_TRIES = 40;
/** Ten minutes in all: a chain that makes no blocks while nobody uses it would keep the scan waiting for good. */
const RESCAN_ROUNDS = 200;

/** Scans until `block` is in, which on a chain read behind its head is a while after the transaction landed. */
export async function scannedPast(
  pool: Pick<LocalPool, 'hasScanned' | 'isClosed'>,
  sync: () => Promise<number>,
  block?: number,
) {
  let failures = 0;
  for (let round = 0; block !== undefined && !pool.hasScanned(block); round++) {
    if (round === RESCAN_ROUNDS)
      throw new Error('The chain did not move far enough to read this block.');
    await new Promise((resolve) => setTimeout(resolve, RESCAN_MS));
    if (pool.isClosed()) throw new Error('This private balance was closed.');
    try {
      await untilAnswered(sync, { wanted: () => !pool.isClosed() });
      failures = 0;
    } catch (e) {
      failures += 1;
      if (failures === RESCAN_TRIES) throw e;
    }
  }
}
