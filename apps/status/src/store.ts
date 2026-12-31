import { MINUTE, record, type History } from './history';
import { CHECKED, PARTS, type Result } from './parts';

/** The parts of Cloudflare's D1 this Worker uses. */
export interface Statement {
  bind(...values: (string | number)[]): Statement;
  all<T>(): Promise<{ results: T[] }>;
}
export interface Database {
  prepare(sql: string): Statement;
  /** One transaction: a statement that fails undoes the ones before it. */
  batch(statements: Statement[]): Promise<unknown>;
}

export interface Incident {
  id: number;
  part: string;
  started: number;
  ended: number | null;
}

export interface Records {
  histories: ReadonlyMap<string, History>;
  /** Those of the parts the page shows, newest first. */
  incidents: Incident[];
}

const INCIDENTS_SHOWN = 5;

/** A part that goes down again this soon is still in the same incident. */
const SAME_INCIDENT_MS = 10 * MINUTE;

/** An outage nobody was told of is no news this long after its end. */
const STALE_MS = 60 * MINUTE;

async function loadHistories(db: Database) {
  const { results } = await db
    .prepare('SELECT part, history FROM parts')
    .all<{ part: string; history: string }>();
  return new Map(results.map((row) => [row.part, JSON.parse(row.history) as History]));
}

export async function load(db: Database): Promise<Records> {
  const { results } = await db
    .prepare(
      `SELECT id, part, started, ended FROM incidents WHERE part IN (${PARTS.map(() => '?').join()}) ORDER BY started DESC, id DESC LIMIT ?`,
    )
    .bind(...PARTS.map(({ id }) => id), INCIDENTS_SHOWN)
    .all<Incident>();
  return { histories: await loadHistories(db), incidents: results };
}

const opened = (db: Database, part: string, at: number) => [
  db
    .prepare(
      'UPDATE incidents SET ended = NULL WHERE id = (SELECT id FROM incidents WHERE part = ? AND ended >= ? ORDER BY ended DESC LIMIT 1)',
    )
    .bind(part, at - SAME_INCIDENT_MS),
  db
    .prepare(
      'INSERT INTO incidents (part, started) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM incidents WHERE part = ? AND ended IS NULL)',
    )
    .bind(part, at, part),
];

const closed = (db: Database, part: string, at: number) =>
  db.prepare('UPDATE incidents SET ended = ? WHERE part = ? AND ended IS NULL').bind(at, part);

/** Adds one round of checks, with `results` in the order of `CHECKED`. A part whose check could not tell stays as it was. */
export async function save(db: Database, results: (Result | null)[], at: number): Promise<void> {
  const before = await loadHistories(db);
  const statements = CHECKED.flatMap(({ id }, i) => {
    const result = results[i] ?? null;
    if (result === null) return [];
    const old = before.get(id) ?? null;
    const now = record(old, result, at);
    return [
      db
        .prepare(
          'INSERT INTO parts (part, history) VALUES (?, ?) ON CONFLICT (part) DO UPDATE SET history = excluded.history',
        )
        .bind(id, JSON.stringify(now)),
      ...(now.state === 'down' && old?.state !== 'down' ? opened(db, id, now.since) : []),
      ...(now.state !== 'down' && old?.state === 'down' ? [closed(db, id, now.since)] : []),
    ];
  });
  if (statements.length > 0) await db.batch(statements);
}

/** Incidents that are not as the owner was last told, oldest first. */
export async function untold(db: Database, at: number): Promise<Incident[]> {
  const { results } = await db
    .prepare(
      "SELECT id, part, started, ended FROM incidents WHERE (ended IS NULL AND told IS NOT 'down') OR (ended IS NOT NULL AND told IS NOT 'up' AND (told = 'down' OR ended >= ?)) ORDER BY started, id",
    )
    .bind(at - STALE_MS)
    .all<Incident>();
  return results;
}

export async function markTold(db: Database, incidents: Incident[]): Promise<void> {
  await db.batch(
    incidents.map(({ id, ended }) =>
      db
        .prepare('UPDATE incidents SET told = ? WHERE id = ?')
        .bind(ended === null ? 'down' : 'up', id),
    ),
  );
}
