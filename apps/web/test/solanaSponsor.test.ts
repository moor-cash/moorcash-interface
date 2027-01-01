import {
  SYSTEM_PROGRAM,
  accountKeys,
  createTokenAccount,
  fromBase58,
  transferSol,
} from '@moor/shielded/solana';
import { crossingSolanaKey } from '@moor/shielded';
import { pad } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SolanaRelayer } from '../src/lib/solanaRelayers';
import { SolanaRelayError, type SolanaJob } from '../src/private/solanaRelay';
import { solanaSponsorship } from '../src/private/solanaSponsor';

const RELAYER = fromBase58('B7b7k3RZHtMWHUj3jDD87srQD7ae8HnnhZa4DkYBUTUt');
const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const { key, secret } = crossingSolanaKey({ ask: 5n }, pad('0x5a17'), 'departure');
const ID = 'a'.repeat(32);

let posts: Uint8Array[];
let answers: (SolanaJob['status'] | Error)[];
const said = (): Promise<SolanaJob> => {
  const next = answers.length > 1 ? answers.shift()! : answers[0]!;
  return next instanceof Error ? Promise.reject(next) : Promise.resolve({ id: ID, status: next });
};
const relay = {
  sponsor: (transaction: Uint8Array) => {
    posts.push(transaction);
    return said();
  },
  job: () => said(),
};
const relayer = (sponsor: SolanaRelayer['sponsor']): SolanaRelayer =>
  ({ address: RELAYER, relay, fees: new Map(), middles: new Map(), sponsor }) as never;
const SPONSOR = { perSol: new Map([[USDC, 72_000_000n]]), priorityFee: 14_000n };
let list: SolanaRelayer[];
const sponsorship = (landedMs = 2_000) =>
  solanaSponsorship({
    rpc: {
      rent: (bytes) => Promise.resolve(329_600n + 2_575n * BigInt(bytes)),
      blockhash: () => Promise.resolve({ blockhash: new Uint8Array(32), lastValidBlockHeight: 9n }),
    },
    payers: () => Promise.resolve(list),
    ...{ pollMs: 1, landedMs, settleMs: 20 },
  });
const back = [transferSol(key, RELAYER, 1n)];

beforeEach(() => {
  [posts, answers] = [[], ['sending']];
  list = [relayer(null), relayer(SPONSOR)];
});

describe('a relayer that pays for a one-time key', () => {
  it('is one that offers to', async () => {
    expect((await sponsorship().payer()).sponsor).toBe(SPONSOR);
    list = [relayer(null)];
    await expect(sponsorship().payer()).rejects.toThrow('No relayer');
  });

  it('is asked for what the accounts cost, whatever their size', async () => {
    const rents = await sponsorship().rents();
    expect(rents).toMatchObject({ empty: 329_600n, account: 754_475n });
    expect(rents.of(10)).toBe(355_350n);
  });

  it('gets its price for what the transaction costs it', async () => {
    const { feeFor, payer, rents } = sponsorship();
    const [who, now] = [await payer(), await rents()];
    const one = [createTokenAccount(RELAYER, key, USDC)];
    // Two signatures, the place in the block and the account: 778,475 lamports.
    expect(feeFor(who, USDC, now, one)).toBe(56_051n);
    expect(feeFor(who, USDC, now, [])).toBe(1_728n);
    expect(() => feeFor(who, SYSTEM_PROGRAM, now, one)).toThrow('this coin');
  });

  it('gets what it asked for afterwards, but not any amount', async () => {
    const { feeFor, payer, rents } = sponsorship();
    const [who, now] = [await payer(), await rents()];
    expect(feeFor(who, USDC, now, [], 1_700n)).toBe(1_728n);
    expect(feeFor(who, USDC, now, [], 2_000n)).toBe(2_000n);
    expect(() => feeFor(who, USDC, now, [], 3_457n)).toThrow('more than it said');
  });
});

describe('a transaction a relayer pays for', () => {
  const send = async (isThrough: () => Promise<boolean>, landedMs?: number) => {
    const own = sponsorship(landedMs);
    return own.send(await own.payer(), secret, back, { units: 1_000 }, isThrough);
  };

  it('is signed by the key and names who pays', async () => {
    await send(() => Promise.resolve(posts.length > 0));
    expect(accountKeys(posts[0]!).slice(0, 2)).toEqual([RELAYER, key]);
  });

  it('is through when the chain shows it, whatever the relayer says', async () => {
    answers = ['failed'];
    let looks = 0;
    await send(() => Promise.resolve(++looks > 2));
    expect(posts).toHaveLength(1);
  });

  it('is posted again, the same one, when the answer was lost', async () => {
    answers = [new Error('offline'), new Error('offline'), 'landed'];
    await send(() => Promise.resolve(posts.length > 2));
    expect(new Set(posts.map((p) => p.join())).size).toBe(1);
  });

  it('is given up once the relayer says it failed and the chain shows nothing', async () => {
    answers = ['sending', 'failed'];
    await expect(send(() => Promise.resolve(false))).rejects.toMatchObject({ code: 'not_landed' });
  });

  it('is given up when nothing is heard of it for as long as it can land', async () => {
    await expect(send(() => Promise.resolve(false), 15)).rejects.toMatchObject({
      code: 'not_landed',
    });
  });

  it('is refused at once when the relayer refuses it', async () => {
    answers = [new SolanaRelayError('rate_limited', 'later')];
    const look = vi.fn(() => Promise.resolve(false));
    await expect(send(look)).rejects.toMatchObject({ code: 'rate_limited' });
    expect(look).not.toHaveBeenCalled();
  });
});

describe('trying again', () => {
  it('pays what the relayer said it would have taken', async () => {
    const fees: bigint[] = [];
    const done = await sponsorship().again((leastFee) => {
      fees.push(leastFee);
      if (fees.length === 1)
        return Promise.reject(new SolanaRelayError('fee_too_low', 'more', undefined, 9n));
      if (fees.length === 2) return Promise.reject(new SolanaRelayError('conflict', 'wait'));
      return Promise.resolve('done');
    });
    expect(done).toBe('done');
    expect(fees).toEqual([0n, 9n, 9n]);
  });

  it('stops after three, and at once for anything but a relayer', async () => {
    const refuses = vi.fn(() => Promise.reject(new SolanaRelayError('conflict', 'wait')));
    await expect(sponsorship().again(refuses)).rejects.toThrow('wait');
    expect(refuses).toHaveBeenCalledTimes(3);
    const breaks = vi.fn(() => Promise.reject(new Error('no price')));
    await expect(sponsorship().again(breaks)).rejects.toThrow('no price');
    expect(breaks).toHaveBeenCalledTimes(1);
  });
});
