/** The parts of Cloudflare's runtime this Worker uses. */
export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<Written>;
}
export interface Written {
  meta: { changes: number; size_after: number };
}
export interface Database {
  prepare(sql: string): Statement;
  /** One transaction: a statement that fails undoes the ones before it. */
  batch(statements: Statement[]): Promise<Written[]>;
}
export interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
export interface Context {
  waitUntil(promise: Promise<unknown>): void;
}

/** A node that searches logs. */
export interface Reader {
  url: string;
  /** Blocks it searches in one request for one contract. */
  mostBlocks: number;
  /** Set where it has no logs that lie more blocks back than this. */
  reach?: number;
}
/** A node that is asked about single transactions. */
export interface Checker {
  url: string;
  /** Transactions it returns in one request, where that is less than a run may take in. */
  takes?: number;
}

/** A pool whose list is kept. */
export interface Chain {
  id: number;
  /** Raised to make the list anew under another name. */
  edition: number;
  pool: `0x${string}`;
  /** It pays out one-time addresses, which the list names too. */
  forwarder: `0x${string}`;
  firstBlock: number;
  /** Where the logs are read. The next one is asked only when those before it fail. */
  readers: readonly Reader[];
  /** One of them, and not the node that was read, has to tell the same. The next is asked when those before it fail. */
  checkers: readonly Checker[];
  /** Blocks after which nothing on the chain changes any more. */
  settledAfter: number;
  /** Set where no free node searches old logs for a device either: then the list also says which transactions they are. */
  names?: boolean;
}

export interface ListEnv {
  LISTS: Database;
  /** The relayer that builds the list as well, and signs for it. */
  RELAYER: string;
  /** Taken in by one run for all pools. The free plan allows it ten milliseconds of computing. */
  MOST_TRANSACTIONS: number;
}

export interface SaveEnv {
  /** The same saves in two regions, so that losing one place loses none of them. */
  SAVES: Database;
  SAVES_TOO: Database;
  /** Computing asked for to write the smallest save, in leading zero bits. */
  WORK_BITS: number;
  /** A database longer than this takes no new saves. */
  MOST_BYTES: number;
}

export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8_192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8_192));
  return btoa(text);
}

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
