import { afterEach, describe, expect, it, vi } from 'vitest';

import { unanswered } from '../src/lib/keepAsking';
import { readPoolList } from '../src/private/listedSource';
import { HistoryError } from '@moor/shielded';

afterEach(() => vi.unstubAllGlobals());

describe('the list of a pool’s transactions', () => {
  const URL = 'https://list.example/bnb';

  it('is asked for without telling who asks', async () => {
    const bytes = new Uint8Array(4 + 40);
    new DataView(bytes.buffer).setUint32(0, 900);
    new DataView(bytes.buffer).setUint32(4, 800);
    new DataView(bytes.buffer).setUint32(8, 5);
    const fetching = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(new Response(bytes)),
    );
    vi.stubGlobal('fetch', fetching);
    expect(await readPoolList(URL)).toEqual({
      to: 900,
      transactions: [{ block: 800, leaves: 5, hash: `0x${'00'.repeat(32)}` }],
    });
    expect(fetching).toHaveBeenCalledTimes(1);
    const [url, init] = fetching.mock.calls[0]!;
    expect(url).toBe(URL);
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('is no list when the server says it has none', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('Nothing yet.', { status: 503 })));
    await expect(readPoolList(URL)).rejects.toThrow('503');
  });

  it('counts as silence when it cannot be read, so the app asks again', () => {
    expect(unanswered(new HistoryError('no node returned the old transactions'))).toBe(true);
  });
});
