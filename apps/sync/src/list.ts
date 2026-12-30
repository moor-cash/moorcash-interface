import type { PoolEvent } from '@moor/shielded';
import { GroupBuilder, PIECE_GROUPS, listDigest, piecesOf } from '@moor/shielded/pool-list';

import { EVENTS, eventOf } from './logs';
import type { RawLog } from './logs';
import { ask, read } from './node';
import type { Call } from './node';
import { fromBase64, toBase64 } from './platform';
import type { Chain, Database, ListEnv } from './platform';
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
  groups: number;
  signed_groups: number;
  digest: string | null;
  signature: string | null;
  current_at: number | null;
  problem: string | null;
}

export const listName = ({ id, edition }: Pick<Chain, 'id' | 'edition'>) => `${id}.${edition}`;

/**
 * Takes in the next few transactions of a pool, once a second node has told each the same, and asks the relayer to sign
 * for what is full. Everything is written at once at the end, so a run that is cut short did nothing, and of two that
 * overlap one does.
 */
export async function extend(env: ListEnv, chain: Chain, tools: Tools): Promise<void> {
  const { LISTS: db } = env;
  const name = listName(chain);
  await db
    .prepare(
      `INSERT INTO lists (name, block, log, next_block, span, open, nodes)
       VALUES (?, 0, 0, ?, ?, '', '') ON CONFLICT DO NOTHING`,
    )
    .bind(name, chain.firstBlock, chain.mostBlocks)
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
  try {
    groups = await grow(env, chain, row, tools);
  } catch (e) {
    if (!(e instanceof Trouble)) throw e;
    // Something in the blocks before may have been left out, so they are read once more.
    const again = e instanceof Gap ? row.block || chain.firstBlock : row.next_block;
    const span = e instanceof TooMuch ? Math.max(1, Math.floor(row.span / 2)) : row.span;
    await db
      .prepare('UPDATE lists SET next_block = ?, span = ? WHERE name = ? AND block = ? AND log = ?')
      .bind(again, span, name, row.block, row.log)
      .run();
    await told(e.message);
    return;
  }
  try {
    await getSigned(env, chain, { ...row, groups }, tools);
  } catch (e) {
    if (!(e instanceof Trouble)) throw e;
    await told(e.message);
  }
}

/** The log does not go on where the list ends. */
class Gap extends Trouble {}

async function grow(env: ListEnv, chain: Chain, row: ListRow, tools: Tools): Promise<number> {
  const [latest] = await ask(tools.fetch, chain.node, [['eth_blockNumber', []]]);
  const settled = Number(latest) - chain.settledAfter;
  const from = row.next_block;
  const to = Math.min(settled, from + row.span - 1);
  if (!(to >= from)) return row.groups;

  const isNew = (log: RawLog) => {
    const block = Number(log.blockNumber);
    return block > row.block || (block === row.block && Number(log.logIndex) > row.log);
  };
  const logs = (await logsOf(chain, from, to, tools)).filter(isNew).sort(byPlace);
  const taken = firstOf(logs, env.MOST_TRANSACTIONS);
  await confirm(chain, taken, tools);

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
      : done && to - from + 1 < chain.mostBlocks
        ? from
        : to + 1,
    span: cut
      ? Math.max(1, 2 * (Number(last!.blockNumber) - from + 1))
      : Math.min(chain.mostBlocks, 2 * row.span),
    open: toBase64(builder.open),
    nodes: toBase64(hasher.nodes),
    groups: row.groups + full.length,
    current_at: done ? Math.floor(tools.now / 1_000) : row.current_at,
  };
  await write(env.LISTS, listName(chain), row, next, full, roots);
  return next.groups;
}

const commitmentOf = (event: PoolEvent) => ('commitment' in event ? [event.commitment] : []);

const byPlace = (a: RawLog, b: RawLog) =>
  Number(a.blockNumber) - Number(b.blockNumber) || Number(a.logIndex) - Number(b.logIndex);

/**
 * One request for each contract: nodes search far more blocks for one than for two. The payouts are asked for in two
 * ways, since no leaf would tell of one that a node left out, and the relayer's list would differ from then on.
 */
async function logsOf(chain: Chain, from: number, to: number, tools: Tools): Promise<RawLog[]> {
  const range = { fromBlock: hex(from), toBlock: hex(to) };
  const search = async (filter: object) => {
    const [logs] = await ask(tools.fetch, chain.node, [['eth_getLogs', [{ ...filter, ...range }]]]);
    return logs as RawLog[];
  };
  const { pool, forwarder: address } = chain;
  const [moves, passed, payouts] = await Promise.all([
    search({ address: pool }),
    search({ address }),
    search({ address, topics: [PAYOUTS] }),
  ]);
  if (wordsOf(passed.filter(({ topics }) => PAYOUTS.includes(topics[0]!))) !== wordsOf(payouts))
    throw new Trouble('the node gave two answers');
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

/** Throws unless the second node has every one of these transactions, with the same logs. */
async function confirm(chain: Chain, logs: readonly RawLog[], tools: Tools): Promise<void> {
  const own = [chain.pool, chain.forwarder].map((address) => address.toLowerCase());
  const told = new Map<string, RawLog[]>();
  for (const log of logs)
    told.set(log.transactionHash, [...(told.get(log.transactionHash) ?? []), log]);
  if (told.size === 0) return;
  const hashes = [...told.keys()];
  const receipts = (await ask(
    tools.fetch,
    chain.second,
    hashes.map((hash): Call => ['eth_getTransactionReceipt', [hash]]),
  )) as ({ logs: RawLog[] } | null)[];
  if (receipts.includes(null)) throw new Trouble('the second node lacks a transaction');
  receipts.forEach((receipt, i) => {
    const theirs = receipt!.logs.filter((log) => own.includes(log.address.toLowerCase()));
    if (wordsOf(theirs) !== wordsOf(told.get(hashes[i]!)!))
      throw new Trouble('two nodes tell a transaction differently');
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
  next: Omit<ListRow, 'signed_groups' | 'digest' | 'signature' | 'problem'>,
  full: readonly Uint8Array[],
  roots: readonly Uint8Array[],
): Promise<void> {
  // Each of these does something only while the list is still as this run found it.
  const still = 'EXISTS (SELECT 1 FROM lists WHERE name = ? AND block = ? AND log = ?)';
  const place = [name, was.block, was.log];
  const pieces = full.length > 0 ? await pieceHashes(db, name, was.groups, full) : [];
  const added = full.flatMap((rows, i) => {
    const number = was.groups + i;
    const piece = toBase64(pieces[i]!);
    const group = db
      .prepare(
        `INSERT INTO groups (name, number, root, piece, rows) SELECT ?, ?, ?, ?, ? WHERE ${still}`,
      )
      .bind(name, number, toBase64(roots[i]!), piece, toBase64(rows), ...place);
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
        `UPDATE lists SET block = ?, log = ?, next_block = ?, span = ?, open = ?, nodes = ?, groups = ?,
         current_at = ?, problem = NULL WHERE name = ? AND block = ? AND log = ?`,
      )
      .bind(
        ...[next.block, next.log, next.next_block, next.span, next.open, next.nodes, next.groups],
        ...[next.current_at, ...place],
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
