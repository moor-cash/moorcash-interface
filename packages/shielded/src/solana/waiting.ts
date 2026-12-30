import { bytesEqual } from '../bytes';
import { decryptNote, decryptOutgoing } from '../encryption';
import type { ViewingKeys } from '../keys';
import { outputRho } from '@moor/circuits';
import { isOutput } from '../pool-page';
import type { IncomingPayment } from '../scanner';
import type { OwnedNote } from '../store';
import type { PoolTransaction } from './source';

/** What transactions do to one account before a root covers their notes, which is when the scan takes them in. */
export interface WaitingMoney {
  /** By asset, what to add to the balance the scan knows; below zero where more was spent than came back. */
  change: ReadonlyMap<bigint, bigint>;
  /** The account's notes they spend, by nullifier. */
  spent: ReadonlySet<bigint>;
  /** Payments by someone else. */
  incoming: readonly IncomingPayment[];
}

/**
 * Reads what `transactions` add to an account and take from it. They have happened and nothing undoes them, but their
 * notes cannot be spent until the tree is hashed that far, so the scan does not hand them on yet.
 */
export function waitingMoney(
  transactions: readonly PoolTransaction[],
  account: {
    keys: ViewingKeys;
    domain: bigint;
    /** Its unspent notes, as the scan has them. */
    notes: readonly OwnedNote[];
    mainDiversifier?: Uint8Array;
  },
): WaitingMoney {
  const { keys, domain, mainDiversifier } = account;
  const held = new Map(account.notes.map((n) => [n.nullifier, n.note]));
  const change = new Map<bigint, bigint>();
  const spent = new Set<bigint>();
  const incoming: IncomingPayment[] = [];
  const add = (assetId: bigint, value: bigint) =>
    change.set(assetId, (change.get(assetId) ?? 0n) + value);

  for (const { record, events } of transactions) {
    for (const nullifier of record.nullifiers) {
      const note = held.get(nullifier);
      if (!note) continue;
      spent.add(nullifier);
      add(note.assetId, -note.value);
    }
    let mine = false;
    const paid: { payment: IncomingPayment; atMain: boolean }[] = [];
    events.filter(isOutput).forEach((event, i) => {
      const context = {
        domain,
        rho: outputRho(record.nullifiers as [bigint, bigint, bigint], i),
        commitment: event.commitment,
        ...(event.type === 'surplus' && { value: event.value }),
      };
      const opened = decryptNote(event.ciphertext, keys, context);
      // The rest of a swap goes to whoever made it.
      mine ||=
        event.type === 'surplus'
          ? opened !== undefined
          : decryptOutgoing(event.ciphertext, keys, context) !== undefined;
      if (!opened || opened.note.value === 0n) return;
      const { assetId, value } = opened.note;
      add(assetId, value);
      if (event.type === 'surplus') return;
      paid.push({
        atMain: mainDiversifier !== undefined && bytesEqual(mainDiversifier, opened.diversifier),
        payment: {
          position: event.leafIndex,
          value,
          assetId,
          blockNumber: event.blockNumber,
          ...(event.blockTimestamp !== undefined && { time: event.blockTimestamp }),
          ...(event.transactionHash !== undefined && { transactionHash: event.transactionHash }),
        },
      });
    });
    incoming.push(...paid.filter(({ atMain }) => !mine || atMain).map(({ payment }) => payment));
  }
  return { change, spent, incoming };
}
