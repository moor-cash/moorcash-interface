import { bytesToBigIntBE } from '@moor/circuits';
import { base58 } from '@scure/base';

import { toHex } from '../bytes';
import type { ChainRef } from '../chain';
import { ScanIntegrityError } from '../scanner';
import type { NoteTree } from '../note-tree';
import type { PoolEvent, PoolEventSource, Scanner } from '../scanner';
import type { HistoryMark, MarkStore } from '../store';
import { decodeRecord, historyAfter, recordEvents, EVENT_TAG } from './events';
import type { PoolRecord } from './events';
import type { PoolAccounts } from './program';
import { SolanaNodeError } from './rpc';
import type { SolanaRpc, TransactionInfo } from './rpc';
import { RECENT_ROOTS, TREE_HEAD_BYTES, newestRootOffset, readTree } from './state';
import type { TreeState } from './state';

/** One transaction of the pool, with the events its record turns into. */
export interface PoolTransaction {
  slot: bigint;
  signature: string;
  time: number | null;
  record: PoolRecord;
  events: PoolEvent[];
  /** The record as it was written, where `keepData` asks for it. */
  data?: Uint8Array;
}

export interface SolanaSource extends PoolEventSource {
  /** Reads what is new. The scan calls this through `latestBlock`. */
  refresh(): Promise<TreeState>;
  /** The tree account as last read. */
  tree(): TreeState | undefined;
  /** The pool's transactions since the saved scan, oldest first, those whose notes have no root yet included. */
  transactions(): readonly PoolTransaction[];
  /** How far this has read: nothing happened up to `known` that it lacks, nor up to `rooted` that waits for a root. */
  reach(): { known: bigint; rooted: bigint };
  /**
   * The notes behind a tree of this size that the newest root covers. A busy pool makes a root in the middle of a
   * transaction, and a proof against it takes them too although the scan has not been handed that transaction yet.
   */
  covered(size: number): bigint[];
}

/** A record as someone else kept it who has read the pool: one answer in place of one for each transaction. */
export interface KeptRecord {
  slot: number;
  signature: string;
  time: number | null;
  data: Uint8Array;
}

export interface SolanaSourceOptions {
  chain: ChainRef;
  domain: bigint;
  /**
   * The pool's records from this leaf on, up to the leaves it has now, from whoever has them ready. Nothing in them is
   * taken on trust: they have to lead to the running hash the pool has, and the node is asked for whatever they lack.
   * `isNeeded` once the node lacks some itself, so that asking for a few records is worth it too.
   */
  kept?: (fromLeaf: number, toLeaf: number, isNeeded: boolean) => Promise<readonly KeptRecord[]>;
  /** Holds on to each record as it was written, to hand it on as a `KeptRecord`. */
  keepData?: boolean;
  /**
   * Another node, which keeps every transaction. Most keep about a day and answer as if there had been none before.
   * It is asked for nothing but the pool's history, and only once the first one goes on lacking some of it.
   */
  archive?: SolanaRpc;
}

/** How long a node may know less than another before it is taken at its word, as with a chain that was started anew. */
const CATCH_UP_MS = 20_000;
/** What a node lacks for longer than this it has thrown away, and is not about to have. */
const FORGOTTEN_MS = 3_000;
/** A rest for a node that answered only some of what it was asked at once. */
const REST_MS = 1_000;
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
 * before the first transaction the tree has not finished with. It is the slot of a transaction and never the network's
 * newest: with nodes that are not equally far, a scan would step over a payment the one behind has yet to show.
 *
 * Naming the pool in a transaction costs next to nothing, so the list can be full of ones that do nothing. What was
 * read stays read when a node stops answering in the middle, and a mark beside the saved scan spares the next visit.
 */
export function solanaSource(
  rpc: SolanaRpc,
  pool: PoolAccounts,
  { chain, domain, kept, keepData, archive }: SolanaSourceOptions,
): SolanaSource {
  const fromTheStart: HistoryMark = { slot: -1n, leaves: 0, history: domain };
  /** What is behind the saved scan; `known` begins after it. */
  let base = fromTheStart;
  let known: PoolTransaction[] = [];
  let newest: string | undefined;
  let history = domain;
  /** How much of the above has led to a hash the pool had. */
  let proved = { count: 0, newest, history };
  let state: TreeState | undefined;
  let head = -1n;
  let reach = { known: -1n, rooted: -1n };
  let marks: MarkStore | undefined;
  /** The saved scan was made of something the pool does not agree with. */
  let isMarkRefused = false;
  let behindSince: number | undefined;
  /** The first node does not go back as far as this has to read. */
  let hasForgotten = false;
  /** The most leaves a read has got to since a node was found behind. */
  let farthest = 0;
  /** Some of what is not proved yet came ready-made. */
  let hasKept = false;
  let savedTo = 0n;
  let markedAt: string | undefined;

  const startFrom = (mark: HistoryMark) => {
    base = mark;
    known = [];
    ({ newest, history } = mark);
    proved = { count: 0, newest, history };
    markedAt = mark.newest;
  };
  const leaves = () => endOf(known.at(-1)) ?? base.leaves;

  async function readState() {
    const account = await rpc.account(pool.ref.tree, { offset: 0, length: TREE_HEAD_BYTES });
    if (!account || account.owner !== pool.ref.program) {
      throw new ScanIntegrityError('the pool has no tree on this chain');
    }
    const tree = readTree(account.data);
    if (tree.pool !== pool.ref.pool) throw new ScanIntegrityError('the tree is of another pool');
    return { tree, slot: account.slot };
  }

  /** Signatures since the last read, oldest first. */
  async function newSignatures(node: SolanaRpc) {
    const found = [];
    let before: string | undefined;
    for (;;) {
      const page = await node.signatures(pool.events, {
        limit: SIGNATURES_AT_ONCE,
        ...(newest && { until: newest }),
        ...(before && { before }),
      });
      found.push(...page);
      if (page.length < SIGNATURES_AT_ONCE) break;
      const last = page.at(-1)!.signature;
      if (last === before || page.some((s) => s.signature === before))
        throw new SolanaNodeError('getSignaturesForAddress: the same page again');
      before = last;
    }
    return found.reverse();
  }

  /** Takes a record that follows on the ones before it. Another pool of the same program writes records too. */
  function take(
    signature: string,
    slot: bigint,
    time: number | null | undefined,
    data: Uint8Array,
  ) {
    const record = decodeRecord(data);
    if (historyAfter(history, data) !== record.history) return;
    // Of two nodes that disagree on this one is wrong, and nobody can tell which: better to read all of it again.
    if (slot < (known.at(-1)?.slot ?? base.slot))
      throw new ScanIntegrityError(`${signature} is said to be older than the one before it`);
    history = record.history;
    known.push({
      slot,
      signature,
      time: time ?? null,
      record,
      ...(keepData && { data }),
      events: recordEvents(record, {
        chain,
        slot,
        signature: toHex(base58.decode(signature)),
        ...(time != null && { time: BigInt(time) }),
      }),
    });
  }

  function takeTransaction(signature: string, info: TransactionInfo) {
    for (const call of info.inner) {
      if (call.program !== pool.ref.program) continue;
      const { data } = call;
      if (data[0] === EVENT_TAG) take(signature, BigInt(info.slot), info.blockTime, data);
    }
  }

  /** Nodes are not equally far, also those behind one address: what one lacks it mostly has a moment later. */
  const fellBehind = (reached = leaves()) => {
    if (behindSince === undefined || reached > farthest) behindSince = Date.now();
    farthest = Math.max(farthest, reached);
    return behindSince;
  };
  const behind = (message: string, reached?: number) => {
    const isLasting = Date.now() - fellBehind(reached) >= CATCH_UP_MS;
    return isLasting ? new ScanIntegrityError(message) : new SolanaNodeError(message);
  };

  const goBack = () => {
    hasKept = false;
    known = known.slice(0, proved.count);
    ({ newest, history } = proved);
  };
  const leadsTo = (tree: TreeState) =>
    tree.history === base.history || known.some((t) => t.record.history === tree.history);

  /** Takes what follows on from here out of the ready-made records. Whether it is right shows at the end. */
  async function readKept(queued: bigint, isNeeded: boolean): Promise<void> {
    const records = (await kept?.(leaves(), Number(queued), isNeeded).catch(() => undefined)) ?? [];
    for (const { signature, slot, time, data } of records) {
      const before = known.length;
      try {
        take(signature, BigInt(slot), time, data);
      } catch {
        return;
      }
      if (known.length === before) return;
      newest = signature;
      hasKept = true;
    }
  }

  async function readFrom(node: SolanaRpc): Promise<void> {
    const signatures = (await newSignatures(node)).filter((s) => s.err === null);
    for (let next = 0; next < signatures.length;) {
      const part = signatures.slice(next, next + AT_ONCE).map((s) => s.signature);
      const answers = await Promise.allSettled(part.map((s) => node.transaction(s)));
      const missing = answers.findIndex((a) => a.status === 'rejected' || !a.value);
      const got = missing === -1 ? part.length : missing;
      part.slice(0, got).forEach((signature, i) => {
        takeTransaction(signature, (answers[i] as PromiseFulfilledResult<TransactionInfo>).value);
        newest = signature;
      });
      next += got;
      if (missing === -1) continue;
      const refusal = answers[missing]!;
      if (got === 0) {
        if (refusal.status === 'rejected') throw refusal.reason;
        // Some go on listing what they have thrown away.
        fellBehind();
        throw new SolanaNodeError(`getTransaction: the node does not have ${part[0]}`);
      }
      await new Promise((rested) => setTimeout(rested, REST_MS));
    }
  }

  /** The old ones from the node that has them, then what is newer from the first one, which is mostly further. */
  async function readFromNodes(tree: TreeState): Promise<void> {
    if (hasForgotten && archive) await readFrom(archive);
    if (!leadsTo(tree)) await readFrom(rpc);
  }

  /** Keeps how far the saved scan is, so the next visit starts there. Without it that visit only takes longer. */
  async function mark(): Promise<void> {
    if (!marks) return;
    const count = known.findIndex(({ slot }, i) => i >= proved.count || slot >= savedTo);
    const isAll = count === -1;
    const last = isAll ? known.at(-1) : known[count - 1];
    if (!last && !isAll) return;
    const at = isAll ? newest : last!.signature;
    if (at === undefined || at === markedAt) return;
    markedAt = at;
    await marks
      .saveMark({
        newest: at,
        slot: last?.slot ?? base.slot,
        leaves: endOf(last) ?? base.leaves,
        history: last?.record.history ?? base.history,
      })
      .catch(() => undefined);
  }

  async function catchUp({ tree, slot }: Awaited<ReturnType<typeof readState>>): Promise<void> {
    if (leadsTo(tree)) return;
    await readKept(tree.queued, hasForgotten);
    if (!leadsTo(tree)) await readFromNodes(tree);
    if (!leadsTo(tree) && hasKept) {
      goBack();
      await readFromNodes(tree);
    }
    // Later on a node that lacks something is mostly a moment late. At the start it has thrown it away.
    if (!leadsTo(tree) && !state && !hasForgotten) {
      await readKept(tree.queued, true);
      if (!leadsTo(tree)) await readFromNodes(tree);
    }
    if (!leadsTo(tree)) {
      const showed = leaves();
      goBack();
      const message = `the pool has ${tree.queued} notes, the node showed ${showed}`;
      throw showed < tree.queued ? behind(message, showed) : new ScanIntegrityError(message);
    }
    // What the tree counted at that moment cannot have come later.
    const late = known.find((t) => t.record.firstLeaf < tree.queued && t.slot > (slot ?? t.slot));
    if (late) {
      goBack();
      throw new SolanaNodeError(`getTransaction: ${late.signature} is said to be yet to come`);
    }
    // One the tree does not count yet is good only once the pool's hash has it in it.
    const count = known.findLastIndex((t) => t.record.history === tree.history) + 1;
    const last = known[count - 1];
    hasKept = false;
    proved = {
      count,
      newest: count === known.length ? newest : (last?.signature ?? base.newest),
      history: last?.record.history ?? base.history,
    };
  }

  async function read(): Promise<TreeState> {
    // The order matters: whatever the tree counts by now has to be among the transactions asked for after it.
    const now = await readState();
    if (behindSince !== undefined && Date.now() - behindSince >= FORGOTTEN_MS) hasForgotten = true;
    if (now.tree.queued < BigInt(endOf(known[proved.count - 1]) ?? base.leaves))
      throw behind('the node is behind the last one');
    try {
      await catchUp(now);
    } catch (error) {
      if (!(error instanceof ScanIntegrityError) || base === fromTheStart) throw error;
      // Whoever told what is behind the mark may have made it up, and the scan beside it with it.
      isMarkRefused = true;
      startFrom(fromTheStart);
      await catchUp(now);
    }
    behindSince = undefined;
    hasForgotten = false;
    farthest = 0;
    const { tree } = now;
    state = tree;
    const waiting = known.find((t) => BigInt(endOf(t)!) > tree.rootLeaves);
    const newestSlot = known.at(-1)?.slot ?? base.slot;
    head = waiting ? waiting.slot - 1n : newestSlot;
    const seen = now.slot ?? newestSlot;
    reach = { known: seen, rooted: waiting ? head : seen };
    await mark();
    return tree;
  }

  let opening: Promise<void> | undefined;
  const takeUpMark = async () => {
    const mark = await marks?.loadMark().catch(() => undefined);
    if (mark && mark.slot < savedTo) startFrom(mark);
  };
  let reading: Promise<TreeState> | undefined;
  const refresh = () =>
    (reading ??= (opening ??= takeUpMark())
      .then(read)
      .catch((error: unknown) => {
        // Nothing that came before it can be trusted either.
        if (error instanceof ScanIntegrityError) startFrom(fromTheStart);
        throw error;
      })
      .finally(() => (reading = undefined)));

  const leavesTo = (block: bigint) =>
    endOf(known.findLast(({ slot }) => slot <= block)) ?? base.leaves;

  return {
    pageSize: EVERY_SLOT,
    refresh,
    tree: () => state,
    transactions: () => known.slice(0, proved.count),
    reach: () => reach,
    covered: (size) =>
      known
        .flatMap(({ record }) => record.commitments)
        .slice(size - base.leaves, Math.max(size, Number(state?.rootLeaves ?? 0n)) - base.leaves),
    async latestBlock() {
      await refresh();
      return head;
    },
    async events(from, to) {
      if (from <= base.slot) {
        startFrom(fromTheStart);
        await refresh();
      }
      return known.filter(({ slot }) => slot >= from && slot <= to).flatMap(({ events }) => events);
    },
    async isKnownRoot(root) {
      const tree = state;
      if (isMarkRefused) return false;
      // Between two roots there is nothing on chain to compare with.
      if (!tree?.rootCount || BigInt(leavesTo(head)) !== tree.rootLeaves) return true;
      const roots = async (offset: number, count: number) => {
        const account = await rpc.account(pool.ref.tree, { offset, length: 32 * count });
        if (account?.data.length !== 32 * count)
          throw new SolanaNodeError('getAccountInfo: the roots are missing');
        return Array.from({ length: count }, (_, i) =>
          bytesToBigIntBE(account.data.subarray(32 * i, 32 * i + 32)),
        );
      };
      if ((await roots(newestRootOffset(tree), 1)).includes(root)) return true;
      if ((await roots(TREE_HEAD_BYTES, RECENT_ROOTS)).includes(root)) return true;
      // The pool forgets old roots. A scan that began at a mark is then right because the running hash is.
      return tree.rootCount > BigInt(RECENT_ROOTS) && base !== fromTheStart;
    },
    leafCount: (block) => Promise.resolve(leavesTo(block)),
    onSaved(nextBlock, store) {
      if (marks !== store) {
        opening = undefined;
        isMarkRefused = false;
      }
      marks = store;
      savedTo = nextBlock;
      void mark();
    },
  };
}

/** The leaves in the tree once this one is in it. */
const endOf = (t: PoolTransaction | undefined) =>
  t && Number(t.record.firstLeaf) + t.record.commitments.length;

/** The tree the newest root is of, for a builder: the scan's, and what `covered` has beyond it. */
export function provableTree(scanner: Pick<Scanner, 'tree'>, source: SolanaSource): () => NoteTree {
  let made: { from: NoteTree; size: number; tree: NoteTree } | undefined;
  return () => {
    const { tree } = scanner;
    const more = source.covered(tree.size);
    const size = tree.size + more.length;
    if (made?.from !== tree || made.size !== size)
      made = { from: tree, size, tree: tree.with(more) };
    return more.length > 0 ? made.tree : tree;
  };
}
