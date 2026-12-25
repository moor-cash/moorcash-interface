import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import type { Database, Statement } from '../src/store';

const MIGRATIONS = new URL('../migrations/', import.meta.url);
const SCHEMA = readdirSync(MIGRATIONS)
  .sort()
  .map((file) => readFileSync(new URL(file, MIGRATIONS), 'utf8'))
  .join('\n');

/** D1's own engine, SQLite, behind the few D1 calls the Worker makes. */
export function testDatabase(): Database {
  const sql = new DatabaseSync(':memory:');
  sql.exec(SCHEMA);
  type Bound = Statement & { runNow: () => void };
  const prepare = (query: string, values: (string | number)[] = []): Bound => ({
    bind: (...next) => prepare(query, next),
    all: <T>() => Promise.resolve({ results: sql.prepare(query).all(...values) as T[] }),
    runNow: () => void sql.prepare(query).run(...values),
  });
  return {
    prepare,
    batch: (statements) => {
      sql.exec('BEGIN');
      for (const statement of statements) (statement as Bound).runNow();
      sql.exec('COMMIT');
      return Promise.resolve();
    },
  };
}
