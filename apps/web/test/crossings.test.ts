import type { NotedCrossing } from '@moor/shielded';
import { pad, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';

import { crossings } from '../src/private/crossings';
import type { CrossingEngine, CrossingSwap } from '../src/private/crossings';
import { FeesTooHighError, NotPossibleError } from '../src/private/refusals';

const USDC = pad('0xdc');
const NATIVE = zeroHash;
const OWNER = { ask: 7n };
const PRICE = { bridge: 'relay', least: 95n, seconds: 1 } as const;
const account = (salt: Hex, side: string) =>
  pad(`0x${salt.slice(-4)}${side === 'arrival' ? 'aa' : 'dd'}`);

/** One chain as both engines and the bridge see it. */
class Chain {
  held = new Map<string, bigint>();
  used = new Set<string>();
  noted: ReturnType<CrossingEngine['noted']> = [];
  /** What went into the private balance. */
  balance: [Hex, bigint][] = [];
  marks = new Map<string, 'arrived' | 'back'>();
  refuses: Error | null = null;
  /** So much of a coin that fetching it would cost more. */
  tooLittle = 0n;
  silent = false;
  prices = true;
  constructor(
    readonly id: 'base' | 'bnb',
    readonly number: number,
  ) {}
  give(to: Hex, token: Hex, amount: bigint) {
    this.held.set(`${to} ${token}`, amount);
  }
  age(seconds: number) {
    this.noted = this.noted.map((n) => ({ ...n, time: n.time! - seconds }));
  }
  engine(
    leave: CrossingEngine['leave'] = () => Promise.reject(new Error('not from here')),
  ): CrossingEngine {
    return {
      ...{ id: this.id, chain: this.number, owner: OWNER, returns: [NATIVE, USDC], leave },
      accountOf: (_, salt, side) => account(salt, side),
      door: {
        held: (at, tokens) =>
          this.silent
            ? Promise.reject(new Error('no node answers'))
            : Promise.resolve(
                tokens.map((token) => ({ token, amount: this.held.get(`${at} ${token}`) ?? 0n })),
              ),
        used: (at) => Promise.resolve(this.used.has(at)),
      },
      isWorth: (_, amount) => amount >= 10n,
      noted: () => this.noted,
      quote: ({ amount }) =>
        Promise.resolve(this.prices ? { ...PRICE, arrives: amount - 3n } : null),
      left: (_, amount) => Promise.resolve(amount - 1n),
      putIn: ({ salt, side, held: { token, amount } }) => {
        if (this.refuses) return Promise.reject(this.refuses);
        if (amount <= this.tooLittle) return Promise.reject(new FeesTooHighError());
        const at = account(salt, side);
        this.held.delete(`${at} ${token}`);
        this.used.add(at);
        this.balance.push([token, amount - 1n]);
        return Promise.resolve({ txHash: `0x${'1'.repeat(64)}`, amount: amount - 1n });
      },
      settled: {
        end: (at) => this.marks.get(at) ?? null,
        add: (at, end) => void this.marks.set(at, end),
      },
    };
  }
}

let [base, bnb] = [new Chain('base', 8453), new Chain('bnb', 56)];
/** What the bridge does with the money of the next crossing. */
let bridge: (salt: Hex, receiver: Hex) => void;
let count = 0;
const notes: string[] = [];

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
  return Promise.resolve({ ...done, crossing, arrives: 100n, least: 95n, seconds: 1 });
};
const all = () => [base.engine(leave), bnb.engine()];
/** Long enough on a busy computer; the tests of what takes longer than anyone waits make it short. */
const timing = { waitMs: 5_000, pollMs: 2 };
const engine = () => crossings({ engines: all, ...timing });
const swap = (more: Partial<CrossingSwap> = {}) =>
  engine().swap(
    {
      ...{ from: 'base', to: 'bnb', token: 'USDC', amount: 100n, take: USDC, slippage: 0.005 },
      ...more,
    } as CrossingSwap,
    (note) => notes.push(note),
  );

beforeEach(() => {
  [base, bnb] = [new Chain('base', 8453), new Chain('bnb', 56)];
  bridge = (_, receiver) => setTimeout(() => bnb.give(receiver, USDC, 97n), 6);
  notes.length = 0;
  timing.waitMs = 5_000;
});

describe('a swap to another chain', () => {
  it('ends in the private balance there', async () => {
    const done = await swap();
    expect(done).toMatchObject({ state: 'arrived', amount: 96n });
    expect(bnb.balance).toEqual([[USDC, 96n]]);
    expect(await engine().open()).toEqual([]);
  });

  it('is not finished by a stranger’s dust', async () => {
    bridge = (_, receiver) => {
      bnb.give(receiver, USDC, 20n);
      setTimeout(() => bnb.give(receiver, USDC, 97n), 10);
    };
    expect(await swap()).toMatchObject({ state: 'arrived', amount: 96n });
    expect(bnb.balance).toHaveLength(1);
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
