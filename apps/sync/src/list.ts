import type { PoolEvent } from '@moor/shielded';
import {
  GROUP_LEAVES,
  GroupBuilder,
  PIECE_GROUPS,
  listDigest,
  piecesOf,
} from '@moor/shielded/pool-list';
import {
  TRANSACTION_BYTES,
  encodeTransactions,
  listTransactions,
} from '@moor/shielded/transaction-list';
import type { ListedTransaction } from '@moor/shielded/transaction-list';

import { EVENTS, eventOf } from './logs';
import type { RawLog } from './logs';
import { ask, read } from './node';
import type { Call } from './node';
import { fromBase64, toBase64 } from './platform';
import type { Chain, Checker, Database, ListEnv, Reader } from './platform';
import { GroupRoots } from './roots';
import type { loadParents } from './roots';
import { TooMuch, Trouble } from './trouble';

export interface Tools {
  fetch: typeof fetch;
  parents: ReturnType<typeof loadParents>;
  /** In milliseconds. */
  now: number;
}

/** A row of `lists`. */
export interface ListRow {
  block: number;
  log: number;
  next_block: number;
  span: number;
  open: string;
  nodes: string;
  names: string;
  read_to: number | null;
  groups: number;
  signed_groups: number;
  digest: string | null;
  signature: string | null;
  /** When it was last level with the chain, or was begun. */
  current_at: number | null;
  problem: string | null;
}

export const listName = ({ id, edition }: Pick<Chain, 'id' | 'edition'>) => `${id}.${edition}`;

/** How one reading went. */
export interface Progress {
  /** Transactions. */
  taken: number;
  /** Whether another one would find something to do right away. */
  more: boolean;
}
const NOTHING: Progress = { taken: 0, more: false };

/**
 * Takes in the next few transactions of a pool, once another node has told each the same, and asks the relayer to sign
 * for what is full. Everything is written at once at the end, so a run that is cut short did nothing, and of two that
 * overlap one does.
 */
export async function extend(
  env: ListEnv,
  chain: Chain,
  tools: Tools,
  most = env.MOST_TRANSACTIONS,
): Promise<Progress> {
  const { LISTS: db } = env;
  const name = listName(chain);
  await db
    .prepare(
      `INSERT INTO lists (name, block, log, next_block, span, open, nodes, current_at)
       VALUES (?, 0, 0, ?, ?, '', '', ?) ON CONFLICT DO NOTHING`,
    )
    .bind(name, chain.firstBlock, widest(chain), Math.floor(tools.now / 1_000))
    .run();
  const row = (await db.prepare('SELECT * FROM lists WHERE name = ?').bind(name).first<ListRow>())!;
  // Halved now and made good at the end: a run that has too much to do is ended from outside and could not say so.
  await db
    .prepare('UPDATE lists SET span = ? WHERE name = ? AND block = ? AND log = ?')
    .bind(Math.max(1, Math.floor(row.span / 2)), name, row.block, row.log)
    .run();
  const told = (problem: string) =>
    db.prepare('UPDATE lists SET problem = ? WHERE name = ?').bind(problem, name).run();
  let groups: number;
  let progress: Progress;
  try {
    ({ groups, ...progress } = await grow(env, chain, row, tools, most));
  } catch (e) {
    if (!(e instanceof Trouble)) throw e;
    const { all } = e instanceof Troubles ? e : { all: [e] };
    // Something in the blocks before may have been left out, so they are read once more.
    const again = all.some((t) => t instanceof Gap)
      ? row.block || chain.firstBlock
      : row.next_block;
    const isWide = all.some((t) => t instanceof TooMuch);
    const span = isWide ? Math.max(1, Math.floor(row.span / 2)) : row.span;
    await db
      .prepare('UPDATE lists SET next_block = ?, span = ? WHERE name = ? AND block = ? AND log = ?')
      .bind(again, span, name, row.block, row.log)
      .run();
    await told(e.message);
    return NOTHING;
  }
  try {
    await getSigned(env, chain, { ...row, groups }, tools);
  } catch (e) {
    if (!(e instanceof Trouble)) throw e;
    await told(e.message);
  }
  return progress;
}

/** The log does not go on where the list ends. */
class Gap extends Trouble {}

/** Every node had its own. */
class Troubles extends Trouble {
  constructor(readonly all: readonly Trouble[]) {
    super(wordsFor(all));
  }
}

const wordsFor = (troubles: readonly Trouble[]) =>
  [...new Set(troubles.map(({ message }) => message))].join('; ');

const widest = ({ readers }: Chain) => Math.max(...readers.map(({ mostBlocks }) => mostBlocks));

/** A node whose newest block is this old has stopped following its chain. */
const STOPPED_S = 3 * 60;

/**
 * The nodes in the order to ask them. While the list stays behind, another one comes first after 2, 4, 8 minutes and so
 * on: one that leaves out a transaction every time would otherwise pass it again after each time the gap was found.
 */
function inTurn(readers: readonly Reader[], behindS: number): Reader[] {
  const turn = Math.floor(Math.log2(Math.max(1, behindS / 60))) % readers.length;
  return [...readers.slice(turn), ...readers.slice(0, turn)];
}

const hostOf = (url: string) => new URL(url).host;

type Grown = Progress & { groups: number };

/** What one reading asks of other servers when every node fails: the newest block, the logs three times, the receipts. */
export function mostAsked({ readers, checkers }: Chain, transactions: number): number {
  const receipts = checkers.map(({ takes = Infinity }) => Math.ceil(transactions / takes) || 1);
  return readers.length * (4 + receipts.reduce((a, b) => a + b, 0)) + 1;
}

/** Reads from the first node that can be read and confirmed. */
async function grow(
  env: ListEnv,
  chain: Chain,
  row: ListRow,
  tools: Tools,
  most: number,
): Promise<Grown> {
  const troubles: Trouble[] = [];
  const now = Math.floor(tools.now / 1_000);
  for (const reader of inTurn(chain.readers, now - (row.current_at ?? now))) {
    try {
      const grown = await growFrom(reader, env, chain, row, tools, most, troubles);
      if (grown) return grown;
    } catch (e) {
      if (!(e instanceof Trouble)) throw e;
      troubles.push(...(e instanceof Troubles ? e.all : [e]));
    }
  }
  throw new Troubles(troubles.length > 0 ? troubles : [new Trouble('no node has blocks that old')]);
}

/** Undefined when what comes next lies too far back for this node. Adds to `troubles` what it could get around. */
async function growFrom(
  { url, mostBlocks, reach = Infinity }: Reader,
  env: ListEnv,
  chain: Chain,
  row: ListRow,
  tools: Tools,
  most: number,
  troubles: Trouble[],
): Promise<Grown | undefined> {
  const latest = await latestOf(url, tools);
  const settled = latest.number - chain.settledAfter;
  const from = row.next_block;
  if (latest.number - from > reach) return undefined;
  const now = Math.floor(tools.now / 1_000);
  if (now - latest.timestamp >= STOPPED_S) throw new Trouble(`${hostOf(url)} is behind`);
  const to = Math.min(settled, from + Math.min(row.span, mostBlocks) - 1);
  if (to < from) return { ...NOTHING, groups: row.groups };

  const isNew = (log: RawLog) => {
    const block = Number(log.blockNumber);
    return block > row.block || (block === row.block && Number(log.logIndex) > row.log);
  };
  const logs = (await logsOf(chain, url, from, to, tools)).filter(isNew).sort(byPlace);
  const taken = firstOf(logs, most);
  await confirm(chain, url, taken, tools, troubles);

  const builder = new GroupBuilder(row.groups, row.open ? fromBase64(row.open) : undefined);
  const before = builder.leaves;
  const events = taken.flatMap((log) => eventOf(log, chain) ?? []);
  let full: Uint8Array[];
  try {
    full = builder.add(events);
  } catch (e) {
    throw new Gap(e instanceof RangeError ? e.message : 'the log cannot be read');
  }
  const hasher = new GroupRoots(
    tools.parents,
    before,
    row.nodes ? fromBase64(row.nodes) : undefined,
  );
  const roots = hasher.add(events.flatMap(commitmentOf));
  const names = chain.names
    ? named(fromBase64(row.names), before, listTransactions(taken, before))
    : [];

  const last = taken.at(-1);
  const cut = taken.length < logs.length;
  const done = !cut && to === settled;
  const next = {
    block: last ? Number(last.blockNumber) : row.block,
    log: last ? Number(last.logIndex) : row.log,
    // From the last log's own block on: whatever a node left out after it is found by a later run. A stretch without
    // any is done with, and at the newest blocks only once it is as long as one request may be.
    next_block: last
      ? Number(last.blockNumber)
      : done && to - from + 1 < mostBlocks
        ? from
        : to + 1,
    span: cut
      ? Math.max(1, 2 * (Number(last!.blockNumber) - from + 1))
      : Math.min(widest(chain), 2 * row.span),
    open: toBase64(builder.open),
    nodes: toBase64(hasher.nodes),
    names: toBase64(names[full.length] ?? new Uint8Array()),
    // Where it was cut, the last block can have more.
    read_to: cut ? Number(last!.blockNumber) - 1 : to,
    groups: row.groups + full.length,
    current_at: done ? now : row.current_at,
    problem: troubles.length > 0 ? wordsFor(troubles) : null,
  };
  const groups = full.map((rows, i) => ({
    ...{ rows, root: roots[i]! },
    names: chain.names ? toBase64(names[i]!) : null,
  }));
  await write(env.LISTS, listName(chain), row, next, groups);
  return {
    groups: next.groups,
    taken: new Set(taken.map((log) => log.transactionHash)).size,
    more: cut || to < settled,
  };
}

/** What one group names at most, those with leaves aside. The list itself has a place for fewer payouts. */
const MOST_NAMED = 4_400;

/**
 * What the group being filled names, and those that follow, with these new transactions. One is named wherever it has
 * leaves, and where it ends: a payout in it counts there.
 */
function named(
  open: Uint8Array,
  before: number,
  transactions: readonly ListedTransaction[],
): Uint8Array[] {
  const first = Math.floor(before / GROUP_LEAVES);
  const added: ListedTransaction[][] = [[]];
  let count = open.length / TRANSACTION_BYTES;
  let leaves = before;
  for (const transaction of transactions) {
    const from = Math.floor(leaves / GROUP_LEAVES) - first;
    const to = Math.floor(transaction.leaves / GROUP_LEAVES) - first;
    const adds = transaction.leaves > leaves;
    leaves = transaction.leaves;
    if (to > from) count = 0;
    if (++count > MOST_NAMED && !adds) continue;
    for (let group = from; group <= to; group++) (added[group] ??= []).push(transaction);
  }
  const [mine, ...others] = added.map(encodeTransactions) as [Uint8Array, ...Uint8Array[]];
  const filled = new Uint8Array(open.length + mine.length);
  filled.set(open);
  filled.set(mine, open.length);
  return [filled, ...others];
}

const commitmentOf = (event: PoolEvent) => ('commitment' in event ? [event.commitment] : []);

const byPlace = (a: RawLog, b: RawLog) =>
  Number(a.blockNumber) - Number(b.blockNumber) || Number(a.logIndex) - Number(b.logIndex);

async function latestOf(node: string, { fetch }: Tools) {
  const [answer] = await ask(fetch, node, [['eth_getBlockByNumber', ['latest', false]]]);
  const { number, timestamp } = Object(answer) as Record<string, unknown>;
  const latest = { number: Number(number), timestamp: Number(timestamp) };
  if (!number || !timestamp || Number.isNaN(latest.number + latest.timestamp))
    throw new Trouble(`${hostOf(node)} answers something else`);
  return latest;
}

/** The logs in an answer, which can be anything. */
function logsIn(answer: unknown, node: string): RawLog[] {
  const isLog = (log: unknown) => {
    const { blockNumber, logIndex, address, transactionHash, topics, data } = Object(log) as {
      [K in keyof RawLog]?: unknown;
    };
    const words = [blockNumber, logIndex, address, transactionHash, data];
    return (
      Array.isArray(topics) &&
      [...words, ...(topics as unknown[])].every((w) => typeof w === 'string')
    );
  };
  if (!Array.isArray(answer) || !answer.every(isLog))
    throw new Trouble(`${hostOf(node)} answers something else`);
  return answer as RawLog[];
}

/**
 * One request for each contract: nodes search far more blocks for one than for two. The payouts are asked for in two
 * ways, since no leaf would tell of one that a node left out, and the relayer's list would differ from then on.
 */
async function logsOf(
  chain: Chain,
  node: string,
  from: number,
  to: number,
  tools: Tools,
): Promise<RawLog[]> {
  const range = { fromBlock: hex(from), toBlock: hex(to) };
  const search = async (filter: object) => {
    const [logs] = await ask(tools.fetch, node, [['eth_getLogs', [{ ...filter, ...range }]]]);
    return logsIn(logs, node);
  };
  const { pool, forwarder: address } = chain;
  const [moves, passed, payouts] = await Promise.all([
    search({ address: pool }),
    search({ address }),
    search({ address, topics: [PAYOUTS] }),
  ]);
  if (wordsOf(passed.filter(({ topics }) => PAYOUTS.includes(topics[0]!))) !== wordsOf(payouts))
    throw new Trouble(`${hostOf(node)} gave two answers`);
  return [...moves, ...passed];
}

const PAYOUTS = [EVENTS.Released, EVENTS.Claimed];

const hex = (n: number) => `0x${n.toString(16)}`;

/** The logs of the first so many transactions, cut where one of them ends: a crowded block takes several runs. */
function firstOf(logs: readonly RawLog[], most: number): RawLog[] {
  const seen = new Set<string>();
  for (const [i, log] of logs.entries()) {
    seen.add(log.transactionHash);
    if (seen.size > most) return logs.slice(0, i);
  }
  return [...logs];
}

/**
 * Throws unless another node than the one that was read has every one of these transactions, with the same logs. One
 * that tells them differently is passed over like one that is silent: two operators have to agree, whichever they are.
 */
async function confirm(
  chain: Chain,
  read: string,
  logs: readonly RawLog[],
  tools: Tools,
  troubles: Trouble[],
): Promise<void> {
  const own = [chain.pool, chain.forwarder].map((address) => address.toLowerCase());
  const told = new Map<string, RawLog[]>();
  for (const log of logs)
    told.set(log.transactionHash, [...(told.get(log.transactionHash) ?? []), log]);
  if (told.size === 0) return;
  const hashes = [...told.keys()];
  const failed: Trouble[] = [];
  for (const checker of chain.checkers.filter(({ url }) => url !== read)) {
    try {
      const receipts = await receiptsOf(checker, hashes, tools);
      receipts.forEach((receipt, i) => {
        const theirs = receipt.logs.filter((log) => own.includes(log.address.toLowerCase()));
        if (wordsOf(theirs) !== wordsOf(told.get(hashes[i]!)!))
          throw new Trouble(
            `${hostOf(read)} and ${hostOf(checker.url)} tell a transaction differently`,
          );
      });
      troubles.push(...failed);
      return;
    } catch (e) {
      if (!(e instanceof Trouble)) throw e;
      failed.push(e);
    }
  }
  throw new Troubles(failed);
}

async function receiptsOf({ url, takes }: Checker, hashes: readonly string[], tools: Tools) {
  const calls = hashes.map((hash): Call => ['eth_getTransactionReceipt', [hash]]);
  const size = takes ?? calls.length;
  const requests = Array.from({ length: Math.ceil(calls.length / size) }, (_, i) =>
    ask(tools.fetch, url, calls.slice(i * size, (i + 1) * size)),
  );
  return (await Promise.all(requests)).flat().map((receipt) => {
    if (receipt === null) throw new Trouble(`${hostOf(url)} lacks a transaction`);
    return { logs: logsIn((Object(receipt) as { logs?: unknown }).logs, url) };
  });
}

const wordsOf = (logs: readonly RawLog[]) =>
  [...logs]
    .sort(byPlace)
    .map((log) =>
      [Number(log.blockNumber), Number(log.logIndex), log.address, ...log.topics, log.data]
        .join()
        .toLowerCase(),
    )
    .join('\n');

async function write(
  db: Database,
  name: string,
  was: ListRow,
  next: Omit<ListRow, 'signed_groups' | 'digest' | 'signature'>,
  full: readonly { rows: Uint8Array; root: Uint8Array; names: string | null }[],
): Promise<void> {
  // Each of these does something only while the list is still as this run found it.
  const still = 'EXISTS (SELECT 1 FROM lists WHERE name = ? AND block = ? AND log = ?)';
  const place = [name, was.block, was.log];
  const blobs = full.map(({ rows }) => rows);
  const pieces = full.length > 0 ? await pieceHashes(db, name, was.groups, blobs) : [];
  const added = full.flatMap(({ rows, root, names }, i) => {
    const number = was.groups + i;
    const piece = toBase64(pieces[i]!);
    const group = db
      .prepare(
        `INSERT INTO groups (name, number, root, piece, names, rows)
         SELECT ?, ?, ?, ?, ?, ? WHERE ${still}`,
      )
      .bind(name, number, toBase64(root), piece, names, toBase64(rows), ...place);
    if ((number + 1) % PIECE_GROUPS !== 0) return [group];
    const whole = db
      .prepare(`INSERT INTO pieces (name, number, hash) SELECT ?, ?, ? WHERE ${still}`)
      .bind(name, Math.floor(number / PIECE_GROUPS), piece, ...place);
    return [group, whole];
  });
  await db.batch([
    ...added,
    db
      .prepare(
        `UPDATE lists SET block = ?, log = ?, next_block = ?, span = ?, open = ?, nodes = ?, names = ?,
         read_to = ?, groups = ?, current_at = ?, problem = ? WHERE name = ? AND block = ? AND log = ?`,
      )
      .bind(
        ...[next.block, next.log, next.next_block, next.span, next.open, next.nodes, next.names],
        ...[next.read_to, next.groups, next.current_at, next.problem, ...place],
      ),
  ]);
}

/** For each of the new groups the hash of its piece as far as that group. */
async function pieceHashes(
  db: Database,
  name: string,
  had: number,
  full: readonly Uint8Array[],
): Promise<Uint8Array[]> {
  const start = had - (had % PIECE_GROUPS);
  const { results } = await db
    .prepare('SELECT rows FROM groups WHERE name = ? AND number BETWEEN ? AND ? ORDER BY number')
    .bind(name, start, had - 1)
    .all<{ rows: string }>();
  const groups = [...results.map(({ rows }) => fromBase64(rows)), ...full];
  return Promise.all(
    full.map(async (_, i) => {
      const end = had + i - start + 1;
      const first = Math.floor((end - 1) / PIECE_GROUPS) * PIECE_GROUPS;
      return (await piecesOf(groups.slice(first, end)))[0]!;
    }),
  );
}

/** The hashes of the pieces of the first so many groups. */
export async function piecesUpTo(db: Database, name: string, groups: number) {
  const whole = Math.floor(groups / PIECE_GROUPS);
  const [{ results }, last] = await Promise.all([
    db
      .prepare('SELECT hash FROM pieces WHERE name = ? AND number < ? ORDER BY number')
      .bind(name, whole)
      .all<{ hash: string }>(),
    db
      .prepare('SELECT piece FROM groups WHERE name = ? AND number = ?')
      .bind(name, groups - 1)
      .first<{ piece: string }>(),
  ]);
  if (last === null || results.length !== whole) return undefined;
  const hashes = results.map(({ hash }) => fromBase64(hash));
  return groups % PIECE_GROUPS === 0 ? hashes : [...hashes, fromBase64(last.piece)];
}

/**
 * Keeps the relayer's word for as many groups as both have. It only ever goes up. Whether the signature is good is left
 * to the devices, which check it anyway: that alone takes several times the computing a run may do.
 */
async function getSigned(env: ListEnv, chain: Chain, row: ListRow, tools: Tools): Promise<void> {
  if (row.groups <= row.signed_groups) return;
  const name = listName(chain);
  const url = `${env.RELAYER}/v1/list/${chain.id}?groups=${row.groups}`;
  const said = await read(tools.fetch, url).catch(() => undefined);
  const statement = statementOf(said);
  if (statement === undefined) throw new Trouble('the relayer does not answer');
  const { groups, digest, signature } = statement;
  if (groups <= row.signed_groups || groups > row.groups) return;
  const own = await listDigest((await piecesUpTo(env.LISTS, name, groups)) ?? []);
  if (digest !== `0x${hexOf(own)}`) throw new Trouble('the relayer has a different list');
  await env.LISTS.prepare(
    `UPDATE lists SET signed_groups = ?, digest = ?, signature = ?, problem = NULL
     WHERE name = ? AND signed_groups < ?`,
  )
    .bind(groups, digest, signature, name, groups)
    .run();
}

const hexOf = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function statementOf(said: unknown) {
  if (typeof said !== 'object' || said === null) return undefined;
  const { groups, digest, signature } = said as Record<string, unknown>;
  const isHex = (v: unknown, bytes: number): v is `0x${string}` =>
    typeof v === 'string' && v.length === 2 + 2 * bytes && /^0x[0-9a-f]+$/.test(v);
  if (!Number.isSafeInteger(groups) || !isHex(digest, 32) || !isHex(signature, 65))
    return undefined;
  return { groups: groups as number, digest, signature };
}
