import type { LocalPool } from '../private/localPool';
import { scanDelay } from './countdown';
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

/** A wait shorter than this needs no notice of its own. */
const SHORT_WAIT_SECONDS = 5;

/** Seconds the scan stays behind the chain's head, so that new money shows after them (poolChains.ts). */
const waitOn = (chain: ChainId) => {
  const on = poolChain(chain);
  return on ? scanDelay(on) : 0;
};
export const waitIsLong = (chain: ChainId) => waitOn(chain) > SHORT_WAIT_SECONDS;
/** How long new money takes to show, to end a sentence with. */
export const waitText = (chain: ChainId) =>
  waitIsLong(chain) ? 'about 15 seconds' : 'a few seconds';

/** The result line of a deposit. */
export const depositedText = (amount: string, chain: ChainId) =>
  waitOn(chain) > 0
    ? `${amount} deposited. Shows in ${waitText(chain)}.`
    : `${amount} is now in your private balance.`;

/** The same while the balance it went to is still being opened. */
export const earlyDepositText = (amount: string) =>
  `${amount} deposited. Shows once your balance has loaded.`;

/** The first looks come quickly, for a chain read a second behind its head; later ones every three seconds. */
const FIRST_RESCAN_MS = 500;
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
    const wait = Math.min(FIRST_RESCAN_MS * 2 ** round, RESCAN_MS);
    await new Promise((resolve) => setTimeout(resolve, wait));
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
