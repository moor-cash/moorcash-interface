import type { SolanaAddress } from '@moor/shielded/solana';

/**
 * The envelopes a Solana wallet has written and not emptied yet (solanaOwnSend.ts). Each holds some of its SOL, which
 * only comes back to whoever knows the envelope's number, so a page closed halfway would leave it there for good. All
 * that is kept here is on chain for everyone to see.
 */
const KEY = 'moor.solanaEnvelopes';
/** What a wallet signs can land for about a minute, so another tab is done with its envelope well before this. */
const IN_USE_MS = 3 * 60_000;

type Kept = { writer: SolanaAddress; nonce: string; inUseUntil: number };

const isKept = (entry: unknown): entry is Kept => {
  const { writer, nonce, inUseUntil } = (entry ?? {}) as Partial<Record<keyof Kept, unknown>>;
  return (
    typeof writer === 'string' &&
    typeof nonce === 'string' &&
    /^\d{1,20}$/.test(nonce) &&
    typeof inUseUntil === 'number'
  );
};

function read(): Kept[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter(isKept) : [];
  } catch {
    return [];
  }
}

function change(writer: SolanaAddress, nonce: bigint, add: Kept[]) {
  const others = read().filter((e) => e.writer !== writer || e.nonce !== String(nonce));
  const list = [...others, ...add];
  try {
    if (list.length > 0) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: this page still empties its own envelope when a payment fails.
  }
}

/** To be called before the first piece is written. */
export const keepEnvelope = (writer: SolanaAddress, nonce: bigint) =>
  change(writer, nonce, [{ writer, nonce: String(nonce), inUseUntil: Date.now() + IN_USE_MS }]);

/** Nothing will be paid with it any more, and its SOL is still in there. */
export const leaveEnvelope = (writer: SolanaAddress, nonce: bigint) =>
  change(writer, nonce, [{ writer, nonce: String(nonce), inUseUntil: 0 }]);

export const forgetEnvelope = (writer: SolanaAddress, nonce: bigint) => change(writer, nonce, []);

/** The numbers of this wallet's envelopes that nothing uses any more, the oldest first. */
export const leftEnvelopes = (writer: SolanaAddress): bigint[] =>
  read()
    .filter((e) => e.writer === writer && e.inUseUntil <= Date.now())
    .map((e) => BigInt(e.nonce));
