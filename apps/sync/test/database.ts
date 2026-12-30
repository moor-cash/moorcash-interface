import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import type { Database, Statement } from '../src/platform';

/** D1's own engine, SQLite, behind the few D1 calls the Worker makes. */
export function testDatabase(schema: 'lists' | 'saves'): Database & { sql: DatabaseSync } {
  const file = new URL(`../migrations/${schema}/0001_${schema}.sql`, import.meta.url);
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(file, 'utf8'));
  const size = () => Number(sql.prepare('PRAGMA page_count').get()!.page_count) * 4_096;
  type Bound = Statement & { runNow: () => { meta: { changes: number; size_after: number } } };
  const prepare = (query: string, values: (string | number | null)[] = []): Bound => ({
    bind: (...next) => prepare(query, next),
    first: <T>() => Promise.resolve((sql.prepare(query).get(...values) ?? null) as T | null),
    all: <T>() => Promise.resolve({ results: sql.prepare(query).all(...values) as T[] }),
    run: () => Promise.resolve().then(() => prepare(query, values).runNow()),
    runNow: () => {
      const changes = Number(sql.prepare(query).run(...values).changes);
      return { meta: { changes, size_after: size() } };
    },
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
