import { describe, expect, it, vi } from 'vitest';
import type { PreparedTransaction } from '@moor/shielded';
import { UnsettledError, payOnce } from '../src/private/payOnce';

const MINUTE = 60_000;
const spending = (...notes: bigint[]) =>
  ({ spends: notes.map((nullifier) => ({ nullifier })) }) as unknown as PreparedTransaction;

function setup() {
  const landed = new Set<PreparedTransaction>();
  const release = vi.fn();
  const clock = { now: 0 };
  const once = payOnce({
    hasLanded: (tx) => Promise.resolve(landed.has(tx)),
    release,
    now: () => clock.now,
  });
  const lose = (tx: PreparedTransaction) =>
    once.run('rent', (own) => {
      once.handOver(own(tx), 10 * MINUTE);
      return Promise.reject(new UnsettledError('lost', tx));
    });
  const pay = (tx: PreparedTransaction) => once.run('rent', (own) => Promise.resolve(own(tx)));
  return { landed, release, clock, once, lose, pay };
}

describe('a payment tried again', () => {
  it('frees the notes of the first try, and goes when it spends one of them', async () => {
    const { lose, pay, release } = setup();
    const [first, second] = [spending(1n, 2n), spending(2n, 3n)];
    await expect(lose(first)).rejects.toThrow('lost');
    expect(release).toHaveBeenCalledWith(first);
    await expect(pay(second)).resolves.toBe(second);
  });

  it('waits when it would spend other notes, until the first can no longer arrive', async () => {
    const { lose, pay, release, clock } = setup();
    await lose(spending(1n)).catch(() => undefined);
    clock.now = 4 * MINUTE;
    const apart = spending(2n);
    await expect(pay(apart)).rejects.toThrow('wait 6 min');
    expect(release).toHaveBeenLastCalledWith(apart);
    clock.now = 10 * MINUTE;
    await expect(pay(apart)).resolves.toBe(apart);
  });

  it('is told of once when the first has arrived', async () => {
    const { lose, pay, landed } = setup();
    const first = spending(1n);
    await lose(first).catch(() => undefined);
    landed.add(first);
    await expect(pay(spending(2n))).rejects.toThrow('went through after all');
    await expect(pay(spending(2n))).resolves.toBeTruthy();
  });

  it('is told of when the first arrives in the middle of the second', async () => {
    const { lose, once, landed } = setup();
    const first = spending(1n);
    await lose(first).catch(() => undefined);
    const second = once.run('rent', (own) => {
      own(spending(1n));
      landed.add(first);
      return Promise.reject(new Error('already spent'));
    });
    await expect(second).rejects.toThrow('went through after all');
  });

  it('leaves another payment alone, and one that never left this page', async () => {
    const { lose, pay, once } = setup();
    await lose(spending(1n)).catch(() => undefined);
    await expect(
      once.run('gift', (own) => Promise.resolve(own(spending(2n)))),
    ).resolves.toBeTruthy();
    const kept = setup();
    await kept.once
      .run('rent', (own) => {
        own(spending(1n));
        return Promise.reject(new Error('no in the wallet'));
      })
      .catch(() => undefined);
    await expect(kept.pay(spending(2n))).resolves.toBeTruthy();
    expect(pay).toBeTruthy();
  });
});
