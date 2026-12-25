import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import type { Database, Statement } from '../src/server';

const SCHEMA = readFileSync(new URL('../migrations/0001_names.sql', import.meta.url), 'utf8');

/** D1's own engine, SQLite, behind the few D1 calls the Worker makes. */
export function testDatabase(): Database & { sql: DatabaseSync } {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys = ON');
  sql.exec(SCHEMA);
  type Bound = Statement & { runNow: () => { meta: { changes: number } } };
  const prepare = (query: string, values: (string | number)[] = []): Bound => ({
    bind: (...next) => prepare(query, next),
    first: <T>() => Promise.resolve((sql.prepare(query).get(...values) ?? null) as T | null),
    all: <T>() => Promise.resolve({ results: sql.prepare(query).all(...values) as T[] }),
    run: () => Promise.resolve().then(() => prepare(query, values).runNow()),
    runNow: () => ({ meta: { changes: Number(sql.prepare(query).run(...values).changes) } }),
  });
  return {
    sql,
    prepare,
    batch: (statements) =>
      Promise.resolve().then(() => {
        sql.exec('BEGIN');
        try {
          const results = statements.map((statement) => (statement as Bound).runNow());
          sql.exec('COMMIT');
          return results;
        } catch (e) {
          sql.exec('ROLLBACK');
          throw e;
        }
      }),
  };
}
