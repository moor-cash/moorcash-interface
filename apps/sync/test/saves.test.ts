import { createHash, randomBytes } from 'node:crypto';

import { saveWork, saveWorkBits, saveWorkFor } from '@moor/shielded/save-work';
import { beforeEach, describe, expect, it } from 'vitest';

import type { SaveEnv } from '../src/platform';
import { clearOut, openSave, putSave } from '../src/saves';
import { testDatabase } from './database';

const DAY = 86_400_000;
const NOW = 20_000 * DAY;
const KB = 1_024;

const sealed = (kilobytes = 4) => Uint8Array.from(randomBytes(kilobytes * KB));
const token = () => Uint8Array.from(randomBytes(32));
const idOf = (of: Uint8Array) => createHash('sha256').update(of).digest('hex');

async function request(of: Uint8Array, save: Uint8Array, { bits = 4 } = {}) {
  const job = await saveWorkFor(of, save);
  const nonce = saveWork(job, saveWorkBits(save.length, bits), 0, 1_000_000)!;
  return Uint8Array.from([...of, ...nonce, ...save]);
}

type TestDatabase = ReturnType<typeof testDatabase>;
let env: SaveEnv & { SAVES: TestDatabase; SAVES_TOO: TestDatabase };
let later: Promise<unknown>[];
const ctx = { waitUntil: (p: Promise<unknown>) => void later.push(p) };
beforeEach(() => {
  later = [];
  env = {
    ...{ SAVES: testDatabase('saves'), SAVES_TOO: testDatabase('saves') },
    ...{ WORK_BITS: 4, MOST_BYTES: 50_000_000 },
  };
});
const open = (id: string, now = NOW) => openSave(env, ctx, id, now);
const put = async (of: Uint8Array, save: Uint8Array, now = NOW) =>
  putSave(env, await request(of, save), now);
const broken = () => ({
  prepare: () => {
    throw new Error('down');
  },
  batch: () => Promise.reject(new Error('down')),
});

describe('a save', () => {
  it('comes back to whoever has its id, and is replaced by whoever has its token', async () => {
    const [mine, first, second] = [token(), sealed(), sealed(16)];
    expect(await open(idOf(mine))).toBeUndefined();
    await put(mine, first);
    expect(await open(idOf(mine))).toEqual(first);
    await put(mine, second);
    expect(await open(idOf(mine))).toEqual(second);
    expect(await open(idOf(token()))).toBeUndefined();
    await expect(open(`${idOf(mine)}0`)).rejects.toThrow('invalid');
    await expect(open(idOf(mine).toUpperCase())).rejects.toThrow('invalid');
  });

  it('lies in two places, and one is enough', async () => {
    const [mine, save] = [token(), sealed()];
    await put(mine, save);
    for (const db of ['SAVES', 'SAVES_TOO'] as const) {
      const whole = env[db];
      env[db] = broken() as never;
      expect(await open(idOf(mine))).toEqual(save);
      const next = sealed();
      await put(mine, next);
      env[db] = whole;
    }
    env.SAVES.sql.exec('DELETE FROM saves');
    expect(await open(idOf(mine))).toBeDefined();
    env.SAVES = env.SAVES_TOO = broken() as never;
    // Not the same as having none: the device must not take it for a sign to write a new one.
    await expect(open(idOf(mine))).rejects.toThrow('failed');
    await expect(put(mine, save)).rejects.toThrow('failed');
  });

  it('is refused without the work, more of it for a longer one', async () => {
    const [mine, save] = [token(), sealed()];
    const good = await request(mine, save);
    await expect(putSave({ ...env, WORK_BITS: 60 }, good, NOW)).rejects.toThrow('work');
    // Work for one save is no good for another.
    const other = Uint8Array.from([...good.slice(0, 40), ...sealed()]);
    await expect(putSave({ ...env, WORK_BITS: 24 }, other, NOW)).rejects.toThrow('work');
    expect([4, 16, 64, 256, 1_024].map((kb) => saveWorkBits(kb * KB, 16))).toEqual([
      ...[16, 17, 18, 19, 20],
    ]);
  });

  it('is refused at any other length', async () => {
    for (const length of [0, 10, 40, 40 + 4 * KB - 1, 40 + 4 * KB + 1, 40 + 2_048 * KB])
      await expect(putSave(env, new Uint8Array(length), NOW)).rejects.toThrow('invalid');
  });

  it('that is new finds no room in a full database, and an old one is still replaced', async () => {
    const mine = token();
    await put(mine, sealed());
    env.MOST_BYTES = 1;
    await expect(put(token(), sealed())).rejects.toThrow('full');
    const next = sealed();
    await put(mine, next);
    expect(await open(idOf(mine))).toEqual(next);
  });

  it('longer than most accounts need gets half of the room', async () => {
    await put(token(), sealed(1_024));
    const size = Number(env.SAVES.sql.prepare('PRAGMA page_count').get()!.page_count) * 4_096;
    env.MOST_BYTES = 1.5 * size;
    await expect(put(token(), sealed(64))).rejects.toThrow('full');
    await put(token(), sealed(16));
  });

  it('does not grow in a full database', async () => {
    const mine = token();
    await put(mine, sealed(16));
    env.MOST_BYTES = 1;
    await expect(put(mine, sealed(64))).rejects.toThrow('full');
    const shorter = sealed();
    await put(mine, shorter);
    expect(await open(idOf(mine))).toEqual(shorter);
  });

  it('goes after a year in which nobody opened it', async () => {
    const [opened, left] = [token(), token()];
    await put(opened, sealed());
    await put(left, sealed());
    await open(idOf(opened), NOW + 10 * DAY);
    await Promise.all(later);
    const days = () => env.SAVES.sql.prepare('SELECT DISTINCT used FROM saves').all();
    // It says when it was used to within a month only.
    expect(days()).toEqual([{ used: 20_000 }]);
    await open(idOf(opened), NOW + 200 * DAY);
    await Promise.all(later);
    await clearOut(env, NOW + 365 * DAY);
    expect(await open(idOf(left))).toBeDefined();
    await clearOut(env, NOW + 366 * DAY);
    expect(await open(idOf(left))).toBeUndefined();
    expect(await open(idOf(opened))).toBeDefined();
  });
});
