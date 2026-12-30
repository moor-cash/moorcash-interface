import {
  SAVE_NONCE_BYTES,
  SAVE_SIZES,
  SAVE_TOKEN_BYTES,
  checkSaveWork,
  saveWorkBits,
  saveWorkFor,
} from '@moor/shielded/save-work';

import { fromBase64, toBase64 } from './platform';
import type { Context, Database, SaveEnv } from './platform';
import { Refused } from './refused';

const DAY_MS = 86_400_000;
/** How closely the last use of a save is known: enough to clear out by, and no diary. */
const USE_DAYS = 30;
const YEAR_DAYS = 365;
/** Most accounts fit in this. Longer saves get half of the room, so nobody fills all of it with a few of them. */
const USUAL_SAVE = 16 * 1_024;
/** Cleared out by one run. */
const MOST_CLEARED = 500;

const dayOf = (now: number) => Math.floor(now / DAY_MS);
const placesOf = ({ SAVES, SAVES_TOO }: SaveEnv) => [SAVES, SAVES_TOO];

/** Undefined when no place has it. When one that may have it does not answer, that is said instead. */
export async function openSave(
  env: SaveEnv,
  ctx: Context,
  id: string,
  now: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new Refused('invalid');
  const looked = placesOf(env).map(async (db) => {
    const row = await db
      .prepare('SELECT sealed, used FROM saves WHERE id = ?')
      .bind(id)
      .first<{ sealed: string; used: number }>();
    if (row && row.used <= dayOf(now) - USE_DAYS)
      ctx.waitUntil(
        db
          .prepare('UPDATE saves SET used = ? WHERE id = ?')
          .bind(dayOf(now), id)
          .run()
          .catch(() => undefined),
      );
    return row;
  });
  // The first place that has it answers; the other may be on the far side of the world.
  const found = await Promise.any(
    looked.map((look) => look.then((row) => row ?? Promise.reject(new Error('none')))),
  ).catch(() => undefined);
  if (found) return fromBase64(found.sealed);
  const each = await Promise.allSettled(looked);
  if (each.some(({ status }) => status === 'rejected')) throw new Refused('failed');
  return undefined;
}

/** `body` is the token, the work's nonce and the sealed save. One place that takes it is enough. */
export async function putSave(env: SaveEnv, body: Uint8Array, now: number): Promise<void> {
  const token = body.subarray(0, SAVE_TOKEN_BYTES);
  const nonce = body.subarray(SAVE_TOKEN_BYTES, SAVE_TOKEN_BYTES + SAVE_NONCE_BYTES);
  const sealed = body.subarray(SAVE_TOKEN_BYTES + SAVE_NONCE_BYTES);
  if (!SAVE_SIZES.includes(sealed.length)) throw new Refused('invalid');
  const bits = saveWorkBits(sealed.length, env.WORK_BITS);
  if (!checkSaveWork(await saveWorkFor(token, sealed), bits, nonce)) throw new Refused('work');

  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', token.slice()));
  const id = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  const text = toBase64(sealed);
  const room = sealed.length > USUAL_SAVE ? env.MOST_BYTES / 2 : env.MOST_BYTES;
  const each = await Promise.allSettled(
    placesOf(env).map((db) => write(db, id, text, dayOf(now), room)),
  );
  if (each.some((result) => result.status === 'fulfilled' && result.value)) return;
  throw new Refused(each.some(({ status }) => status === 'fulfilled') ? 'full' : 'failed');
}

/** False when it takes more room than before and there is none. */
async function write(db: Database, id: string, sealed: string, used: number, most: number) {
  const { meta } = await db
    .prepare('UPDATE saves SET sealed = ?, used = ? WHERE id = ? AND length(sealed) >= ?')
    .bind(sealed, used, id, sealed.length)
    .run();
  if (meta.changes > 0) return true;
  if (meta.size_after > most) return false;
  await db
    .prepare(
      `INSERT INTO saves (id, sealed, used) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed, used = excluded.used`,
    )
    .bind(id, sealed, used)
    .run();
  return true;
}

/** Removes some of the saves nobody opened or wrote for a year. */
export async function clearOut(env: SaveEnv, now: number): Promise<void> {
  await Promise.allSettled(
    placesOf(env).map((db) =>
      db
        .prepare('DELETE FROM saves WHERE id IN (SELECT id FROM saves WHERE used < ? LIMIT ?)')
        .bind(dayOf(now) - YEAR_DAYS, MOST_CLEARED)
        .run(),
    ),
  );
}
