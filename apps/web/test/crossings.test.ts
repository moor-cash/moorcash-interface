import type { NotedCrossing } from '@moor/shielded';
import { pad, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { crossings } from '../src/private/crossings';
import type { CrossingEngine, CrossingSwap } from '../src/private/crossings';
import type { Handed } from '../src/private/lastSteps';
import { NotPossibleError } from '../src/private/refusals';
import { Chain, NATIVE, USDC, account } from './fakeCrossings';

let [base, bnb] = [new Chain('base', 8453), new Chain('bnb', 56)];
/** What the bridge does with the money of the next crossing. */
let bridge: (salt: Hex, receiver: Hex) => void;
let count = 0;
const notes: string[] = [];
const kept = vi.fn();

const leave: CrossingEngine['leave'] = ({ amount, to }) => {
  const salt = pad(`0x${(++count + 0x1000).toString(16)}`);
  const crossing: NotedCrossing = {
    ...{ contract: '0x00000000000000000000000000000000000000Ac', toChain: to.chain },
    ...{ takeToken: to.take, receiver: to.receiver ?? zeroHash, salt },
  };
  base.noted.push({ crossing, token: USDC, amount, time: Math.floor(Date.now() / 1_000) });
  base.used.add(account(salt, 'departure'));
  bridge(salt, to.receiver ?? account(salt, 'arrival'));
  const done = { txHash: `0x${'2'.repeat(64)}`, relayer: null, proofSeconds: 1, proofs: 1 };
  return Promise.resolve({
    ...done,
    crossing,
    arrives: 100n,
    least: 95n,
    seconds: 1,
    ...(ends && { ends: async () => (await receipt(), ends!) }),
  });
};
/** What the chain said of the order, and with whom its first transaction went. */
let ends: Handed | undefined;
let receipt: () => Promise<void>;
const all = () => [base.engine(leave), bnb.engine()];
/** Long enough on a busy computer; the tests of what takes longer than anyone waits make it short. */
const timing = { waitMs: 5_000, pollMs: 2, graceMs: 15_000 };
const engine = () => crossings({ engines: all, ...timing });
const swap = (more: Partial<CrossingSwap> = {}) =>
  engine().swap(
    {
      ...{ from: 'base', to: 'bnb', token: 'USDC', amount: 100n, take: USDC, slippage: 0.005 },
      ...more,
    } as CrossingSwap,
    (note) => notes.push(note),
    null,
    kept,
  );

beforeEach(() => {
  [base, bnb] = [new Chain('base', 8453), new Chain('bnb', 56)];
  bridge = (_, receiver) => setTimeout(() => bnb.give(receiver, USDC, 97n), 6);
  notes.length = 0;
  kept.mockReset();
  Object.assign(timing, { waitMs: 5_000, graceMs: 15_000 });
  [ends, receipt] = [undefined, () => Promise.resolve()];
});

describe('a swap to another chain', () => {
  it('ends in the private balance there', async () => {
    const done = await swap();
    expect(done).toMatchObject({ state: 'arrived', amount: 96n });
    expect(notes[0]).toBe('Crossing to BNB Chain');
    expect(bnb.balance).toEqual([[USDC, 96n]]);
    expect(await engine().open()).toEqual([]);
  });

  it('is seen to arrive as a coin that the chain it left does not know', async () => {
    const far = pad('0xfa');
    base.foreign.add(far);
    timing.waitMs = 300;
    bridge = (_, receiver) => setTimeout(() => bnb.give(receiver, far, 97n), 6);
    expect(await swap({ take: far })).toMatchObject({ state: 'arrived', amount: 96n });
  });

  it('is not finished by a stranger’s dust', async () => {
    bridge = (_, receiver) => {
      bnb.give(receiver, USDC, 20n);
      setTimeout(() => bnb.give(receiver, USDC, 97n), 10);
    };
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect(bnb.balance).toHaveLength(1);
  });

  it('has not come back because of a little money at the account it left', async () => {
    bridge = (salt, receiver) => {
      base.give(account(salt, 'departure'), NATIVE, 12n);
      setTimeout(() => bnb.give(receiver, USDC, 97n), 20);
    };
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect(notes).not.toContain('Bringing the money back');
    expect([base.balance, bnb.balance]).toEqual([[], [[USDC, 96n]]]);
  });

  it('is found under way by a later visit as well, with a little money at the account it left', async () => {
    timing.waitMs = 10;
    bridge = (salt) => base.give(account(salt, 'departure'), NATIVE, 12n);
    await swap();
    base.age(3_600);
    expect(await engine().open()).toMatchObject([{ state: 'crossing' }]);
    expect(await engine().finish()).toEqual([]);
    // After this long nothing more can come, so what is there is fetched.
    base.age(8 * 24 * 3_600);
    expect(await engine().finish()).toMatchObject([{ end: 'back' }]);
  });

  it('comes back also when nobody says what its coins cost', async () => {
    base.priced = false;
    bridge = (salt) => setTimeout(() => base.give(account(salt, 'departure'), USDC, 20n), 6);
    expect(await swap()).toMatchObject({ state: 'back', amount: 19n });
  });

  it('comes back into the private balance it left when the bridge gives it back', async () => {
    bridge = (salt) => setTimeout(() => base.give(account(salt, 'departure'), USDC, 99n), 6);
    expect(await swap()).toMatchObject({ state: 'back', amount: 98n });
    expect(base.balance).toEqual([[USDC, 98n]]);
    expect(await engine().open()).toEqual([]);
  });

  it('comes back when only its withdrawal was sent', async () => {
    bridge = (salt) => {
      base.used.clear();
      base.give(account(salt, 'departure'), USDC, 99n);
    };
    expect(await swap()).toMatchObject({ state: 'back' });
  });

  it('puts the coin a bridge kept its fee in back as well', async () => {
    bridge = (salt) => {
      base.give(account(salt, 'departure'), USDC, 99n);
      base.give(account(salt, 'departure'), NATIVE, 50n);
    };
    // What is shown is the money itself, not that fee.
    expect(await swap()).toMatchObject({ state: 'back', got: USDC, amount: 98n });
    expect(base.balance).toEqual([
      [NATIVE, 49n],
      [USDC, 98n],
    ]);
  });

  it('comes back without what the bridge added when fetching that costs more', async () => {
    base.tooLittle = 15n;
    bridge = (salt) => {
      base.give(account(salt, 'departure'), USDC, 99n);
      base.give(account(salt, 'departure'), NATIVE, 12n);
    };
    expect(await swap()).toMatchObject({ state: 'back', amount: 98n });
    expect(await engine().open()).toEqual([]);
  });

  it('is left alone by another page while it may still be on its way out', async () => {
    timing.waitMs = 40;
    bridge = () => undefined;
    await swap();
    base.give(account(base.noted[0]!.crossing.salt, 'departure'), USDC, 99n);
    const other = engine();
    expect(await other.finish()).toEqual([]);
    expect(await other.open()).toMatchObject([{ state: 'crossing' }]);
    base.age(200);
    expect(await other.open()).toMatchObject([{ state: 'returned' }]);
    expect(await other.finish()).toMatchObject([{ end: 'back' }]);
  });

  it('is left to go on when it takes longer, and finished later', async () => {
    timing.waitMs = 40;
    let arrive: () => void = () => undefined;
    bridge = (_, receiver) => (arrive = () => bnb.give(receiver, USDC, 97n));
    expect(await swap()).toMatchObject({ state: 'crossing' });
    const [open] = await engine().open();
    expect(open).toMatchObject({ from: 'base', to: 'bnb', state: 'crossing', amount: 100n });
    arrive();
    // As after the browser was closed: nothing is known but what the chains and the notes say.
    const ended = await engine().finish();
    expect(ended).toMatchObject([{ id: open!.id, end: 'arrived', amount: 96n }]);
    expect(await engine().open()).toEqual([]);
    expect(await engine().finish()).toEqual([]);
  });

  it('keeps what nobody can put in yet, and says so', async () => {
    timing.waitMs = 40;
    bridge = (_, receiver) => bnb.give(receiver, USDC, 97n);
    bnb.refuses = new NotPossibleError('The fees are more than what is there');
    expect(await swap()).toMatchObject({ state: 'crossing' });
    expect(await engine().open()).toMatchObject([{ state: 'arrived' }]);
    expect(await engine().finish()).toEqual([]);
    bnb.refuses = null;
    expect(await engine().finish()).toHaveLength(1);
  });

  it('claims nothing while a node is silent', async () => {
    timing.waitMs = 40;
    bnb.silent = true;
    expect(await swap()).toMatchObject({ state: 'crossing' });
    await expect(engine().open()).resolves.toMatchObject([{ state: 'unknown' }]);
  });
});

describe('a swap whose last steps are with the relayer', () => {
  const CLOSE = 'On its way. You can close this page.';
  beforeEach(() => {
    ends = {
      by: { chain: 8453, relayer: '0x01', job: '5f' },
      arrives: [97n, 95n],
      returns: [
        { token: USDC, amounts: [99n] },
        { token: NATIVE, amounts: [50n] },
      ],
    };
    [base.keeps, bnb.keeps] = [true, true];
  });
  /** As if the page that sent it had been closed right after. */
  const closed = async () => {
    timing.waitMs = 0;
    expect(await swap()).toMatchObject({ state: 'crossing' });
  };

  it('ends without this page doing anything, and says that it may be closed', async () => {
    bnb.refuses = new Error('the page has no part in it');
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect(bnb.balance).toEqual([[USDC, 96n]]);
    expect(notes).toContain(CLOSE);
    expect(kept).toHaveBeenCalledOnce();
  });

  it('does not say that the page may be closed once the money is there', async () => {
    // The bridge is quicker than the signing of the steps, and the relayer slower than both.
    [bnb.keepMs, bnb.relays] = [10, false];
    setTimeout(() => {
      bnb.relays = true;
      bnb.relay();
    }, 150);
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect(kept).toHaveBeenCalledOnce();
    expect(notes).not.toContain(CLOSE);
  });

  it('does not say so after the end of a swap the relayer finished between two looks', async () => {
    bridge = () => undefined;
    base.keepMs = 150;
    const swapped = swap();
    // The step for the way back of the second round is being signed: the last one before the page may be closed.
    await expect.poll(() => bnb.kept.some(({ round }) => round === 1), { interval: 5 }).toBe(true);
    bnb.enter(account(base.noted[0]!.crossing.salt, 'arrival'), USDC, 97n);
    expect(await swapped).toMatchObject({ state: 'arrived', amount: 96n });
    await expect.poll(() => kept.mock.calls.length).toBe(1);
    expect(notes).not.toContain(CLOSE);
  });

  describe('and brings more than the step was signed for', () => {
    beforeEach(() => {
      ends = { ...ends!, arrives: [200n, 95n] };
      bridge = (_, receiver) => setTimeout(() => bnb.give(receiver, USDC, 120n), 6);
    });

    it('has the rest put in by the page, and says what came in all', async () => {
      expect(await swap()).toMatchObject({ state: 'arrived', amount: 94n + 24n });
      expect(bnb.balance).toEqual([
        [USDC, 94n],
        [USDC, 24n],
      ]);
    });

    it('ends without the rest when that is worth less than its fee', async () => {
      bnb.tooLittle = 30n;
      expect(await swap()).toMatchObject({ state: 'arrived', amount: 94n });
      expect(await engine().open()).toEqual([]);
    });

    it('asks again when the rest cannot be put in at once', async () => {
      bnb.refuses = new Error('no node answers');
      setTimeout(() => (bnb.refuses = null), 30);
      expect(await swap()).toMatchObject({ state: 'arrived', amount: 94n + 24n });
    });
  });

  it('is left with the relayer as soon as a node shows what the order says', async () => {
    receipt = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('no node answers'))
      .mockResolvedValue();
    bridge = () => undefined;
    timing.waitMs = 10;
    expect(await swap()).toMatchObject({ state: 'crossing' });
    await expect.poll(() => kept.mock.calls.length, { timeout: 4_000 }).toBe(1);
  });

  it('comes back the same way', async () => {
    base.refuses = new Error('the page has no part in it');
    bridge = (salt) =>
      setTimeout(() => {
        base.give(account(salt, 'departure'), USDC, 99n);
        base.give(account(salt, 'departure'), NATIVE, 50n);
      }, 6);
    expect(await swap()).toMatchObject({ state: 'back', got: USDC, amount: 98n });
    expect(base.balance).toHaveLength(2);
    expect(await engine().open()).toEqual([]);
  });

  it('has not come back when somebody sent the relayer’s step for a bridge’s fee what it waits for', async () => {
    ends!.returns[1]!.amounts = [12n];
    [bnb.relays, timing.graceMs] = [false, 10];
    bridge = (salt, receiver) => {
      base.give(account(salt, 'departure'), NATIVE, 12n);
      setTimeout(() => bnb.give(receiver, USDC, 97n), 40);
    };
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect([base.balance, bnb.balance]).toEqual([[[NATIVE, 11n]], [[USDC, 96n]]]);
    const [{ crossing }] = base.noted as [(typeof base.noted)[0]];
    expect(engine().endOf('base', account(crossing.salt, 'departure'))).toBe('arrived');
  });

  it('is signed for the fee of now first, and for higher ones after that', async () => {
    await swap();
    await expect.poll(() => bnb.kept.map(({ round }) => round)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(base.kept.map(({ round }) => round)).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('is put in by the page when the relayer does not do it', async () => {
    bnb.relays = false;
    timing.graceMs = 10;
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect(bnb.balance).toHaveLength(1);
  });

  it('is seen to have ended when the relayer took the step and its answer was lost', async () => {
    [bnb.mumbles, bnb.scanned] = [true, 0];
    bnb.refuses = new Error('the relayer was first');
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
  });

  it('asks nobody to leave while a relayer keeps no such steps', async () => {
    bnb.keeps = false;
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect(notes).not.toContain(CLOSE);
  });

  it('only has to come back by itself when it goes to an address', async () => {
    bridge = (_, receiver) => setTimeout(() => bnb.give(receiver, USDC, 97n), 6);
    await swap({ receiver: pad('0xbeef') });
    expect(notes).toContain(CLOSE);
    expect(bnb.kept).toEqual([]);
  });

  it('is found ended by the next page, whichever way it went', async () => {
    bridge = () => undefined;
    await closed();
    await closed();
    const [there, here] = base.noted.map(({ crossing }) => crossing.salt);
    const next = engine();
    expect(await next.open()).toHaveLength(2);
    bnb.give(account(there!, 'arrival'), USDC, 97n);
    base.give(account(here!, 'departure'), USDC, 99n);
    await expect.poll(() => [bnb.balance.length, base.balance.length]).toEqual([1, 1]);
    const ended = await next.finish();
    expect(ended.map(({ end, amount }) => [end, amount])).toEqual(
      expect.arrayContaining([
        ['arrived', 96n],
        ['back', 98n],
      ]),
    );
    expect(await next.open()).toEqual([]);
  });

  it('is told to whoever opens the page after it ended, and only noted when that was long ago', async () => {
    bridge = () => undefined;
    await closed();
    base.give(account(base.noted[0]!.crossing.salt, 'departure'), USDC, 99n);
    await expect.poll(() => base.balance).toHaveLength(1);
    const next = engine();
    expect(await next.open()).toEqual([]);
    const [told] = await next.finish();
    expect(told).toMatchObject({ end: 'back', got: USDC, amount: 98n });
    expect(told).not.toHaveProperty('isOld');
    expect(await next.finish()).toEqual([]);
    // Another browser finds all of them at once.
    base.marks.clear();
    base.age(2 * 24 * 3_600);
    expect(await engine().finish()).toMatchObject([{ end: 'back', isOld: true }]);
    expect(base.marks.size).toBe(1);
  });

  it('has ended once its money is in, also while the rest of a fee is still fetched', async () => {
    bridge = () => undefined;
    await closed();
    await closed();
    const [there, here] = base.noted.map(({ crossing }) => crossing.salt);
    const swaps = engine();
    const endOf = (salt: Hex) => swaps.endOf('base', account(salt, 'departure'));
    expect([endOf(there!), endOf(here!)]).toEqual([null, null]);
    bnb.enter(account(there!, 'arrival'), USDC, 97n);
    // The native coin alone can be what a bridge gives back of its own fee.
    base.enter(account(here!, 'departure'), zeroHash, 5n);
    expect([endOf(there!), endOf(here!)]).toEqual(['arrived', null]);
    base.enter(account(here!, 'departure'), USDC, 99n);
    expect(endOf(here!)).toBe('back');
    expect(swaps.endOf('bnb', account(here!, 'departure'))).toBeNull();
  });

  it('is over when what is left there is worth less than its fee', async () => {
    bridge = () => undefined;
    await closed();
    const at = account(base.noted[0]!.crossing.salt, 'arrival');
    bnb.give(at, USDC, 97n);
    await expect.poll(() => bnb.balance.length).toBe(1);
    bnb.tooLittle = 20n;
    bnb.held.set(`${at} ${USDC}`, 12n);
    await engine().finish();
    expect(await engine().open()).toEqual([]);
  });
});

describe('what a swap to another chain brings', () => {
  const wish = { from: 'base', to: 'bnb', token: 'USDC', amount: 100n, take: USDC } as const;
  const ask = (more = {}) =>
    engine().quote({ ...wish, takeDecimals: 6, slippage: 0.005, ...more }, 0n);

  it('is what is left once it is in the private balance there', async () => {
    expect(await ask()).toMatchObject({ gets: 96n, least: 94n, agreed: { arrives: 97n } });
  });

  it('is all that arrives at an address', async () => {
    expect(await ask({ receiver: pad('0xb0b') })).toMatchObject({ gets: 97n, least: 95n });
  });

  it('is said from the first price on', async () => {
    const first = vi.fn();
    await engine().quote({ ...wish, takeDecimals: 6, slippage: 0.005 }, 0n, first);
    expect(first).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ gets: 89n, least: 94n }),
    );
  });

  it('is nothing when no bridge goes there', async () => {
    base.prices = false;
    expect(await ask()).toBeNull();
  });
});

describe('a swap to an address', () => {
  const receiver = pad('0xb0b');

  it('has arrived once the address holds that much more', async () => {
    bnb.give(receiver, USDC, 500n);
    bridge = () => setTimeout(() => bnb.give(receiver, USDC, 597n), 6);
    expect(await swap({ receiver })).toMatchObject({ state: 'arrived', amount: 97n });
    expect(bnb.balance).toEqual([]);
    expect(await engine().open()).toEqual([]);
  });

  it('is said to be sent, and no more, when that was not seen', async () => {
    timing.waitMs = 40;
    bridge = () => undefined;
    expect(await swap({ receiver })).toMatchObject({ state: 'sent' });
    expect(await engine().open()).toEqual([]);
  });

  it('still comes back when the bridge returns it later', async () => {
    timing.waitMs = 40;
    bridge = () => undefined;
    await swap({ receiver });
    base.age(200);
    base.give(account(base.noted[0]!.crossing.salt, 'departure'), USDC, 99n);
    expect(await engine().finish()).toMatchObject([{ end: 'back' }]);
    expect(base.balance).toHaveLength(1);
  });
});

it('puts one crossing in once, however often that is asked for', async () => {
  timing.waitMs = 40;
  let arrive: () => void = () => undefined;
  bridge = (_, receiver) => (arrive = () => bnb.give(receiver, USDC, 97n));
  const one = engine();
  await one.swap(
    { from: 'base', to: 'bnb', token: 'USDC', amount: 100n, take: USDC, slippage: 0.005 } as never,
    () => undefined,
  );
  arrive();
  const ended = await Promise.all([one.finish(), one.finish()]);
  expect(ended.flat()).toHaveLength(1);
  expect(bnb.balance).toHaveLength(1);
});

describe('an account that moved money on a chain', () => {
  it('is known as an end of the swap it belongs to', async () => {
    await swap();
    const { salt } = base.noted[0]!.crossing;
    const swaps = engine();
    expect(swaps.endAt('bnb', account(salt, 'arrival'))).toEqual({
      ...{ from: 'base', to: 'bnb', side: 'arrival' },
    });
    expect(swaps.endAt('base', account(salt, 'departure'))).toEqual({
      ...{ from: 'base', to: 'bnb', side: 'departure' },
    });
    expect(swaps.endAt('base', account(salt, 'arrival'))).toBeNull();
    expect(swaps.endAt('bnb', pad('0x99'))).toBeNull();
  });
});
