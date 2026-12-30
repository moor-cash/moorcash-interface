import { base58 } from '@scure/base';

import { toHex } from '../bytes';
import type { ChainRef } from '../chain';
import { ScanIntegrityError } from '../scanner';
import type { PoolEvent, PoolEventSource } from '../scanner';
import { decodeRecord, historyAfter, recordEvents, EVENT_TAG } from './events';
import type { PoolRecord } from './events';
import type { PoolAccounts } from './program';
import type { SolanaRpc, TransactionInfo } from './rpc';
import { TREE_HEAD_BYTES, readTree } from './state';
import type { TreeState } from './state';

/** One transaction of the pool, with the events its record turns into. */
export interface PoolTransaction {
  slot: bigint;
  signature: string;
  record: PoolRecord;
  events: PoolEvent[];
}

export interface SolanaSource extends PoolEventSource {
  /** Reads what is new. The scan calls this through `latestBlock`. */
  refresh(): Promise<TreeState>;
  /** The tree account as last read. */
  tree(): TreeState | undefined;
  /** The pool's transactions, oldest first, those whose notes have no root yet included. */
  transactions(): readonly PoolTransaction[];
}

/** Transactions fetched at once. */
const AT_ONCE = 8;
const SIGNATURES_AT_ONCE = 1_000;
/** The whole history is read at once, so a scan takes it in one page however many slots the chain has behind it. */
const EVERY_SLOT = 1n << 62n;

/**
 * Reads a pool's history from a node: the transactions in which the program wrote a record, in order. Every record is
 * hashed into the running hash that the pool keeps, so a node that leaves one out, changes one or adds one is found
 * out, whoever it is. The hash starts at the pool's domain, so no record of another pool fits.
 *
 * Only notes that the newest root covers are handed on, since a proof cannot spend any other: `latestBlock` stops
 * before the first transaction the tree has not finished with.
 */
export function solanaSource(
  rpc: SolanaRpc,
  pool: PoolAccounts,
  { chain, domain }: { chain: ChainRef; domain: bigint },
): SolanaSource {
  let known: PoolTransaction[] = [];
  let newest: string | undefined;
  let head = 0n;
  let history = domain;
  let state: TreeState | undefined;

  async function readState(): Promise<TreeState> {
    const account = await rpc.account(pool.ref.tree, { offset: 0, length: TREE_HEAD_BYTES });
    if (!account || account.owner !== pool.ref.program) {
      throw new ScanIntegrityError('the pool has no tree on this chain');
    }
    const tree = readTree(account.data);
    if (tree.pool !== pool.ref.pool) throw new ScanIntegrityError('the tree is of another pool');
    return tree;
  }

  /** Signatures since the last read, oldest first. */
  async function newSignatures() {
    const found = [];
    let before: string | undefined;
    for (;;) {
      const page = await rpc.signatures(pool.events, {
        limit: SIGNATURES_AT_ONCE,
        ...(newest && { until: newest }),
        ...(before && { before }),
      });
      found.push(...page);
      if (page.length < SIGNATURES_AT_ONCE) break;
      before = page.at(-1)!.signature;
    }
    return found.reverse();
  }

  function recordsOf(signature: string, info: TransactionInfo): PoolTransaction[] {
    const slot = BigInt(info.slot);
    return info.inner
      .filter(({ program, data }) => program === pool.ref.program && data[0] === EVENT_TAG)
      .map(({ data }) => ({ data, record: decodeRecord(data) }))
      .filter(({ data, record }) => {
        // Another pool of the same program writes records too.
        if (historyAfter(history, data) !== record.history) return false;
        history = record.history;
        return true;
      })
      .map(({ record }) => ({
        slot,
        signature,
        record,
        events: recordEvents(record, {
          chain,
          slot,
          signature: toHex(base58.decode(signature)),
          ...(info.blockTime != null && { time: BigInt(info.blockTime) }),
        }),
      }));
  }

  async function read(): Promise<TreeState> {
    // The order matters: whatever the tree counts by now has to be among the transactions asked for after it.
    const slot = await rpc.slot();
    const tree = await readState();
    if (state && tree.queued < state.queued) throw new ScanIntegrityError('the pool has gone back');
    if (tree.queued > BigInt(leavesOf(known))) {
      const before = { known, newest, history };
      try {
        const signatures = (await newSignatures()).filter((s) => s.err === null);
        for (let i = 0; i < signatures.length; i += AT_ONCE) {
          const part = signatures.slice(i, i + AT_ONCE);
          const infos = await Promise.all(part.map((s) => rpc.transaction(s.signature)));
          part.forEach(({ signature }, j) => {
            const info = infos[j];
            if (!info) throw new ScanIntegrityError(`the node does not have ${signature}`);
            known = [...known, ...recordsOf(signature, info)];
          });
        }
        newest = signatures.at(-1)?.signature ?? newest;
        const seen = known.find((t) => t.record.history === tree.history);
        if (!seen) {
          throw new ScanIntegrityError(
            `the pool has ${tree.queued} notes, the node showed ${leavesOf(known)}`,
          );
        }
      } catch (error) {
        ({ known, newest, history } = before);
        throw error;
      }
    }
    state = tree;
    const waiting = known.find(({ record }) => record.firstLeaf >= tree.rootLeaves);
    head = waiting ? waiting.slot - 1n : slot;
    return tree;
  }

  let reading: Promise<TreeState> | undefined;
  const refresh = () => (reading ??= read().finally(() => (reading = undefined)));

  return {
    pageSize: EVERY_SLOT,
    refresh,
    tree: () => state,
    transactions: () => known,
    async latestBlock() {
      await refresh();
      return head;
    },
    events: (from, to) =>
      Promise.resolve(
        known.filter(({ slot }) => slot >= from && slot <= to).flatMap(({ events }) => events),
      ),
  };
}

const leavesOf = (transactions: readonly PoolTransaction[]) => {
  const last = transactions.at(-1);
  return last ? Number(last.record.firstLeaf) + last.record.commitments.length : 0;
};
