import type { Part, Result } from './parts';

/** Cloudflare lets a Worker wait for six answers at a time, and no check waits for more than one. */
const AT_ONCE = 6;

/** Between a check that failed and the second try: one lost packet is not an outage. */
const AGAIN_MS = 2_000;

const WORST_FIRST: Result[] = ['down', 'backup', 'up'];

export const worst = (results: Result[]): Result =>
  WORST_FIRST.find((result) => results.includes(result)) ?? 'up';

async function check(part: Part, againMs: number): Promise<Result | null> {
  const once = () => part.check().catch((): Result => 'down');
  const first = await once();
  if (first === 'up') return first;
  await new Promise((resolve) => setTimeout(resolve, againMs));
  const second = await once();
  return first === 'backup' && second !== 'up' ? first : second;
}

/** What each part's check found, in the order of `parts`; null where it could not tell. */
export async function checkAll(parts: Part[], againMs = AGAIN_MS): Promise<(Result | null)[]> {
  const results: (Result | null)[] = [];
  for (let i = 0; i < parts.length; i += AT_ONCE) {
    const batch = parts.slice(i, i + AT_ONCE);
    results.push(...(await Promise.all(batch.map((part) => check(part, againMs)))));
  }
  return results;
}
