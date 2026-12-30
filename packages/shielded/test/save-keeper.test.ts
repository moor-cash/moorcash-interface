import { beforeEach, describe, expect, it } from 'vitest';

import { saveKeeper } from '../src/index';
import type { AccountSave, ScanState } from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import { checkSaveWork, saveWorkBits, saveWorkFor } from '../src/save-work';

const TOKEN = new Uint8Array(32).fill(7);
const ID = 'ab'.repeat(32);
const LEAST_BITS = 6;

/** A state that is known up to so many groups. */
const upTo = (groups: number): ScanState => ({
  ...{ nextBlock: 0n, known: groups * GROUP_LEAVES, tree: [], notes: [], sent: [] },
  ...{ swaps: [], transfers: [], withdrawals: [] },
});

/** Seals by writing the number of groups down, and is too long for the server above 1,000. */
const save: AccountSave = {
  token: TOKEN,
  id: () => Promise.resolve(ID),
  seal: (state) => {
    const groups = state.known! / GROUP_LEAVES;
    if (groups > 1_000) return Promise.resolve(undefined);
    const sealed = new Uint8Array(4_096);
    new DataView(sealed.buffer).setUint32(0, groups);
    return Promise.resolve(sealed);
  },
  open: (sealed) => {
    const groups = new DataView(sealed.buffer, sealed.byteOffset).getUint32(0);
    return Promise.resolve(groups === 0 ? undefined : upTo(groups));
  },
};

let there: Uint8Array | undefined;
let asked: string[];
let answer: (() => Response) | undefined;
let noted: number | undefined;
let now: number;
const memory = {
  loadSaved: () => Promise.resolve(noted),
  saveSaved: (leaves: number) => {
    noted = leaves;
    return Promise.resolve();
  },
};

const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = input as string;
  asked.push(new URL(url).pathname);
  expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
  if (answer) return answer();
  if (url.endsWith('/open')) {
    expect(init!.body).toBe(ID);
    // A page may send this without asking the server first, which saves a round trip.
    expect(new Headers(init!.headers).get('content-type')).toBe('text/plain');
    return there ? new Response(there.slice()) : Response.json({}, { status: 404 });
  }
  const body = init!.body as Uint8Array;
  const [token, nonce, sealed] = [body.slice(0, 32), body.slice(32, 40), body.slice(40)];
  expect(token).toEqual(TOKEN);
  const bits = saveWorkBits(sealed.length, LEAST_BITS);
  expect(checkSaveWork(await saveWorkFor(token, sealed), bits, nonce)).toBe(true);
  there = sealed;
  return new Response(null, { status: 204 });
};
const keeper = () =>
  saveKeeper('https://sync.test', save, memory, {
    ...{ fetch: fetcher, leastBits: LEAST_BITS, now: () => now },
  });
const kept = () => there && new DataView(there.buffer, there.byteOffset).getUint32(0);
const after = (own: ReturnType<typeof keeper>, groups: number) =>
  own.keep(groups * GROUP_LEAVES, () => Promise.resolve(upTo(groups)));

beforeEach(() => {
  there = answer = noted = undefined;
  asked = [];
  now = 0;
});

describe('an account’s save', () => {
  it('is written once the pool is worth it, and again each sixteen groups', async () => {
    const own = keeper();
    // There is nothing, which is another answer than something that does not open.
    expect(await own.saved()).toBeNull();
    await after(own, 9);
    expect(kept()).toBeUndefined();
    await after(own, 10);
    expect(kept()).toBe(10);
    for (const groups of [11, 25]) await after(own, groups);
    expect(kept()).toBe(10);
    await after(own, 26);
    expect(kept()).toBe(26);
    // The next visit knows how far it got without asking.
    asked = [];
    await after(keeper(), 41);
    expect(asked).toEqual([]);
    await after(keeper(), 42);
    expect(kept()).toBe(42);
  });

  it('is not written while another node has yet to confirm what is in it', async () => {
    const waiting = { transaction: '0x01', block: 1n, story: '0x02' } as const;
    await keeper().keep(12 * GROUP_LEAVES, () =>
      Promise.resolve({ ...upTo(12), unconfirmed: [waiting] }),
    );
    expect(there).toBeUndefined();
    await keeper().keep(12 * GROUP_LEAVES, () => Promise.resolve({ ...upTo(12), unconfirmed: [] }));
    expect(there).toBeDefined();
  });

  it('is not written while the account has yet to be looked for in a part of the pool', async () => {
    const unread = 10 * GROUP_LEAVES;
    await keeper().keep(12 * GROUP_LEAVES, () => Promise.resolve({ ...upTo(12), unread }));
    expect(there).toBeUndefined();
  });

  it('that another device wrote is gone on from, not written again', async () => {
    there = await save.seal(upTo(30));
    const own = keeper();
    expect(await own.saved()).toEqual(upTo(30));
    await after(own, 45);
    expect(kept()).toBe(30);
    await after(own, 46);
    expect(kept()).toBe(46);
  });

  it('is looked for before the first is written, by a device that had no use for it', async () => {
    there = await save.seal(upTo(30));
    await after(keeper(), 40);
    expect(kept()).toBe(30);
    expect(asked).toEqual(['/v1/saves/open']);
  });

  it('is asked for a second time when the first answer does not come', async () => {
    const other = keeper();
    await other.keep(16 * GROUP_LEAVES, () => Promise.resolve(upTo(16)));
    const failures = [
      () => new Response('', { status: 503 }),
      () => {
        throw new TypeError('Failed to fetch');
      },
      () =>
        new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError('cut')) })),
    ];
    for (const failure of failures) {
      asked = [];
      answer = () => {
        answer = undefined;
        return failure();
      };
      expect((await keeper().saved())?.known).toBe(16 * GROUP_LEAVES);
      expect(asked).toEqual(['/v1/saves/open', '/v1/saves/open']);
    }
    answer = () => new Response('', { status: 503 });
    asked = [];
    await expect(keeper().saved()).rejects.toThrow('503');
    expect(asked).toHaveLength(2);
  });

  it('is written anew when what is there does not open', async () => {
    there = new Uint8Array(4_096);
    const own = keeper();
    expect(await own.saved()).toBeUndefined();
    await after(own, 12);
    expect(kept()).toBe(12);
  });

  it('waits a while after a server that does not take it', async () => {
    const own = keeper();
    answer = () => new Response('', { status: 507 });
    await expect(own.saved()).rejects.toThrow('507');
    await after(own, 12);
    const times = asked.length;
    await after(own, 12);
    expect(asked.length).toBe(times);
    answer = undefined;
    now += 11 * 60_000;
    await after(own, 12);
    expect(kept()).toBe(12);
  });

  it('is written by one at a time, and not at all when it is too long', async () => {
    const own = keeper();
    await Promise.all([after(own, 12), after(own, 12), after(own, 12)]);
    expect(asked).toEqual(['/v1/saves/open', '/v1/saves']);
    await after(own, 1_001);
    expect(kept()).toBe(12);
    asked = [];
    await after(own, 1_001);
    expect(asked).toEqual([]);
  });
});
