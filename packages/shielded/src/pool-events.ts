import type { PoolEvent, PoolEventSource } from './scanner';

/** Requests for logs that wait for an answer at the same time. */
export const PAGES_AT_ONCE = 4;

export const inLogOrder = (events: readonly PoolEvent[]): PoolEvent[] =>
  [...events].sort((a, b) =>
    a.blockNumber === b.blockNumber
      ? a.logIndex - b.logIndex
      : a.blockNumber < b.blockNumber
        ? -1
        : 1,
  );

/** The events of a stretch of blocks, in requests the node takes, some at a time. */
export async function eventsBetween(
  source: Pick<PoolEventSource, 'events'>,
  from: bigint,
  to: bigint,
  pageSize: bigint,
): Promise<PoolEvent[]> {
  const events: PoolEvent[] = [];
  for (let next = from; next <= to;) {
    const pages: Promise<PoolEvent[]>[] = [];
    for (; next <= to && pages.length < PAGES_AT_ONCE; next += pageSize) {
      const end = next + pageSize - 1n;
      pages.push(source.events(next, end < to ? end : to));
    }
    for (const page of await Promise.all(pages)) for (const event of page) events.push(event);
  }
  return events;
}

/** The results of some work in its order, with so much of it going on at a time. */
export async function* inOrder<T>(
  work: Iterable<() => Promise<T>>,
  atOnce: number,
): AsyncGenerator<T> {
  const started: Promise<T>[] = [];
  for (const start of work) {
    const next = start();
    // It is awaited in its turn, or not at all when an earlier one fails first.
    next.catch(() => undefined);
    started.push(next);
    if (started.length >= atOnce) yield await started.shift()!;
  }
  for (const next of started) yield await next;
}
