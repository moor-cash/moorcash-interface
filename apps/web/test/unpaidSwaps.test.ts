import {
  decodeAddress,
  deriveShieldedKeys,
  encodeAddress,
  evmChain,
  newPaymentAddress,
  type PlannedPayment,
  type UnpaidSwap,
} from '@moor/shielded';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { take } from '../src/lib/soleUse';
import { FollowUpsUnpaidError } from '../src/private/localPool';
import { paymentSteps, type Way } from '../src/private/paymentSteps';

const keys = deriveShieldedKeys(new Uint8Array(64).fill(9), evmChain(4663));
const USDG = '0x00000000000000000000000000000000000000bb';
const people = Array.from({ length: 5 }, (_, i) =>
  encodeAddress(newPaymentAddress(keys, new Uint8Array(11).fill(i + 1))),
);
const HOUR = 3600n;
const now = () => BigInt(Math.floor(Date.now() / 1000));

type Tx = {
  kind: string;
  spends: { nullifier: bigint }[];
  commitments: bigint[];
  extData: { deadline: bigint };
  swap?: { tokenOut: string; followUps: { to: string; amount: bigint }[] };
  payments: PlannedPayment[];
};
/** Another swap in every test: a page that hangs in one keeps its hold on it. */
let SWAP = 0n;

/** The chain as this account's scan reads it, and what the browser keeps: all that a page closed halfway leaves. */
function world() {
  let next = 100n;
  const spent = new Set<bigint>();
  const notes: bigint[] = [1n];
  const swaps: { commitment: bigint; position: number; tokenOut: string }[] = [];
  const sent: {
    recipient: string;
    value: bigint;
    position: number;
    followUp?: boolean;
    swap?: number;
  }[] = [];
  const holds = new Map<bigint, bigint>();
  let kept: UnpaidSwap[] = [];
  const unpaid = {
    all: () => Promise.resolve(kept),
    save: (swap: UnpaidSwap) => {
      const at = kept.findIndex((s) => s.commitment === swap.commitment);
      kept = at < 0 ? [...kept, swap] : kept.with(at, swap);
      return Promise.resolve();
    },
    remove: (commitment: bigint) => {
      kept = kept.filter((s) => s.commitment !== commitment);
      return Promise.resolve();
    },
  };
  const make = (rest: Partial<Tx>): Tx => {
    const nullifier = notes.find((n) => !spent.has(n) && !holds.has(n));
    if (nullifier === undefined) throw new Error('no note is free');
    const deadline = now() + HOUR;
    holds.set(nullifier, deadline);
    return {
      kind: 'transfer',
      spends: [{ nullifier }],
      commitments: [next++],
      extData: { deadline },
      payments: [],
      ...rest,
    };
  };
  const land = (tx: Tx) => {
    for (const { nullifier } of tx.spends) {
      spent.add(nullifier);
      holds.delete(nullifier);
    }
    notes.push(next++);
    if (tx.swap)
      swaps.push({ commitment: tx.commitments[0]!, position: 20, tokenOut: tx.swap.tokenOut });
    for (const p of tx.payments)
      sent.push({
        ...{ recipient: encodeAddress(p.to), value: p.amount },
        ...{ position: 30, followUp: true, swap: 20 },
      });
  };
  const release = (tx: Tx) => tx.spends.forEach((n) => holds.delete(n.nullifier));
  return {
    sent,
    land,
    release,
    make,
    unpaid,
    kept: () => kept,
    paid: () => sent.map((p) => people.indexOf(p.recipient)),
    scanner: {
      unread: 0,
      sync: () => Promise.resolve({}),
      swaps: () => swaps,
      sent: () => sent,
      notes: ({ includeSpent = false } = {}) =>
        notes
          .filter((n) => includeSpent || !spent.has(n))
          .map((nullifier) => ({ nullifier, spent: spent.has(nullifier) })),
    },
    builder: {
      holds,
      sendMany: ({ payments }: { payments: PlannedPayment[] }) =>
        Promise.resolve(make({ payments })),
    },
  };
}
type World = ReturnType<typeof world>;

/** What becomes of each transaction handed over, in order; the last one counts for the rest. */
type Fate = 'lands' | 'refused' | 'lost' | 'silent';

const byWallet: Way<string> = { relay: null, wallet: 'press' };

/** One opening of the page: nothing but the chain and the browser's own storage is carried into it. */
function page(at: World, ...fates: Fate[]) {
  const wallets: string[] = [];
  const steps = paymentSteps<string>({
    chain: { id: 'robinhood', name: 'Robinhood Chain' },
    scanSeconds: 0,
    pollMs: 1,
    scanner: at.scanner as never,
    builder: at.builder as never,
    planned: (plan) => plan(),
    fromAmount: (_token, terms) => Promise.resolve(terms),
    payingNow: () => 'later',
    isClosed: () => false,
    unpaid: at.unpaid,
    tokenOf: (address) => (address === USDG ? 'USDG' : null),
    decimalsOf: () => 6,
    runOne: async (_progress, build, way) => {
      wallets.push(way.relay ? 'relayer' : way.wallet);
      const tx = (await build()) as unknown as Tx;
      const fate = fates.length > 1 ? fates.shift()! : (fates[0] ?? 'lands');
      if (fate === 'silent') return new Promise(() => {});
      if (fate === 'refused') at.release(tx);
      if (fate === 'lands') at.land(tx);
      else throw new Error(fate);
      return { tx, txHash: '0xab', proofSeconds: 1, proofs: 1, relayer: null } as never;
    },
  });
  /** A swap with five people left to follow-up sends of three and two. */
  const swap = async (
    owed = people.map((to) => ({ to, amount: 10_000_000n })),
    way: Way<string> = byWallet,
  ) => {
    const followUps = owed.map((p) => ({ ...p, to: decodeAddress(p.to) })) as never;
    const { tx, ...done } = await steps.pay(
      () => {},
      () => ({ merges: 0, needs: 1n }),
      () => Promise.reject(new Error('nothing to merge')),
      () =>
        Promise.resolve(
          at.make({
            kind: 'swap',
            commitments: [SWAP],
            swap: { tokenOut: USDG, followUps },
          }) as never,
        ),
      way,
    );
    return steps.followUp(tx, 'USDG', done, () => {}, way);
  };
  const payAll = () => steps.payUnpaid(String(SWAP), () => {}, byWallet);
  return { ...steps, swap, payAll, wallets };
}

const failed = (run: Promise<unknown>) => run.then(() => null).catch((e: unknown) => e);

let at: World;
beforeEach(() => {
  SWAP -= 1n;
  at = world();
});

describe('a swap whose page went away before everyone was paid', () => {
  it('is offered again on the next page, with only those still unpaid', async () => {
    await failed(page(at, 'lands', 'lands', 'refused').swap());
    expect(at.paid()).toEqual([0, 1, 2]);

    const again = page(at);
    expect(await again.unpaidSwaps()).toEqual([
      {
        id: String(SWAP),
        token: 'USDG',
        owed: [people[3], people[4]].map((to) => ({ to, amount: 10 })),
        pending: false,
        unaskedFee: null,
      },
    ]);
    expect(await again.payAll()).toBe(2);
    expect(at.paid()).toEqual([0, 1, 2, 3, 4]);
    expect(await again.unpaidSwaps()).toEqual([]);
    expect(at.kept()).toEqual([]);
  });

  it('is written down before the swap leaves the browser', async () => {
    void page(at, 'silent').swap();
    await vi.waitFor(() => expect(at.kept()).toHaveLength(1));
    expect(at.kept()[0]!.owed.map((p) => p.to)).toEqual(people);
  });

  it('pays one address twice when the swap owes it twice', async () => {
    const twice = [0, 0, 0, 0].map((i) => ({ to: people[i]!, amount: 5n }));
    await failed(page(at, 'lands', 'lands', 'refused').swap(twice));
    expect(at.paid()).toEqual([0, 0, 0]);
    expect(await page(at).payAll()).toBe(1);
    expect(at.paid()).toEqual([0, 0, 0, 0]);
  });

  it('pays nobody when the list is opened in two places and the other was first', async () => {
    await failed(page(at, 'lands', 'refused').swap());
    const [one, two] = [page(at), page(at)];
    expect(await one.unpaidSwaps()).toHaveLength(1);
    expect(await two.unpaidSwaps()).toHaveLength(1);
    expect(await one.payAll()).toBe(5);
    expect(await two.payAll()).toBe(0);
    expect(at.paid()).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('a swap that never went through', () => {
  it('leaves nothing on offer and nothing in the way of the next one', async () => {
    expect(String(await failed(page(at, 'refused').swap()))).toContain('refused');
    expect(await page(at).unpaidSwaps()).toEqual([]);
    await page(at).swap();
    expect(at.paid()).toEqual([0, 1, 2, 3, 4]);
  });

  it('is let go of a day after the pool would refuse it, and not before', async () => {
    await failed(page(at, 'refused').swap());
    const ages = async (by: bigint) => {
      const [swap] = at.kept();
      await at.unpaid.save({ ...swap!, deadline: now() - by });
      await page(at).unpaidSwaps();
      return at.kept().length;
    };
    expect(await ages(HOUR)).toBe(1);
    at.scanner.unread = 1;
    expect(await ages(25n * HOUR)).toBe(1);
    at.scanner.unread = 0;
    expect(await ages(25n * HOUR)).toBe(0);
  });
});

describe('a send that may still arrive', () => {
  it('holds the rest back until it has', async () => {
    let out: Tx | undefined;
    at.builder.sendMany = ({ payments }) => Promise.resolve((out = at.make({ payments })));
    await failed(page(at, 'lands', 'lost').swap());
    const again = page(at);
    expect(await again.unpaidSwaps()).toMatchObject([{ pending: true }]);
    const held = await failed(again.payAll());
    expect(held).toBeInstanceOf(FollowUpsUnpaidError);
    expect(held).toMatchObject({ pending: true, unpaid: 5 });
    expect(again.wallets).toEqual([]);

    at.land(out!);
    expect(await again.unpaidSwaps()).toMatchObject([{ pending: false }]);
    expect(await again.payAll()).toBe(2);
    expect(at.paid()).toEqual([0, 1, 2, 3, 4]);
  });

  it('holds nobody back once its time is over', async () => {
    await failed(page(at, 'lands', 'lost').swap());
    const [swap] = at.kept();
    at.builder.holds.clear();
    await at.unpaid.save({ ...swap!, sending: { ...swap!.sending!, deadline: now() - HOUR } });
    const again = page(at);
    expect(await again.unpaidSwaps()).toMatchObject([{ pending: false }]);
    expect(await again.payAll()).toBe(5);
  });
});

describe('what the app may pay by itself', () => {
  const relay = { order: [], fee: 0.001, confirmFeeIncrease: () => Promise.resolve(false) };
  const feeOf = async () => (await page(at).unpaidSwaps())[0]!.unaskedFee;
  const cutOff = (way?: Way<string>) => failed(page(at, 'lands', 'refused').swap(undefined, way));

  it('is the rest of a swap a relayer sent, at about the fee it had', async () => {
    await cutOff({ relay });
    expect(await feeOf()).toBeCloseTo(0.0012, 12);
  });

  it('is nothing the wallet has to sign', async () => {
    await cutOff();
    expect(await feeOf()).toBeNull();
  });

  it('is nothing from long ago', async () => {
    await cutOff({ relay });
    const [swap] = at.kept();
    await at.unpaid.save({ ...swap!, deadline: now() - 23n * HOUR });
    expect(await feeOf()).not.toBeNull();
    await at.unpaid.save({ ...swap!, deadline: now() - 25n * HOUR });
    expect(await feeOf()).toBeNull();
  });

  it('is nothing when one of them was paid by hand since, and not for a payment before the swap', async () => {
    await cutOff({ relay });
    at.sent.push({ recipient: people[1]!, value: 1n, position: 10 });
    expect(await feeOf()).not.toBeNull();
    at.sent.push({ recipient: people[1]!, value: 10_000_000n, position: 40 });
    expect(await feeOf()).toBeNull();
  });
});

describe('a swap that is being paid', () => {
  it('is on offer nowhere, and a second press pays nothing', async () => {
    await failed(page(at, 'lands', 'refused').swap());
    const letGo = await take(`moor-unpaid-${SWAP}`);
    const other = page(at);
    expect(await other.unpaidSwaps()).toEqual([]);
    expect(String(await failed(other.payAll()))).toContain('already on their way');
    letGo!();
    expect(await other.unpaidSwaps()).toHaveLength(1);
  });

  it('is offered again when the page that made it is still open and the send failed', async () => {
    const first = page(at, 'lands', 'refused', 'lands');
    const error = (await failed(first.swap())) as FollowUpsUnpaidError;
    expect(error).toMatchObject({ unpaid: 5, pending: false });
    await error.retry(() => {});
    // The wallet connected now, not the one of the first press.
    expect(first.wallets).toEqual(['press', 'press', 'later', 'later']);
    expect(at.paid()).toEqual([0, 1, 2, 3, 4]);
    expect(at.kept()).toEqual([]);
  });
});

describe('a list nobody can pay from', () => {
  it('is dropped on request, with the money left in the balance', async () => {
    await failed(page(at, 'lands', 'refused').swap());
    const again = page(at);
    await again.dropUnpaid(String(SWAP));
    expect(await again.unpaidSwaps()).toEqual([]);
    expect(await again.payAll()).toBe(0);
    expect(at.paid()).toEqual([]);
  });

  it('pays nobody and forgets nobody while the scan cannot see the swap', async () => {
    await failed(page(at, 'lands', 'refused').swap());
    const again = page(at);
    at.scanner.swaps = () => [];
    expect(String(await failed(again.payAll()))).toContain('can’t see this swap');
    expect(at.kept()).toHaveLength(1);
  });

  it('never stops a swap when the browser keeps nothing', async () => {
    at.unpaid.all = () => Promise.reject(new Error('no storage'));
    at.unpaid.save = () => Promise.reject(new Error('no storage'));
    at.unpaid.remove = () => Promise.reject(new Error('no storage'));
    await page(at).swap();
    expect(at.paid()).toEqual([0, 1, 2, 3, 4]);
  });

  it('is not taken for an empty one when the browser does not say', async () => {
    await failed(page(at, 'lands', 'refused').swap());
    const { all } = at.unpaid;
    at.unpaid.all = () => Promise.reject(new Error('no storage'));
    const again = page(at);
    await expect(again.unpaidSwaps()).rejects.toThrow('no storage');
    at.unpaid.all = all;
    expect(await again.unpaidSwaps()).toHaveLength(1);
  });

  it('is known to the page that made the swap even when the browser keeps nothing', async () => {
    at.unpaid.save = () => Promise.reject(new Error('no storage'));
    const first = page(at, 'lands', 'refused', 'lands');
    await failed(first.swap());
    expect(await first.unpaidSwaps()).toHaveLength(1);
    expect(await first.payAll()).toBe(5);
    expect(await first.unpaidSwaps()).toEqual([]);
  });
});
