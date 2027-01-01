import {
  LEGACY_TRANSACTION_BYTES,
  QUEUE_LENGTH,
  TransactionExpiredError,
  SolanaRpcError,
  TREE_HEAD_BYTES,
  advance,
  closeEnvelope,
  firstSignature,
  legacyMessage,
  readTree,
  sendAndConfirm,
  signatureText,
  signedTransaction,
  tableMessage,
  transactionBytes,
  writeEnvelope,
  type Instruction,
  type LookupTable,
  type PoolAccounts,
  type SolanaAddress,
  type SolanaRpc,
} from '@moor/shielded/solana';
import { bytesToHex } from 'viem';
import type { SolanaWallet } from '../lib/solanaWallet';
import { forgetEnvelope, keepEnvelope, leaveEnvelope, leftEnvelopes } from './envelopes';
import { NotPossibleError, solanaRefusal } from './refusals';

export type Envelope = { address: SolanaAddress; writer: SolanaAddress; payload: Uint8Array };

type OwnSend = {
  rpc: SolanaRpc;
  pool: PoolAccounts;
  payer: SolanaAddress;
  sign: SolanaWallet['sign'];
  /** The transaction that made the payment, by the pool's own word; null when none has. */
  landed: () => Promise<string | null>;
  payload: Uint8Array;
  /** What the payment needs first, in the same transaction. */
  before: readonly Instruction[];
  /** Lamports `before` takes from the wallet. */
  beforeCost: bigint;
  /** Lamports the payment itself puts into the pool. */
  deposits?: bigint;
  /** Addresses the payment may point at instead of naming them, when it is too long otherwise. */
  table?: LookupTable | null;
  pay: (envelope: Envelope) => Instruction;
};

const PRIORITY_LAMPORTS = 5_000n;
export const SIGNATURE_LAMPORTS = 5_000n;
const WRITE_UNITS = 60_000;
const MAX_UNITS = 1_400_000;
const LOADED_BYTES = 8 << 20;
/** Bytes the program keeps before an envelope's payload. */
const ENVELOPE_HEAD_BYTES = 76;
/** A spent note leaves an empty account behind, and each payment spends three. */
const SPENT_ACCOUNTS = 3n;
/** Transactions that hash a payment's notes into the tree, and how many hashes fit in one. */
const ADVANCES = 6;
const HASHES_PER_ADVANCE = 6;
/** How many times a yes that came too late is asked for again: a transaction is good for about half a minute. */
const ASKS = 3;
/** Envelopes of earlier attempts emptied along with one payment: each is one more signature for the wallet. */
const MOST_LEFT = 3;

const isLate = (e: unknown) =>
  e instanceof TransactionExpiredError ||
  (e instanceof SolanaRpcError &&
    (e.data as { err?: unknown } | null)?.err === 'BlockhashNotFound');

/** The envelopes of earlier attempts that still hold some of the wallet's SOL. */
async function envelopesLeft(rpc: SolanaRpc, pool: PoolAccounts, payer: SolanaAddress) {
  const found = await Promise.all(
    leftEnvelopes(payer)
      .slice(0, MOST_LEFT)
      .map(async (nonce) => {
        const account = await rpc.account(pool.envelope(payer, nonce), { offset: 0, length: 0 });
        if (!account) forgetEnvelope(payer, nonce);
        return { nonce, holds: account?.lamports ?? 0n };
      }),
  );
  return found.filter((e) => e.holds > 0n);
}

export const sol = (lamports: bigint) => (Number(lamports) / 1e9).toFixed(4).replace(/0+$/, '');

/**
 * Sends a proved transaction from the person's own Solana wallet, for when no relayer does. A proof with its notes is
 * larger than what every wallet signs, so it is first written into an envelope in pieces and the payment points at it.
 * The wallet is asked once, for all of it: the pieces, the payment, the hashing that makes its notes spendable, and one
 * that empties the envelope again, which is only sent if the payment fails. An envelope that an earlier attempt left
 * behind is emptied along with them.
 */
export async function sendFromWallet(
  {
    rpc,
    pool,
    payer,
    sign,
    landed,
    payload,
    before,
    beforeCost,
    deposits = 0n,
    table,
    pay,
  }: OwnSend,
  progress: (text: string) => void,
): Promise<{ signature: string; settled: Promise<void> }> {
  const nonce = crypto.getRandomValues(new BigUint64Array(1))[0]!;
  const envelope = { address: pool.envelope(payer, nonce), writer: payer, payload };

  let blockhash = new Uint8Array(32);
  const params = (instructions: readonly Instruction[], units: number) => ({
    payer,
    instructions,
    blockhash,
    limits: { units, priorityFee: PRIORITY_LAMPORTS, loadedBytes: LOADED_BYTES },
  });
  const message = (instructions: readonly Instruction[], units: number) =>
    legacyMessage(params(instructions, units));
  const fits = (written: Uint8Array) => transactionBytes(written) <= LEGACY_TRANSACTION_BYTES;
  const paymentMessage = () => {
    const all = params([...before, pay(envelope)], MAX_UNITS);
    const ordinary = legacyMessage(all);
    if (fits(ordinary)) return ordinary;
    const short = table && tableMessage({ ...all, table });
    if (short && fits(short)) return short;
    throw new NotPossibleError(
      'This swap is too long for one wallet transaction. Send it through a relayer instead.',
    );
  };
  // Found out before anything is asked.
  paymentMessage();
  const piece = (offset: number, bytes: Uint8Array) =>
    writeEnvelope(pool, { writer: payer, nonce, totalLength: payload.length, offset, bytes });
  // Two bytes, because the length of the data takes two once there is any.
  const room =
    LEGACY_TRANSACTION_BYTES -
    transactionBytes(message([piece(0, new Uint8Array())], WRITE_UNITS)) -
    2;
  const pieces = Array.from({ length: Math.ceil(payload.length / room) }, (_, i) =>
    piece(i * room, payload.slice(i * room, (i + 1) * room)),
  );

  const [found, balance, envelopeRent, spentRent, head] = await Promise.all([
    envelopesLeft(rpc, pool, payer),
    rpc.balance(payer),
    rpc.rent(ENVELOPE_HEAD_BYTES + payload.length),
    rpc.rent(0),
    rpc.account(pool.ref.tree, { offset: 0, length: TREE_HEAD_BYTES }),
  ]);
  let left = found;
  const tree = readTree(head!.data);
  // No more than the queue holds, whatever a node says of it: each is one more signature for the wallet.
  const waiting = Math.min(Number(tree.queued - tree.rootLeaves), QUEUE_LENGTH);
  const advances = ADVANCES + Math.ceil(waiting / HASHES_PER_ADVANCE);
  const needed =
    envelopeRent +
    // One more, which the network has every wallet keep.
    (SPENT_ACCOUNTS + 1n) * spentRent +
    beforeCost +
    BigInt(left.length + pieces.length + 1 + advances) * (SIGNATURE_LAMPORTS + PRIORITY_LAMPORTS);
  const comesBack = left.reduce((sum, e) => sum + e.holds, 0n);
  if (balance + comesBack < needed + deposits)
    throw new NotPossibleError(
      `Your Solana wallet needs about ${sol(needed)} SOL ${deposits ? 'besides what you deposit' : 'to send this itself'}. Most of it comes back.`,
    );

  for (let ask = 1; ; ask++) {
    const recent = await rpc.blockhash();
    blockhash = new Uint8Array(recent.blockhash);
    const messages = [
      ...left.map(({ nonce }) => message([closeEnvelope(pool, payer, nonce)], WRITE_UNITS)),
      ...pieces.map((p) => message([p], WRITE_UNITS)),
      paymentMessage(),
      message([closeEnvelope(pool, payer, nonce)], WRITE_UNITS),
      // Two transactions alike in one block count as one, so each asks for a little less than the last.
      ...Array.from({ length: advances }, (_, i) =>
        message([advance(pool, HASHES_PER_ADVANCE)], MAX_UNITS - i),
      ),
    ];
    progress(
      ask === 1 ? 'Confirm in your wallet' : 'That took too long. Confirm once more in your wallet',
    );
    const signed = await sign(
      messages.map((m) => signedTransaction(m, [new Uint8Array(64)])),
    ).catch((e: unknown) => {
      throw solanaRefusal(e);
    });
    progress('Waiting for the network');
    const land = (transaction: Uint8Array) =>
      sendAndConfirm(rpc, transaction, recent.lastValidBlockHeight);
    const own = signed.slice(left.length);
    const written = own.slice(0, pieces.length);
    const [payment, close, ...hashing] = own.slice(pieces.length) as [
      Uint8Array,
      Uint8Array,
      ...Uint8Array[],
    ];
    let signature: string | null = signatureText(bytesToHex(firstSignature(payment)));
    keepEnvelope(payer, nonce);
    const emptied = left.map(({ nonce: old }, i) =>
      land(signed[i]!).then(
        () => {
          forgetEnvelope(payer, old);
          left = left.filter((e) => e.nonce !== old);
        },
        // It stays on the list, and the next payment asks for it again.
        () => undefined,
      ),
    );
    if (balance < needed + deposits) await Promise.all(emptied);
    try {
      await Promise.all(written.map(land));
      await land(payment);
    } catch (e) {
      signature = await landed();
      if (!signature && isLate(e) && ask < ASKS) continue;
      // Emptying the envelope gives its rent back, and settles it: a payment still on its way finds nothing to pay with.
      if (!signature)
        await land(close).then(
          () => forgetEnvelope(payer, nonce),
          () => leaveEnvelope(payer, nonce),
        );
      signature ??= await landed();
      if (!signature) throw e;
    }
    forgetEnvelope(payer, nonce);
    return {
      signature,
      settled: Promise.allSettled(hashing.map(land)).then(() => undefined),
    };
  }
}
