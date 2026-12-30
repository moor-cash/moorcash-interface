import { base58 } from '@scure/base';

import { firstSignature } from './message';
import { SolanaNodeError, SolanaRpcError } from './rpc';
import type { SolanaRpc } from './rpc';

/** The network took the transaction in and it failed there. */
export class TransactionFailedError extends Error {
  override name = 'TransactionFailedError';

  constructor(
    readonly signature: string,
    readonly reason: unknown,
  ) {
    super('the transaction failed');
  }
}

/** The blocks it could have landed in are over and it is in none of them: it never will be, so it can be made again. */
export class TransactionExpiredError extends Error {
  override name = 'TransactionExpiredError';

  constructor(readonly signature: string) {
    super('the transaction came too late for its block');
  }
}

export interface ConfirmOptions {
  /** How often the node is asked, and the transaction sent again: nodes drop what they cannot place at once. */
  everyMs?: number;
  signal?: AbortSignal;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Sends a signed transaction and waits until most of the network has it. Its signature is known before it leaves, so
 * an answer that is lost on the way loses nothing.
 */
export async function sendAndConfirm(
  rpc: SolanaRpc,
  transaction: Uint8Array,
  lastValidBlockHeight: bigint,
  { everyMs = 400, signal }: ConfirmOptions = {},
): Promise<{ signature: string; slot: number }> {
  const signature = base58.encode(firstSignature(transaction));
  await rpc.send(transaction).catch((error: unknown) => {
    // A lost answer says nothing about the transaction. It is looked for, and sent again, until its blocks are over.
    if (!(error instanceof SolanaNodeError)) throw error;
  });
  for (let round = 1; ; round++) {
    signal?.throwIfAborted();
    // The height first: a transaction that landed between the two answers must not pass for one that never did.
    const height = await rpc.blockHeight().catch(() => 0n);
    const [status] = await rpc.statuses([signature]).catch(() => [undefined]);
    if (status?.err) throw new TransactionFailedError(signature, status.err);
    if (status && status.confirmationStatus !== 'processed')
      return { signature, slot: status.slot };
    if (status === null && height > lastValidBlockHeight)
      throw new TransactionExpiredError(signature);
    if (round % 5 === 0) await rpc.send(transaction).catch(() => undefined);
    await wait(everyMs);
  }
}

/** The program's own error number out of a node's answer, when it was the program that refused. */
export function programError(error: unknown): number | undefined {
  const cause =
    error instanceof SolanaRpcError
      ? (error.data as { err?: unknown } | null | undefined)?.err
      : error instanceof TransactionFailedError
        ? error.reason
        : undefined;
  const [, inner] =
    (cause as { InstructionError?: [number, unknown] } | null)?.InstructionError ?? [];
  const code = (inner as { Custom?: number } | undefined)?.Custom;
  return typeof code === 'number' ? code : undefined;
}
