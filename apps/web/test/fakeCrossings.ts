import { pad, zeroHash } from 'viem';
import type { Hex } from 'viem';

import type { CrossingEngine } from '../src/private/crossings';
import { FeesTooHighError } from '../src/private/refusals';

export const USDC = pad('0xdc');
export const NATIVE = zeroHash;
const OWNER = { ask: 7n };
const PRICE = { bridge: 'relay', least: 95n, seconds: 1 } as const;
export const account = (salt: Hex, side: string) =>
  pad(`0x${salt.slice(-4)}${side === 'arrival' ? 'aa' : 'dd'}`);

/** One chain as both engines and the bridge see it. */
export class Chain {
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
  /** Coins of other chains, which a node here has no answer about. */
  foreign = new Set<Hex>();
  prices = true;
  /** Whether anybody says what its coins cost. */
  priced = true;
  /** What the relayer was left with, and whether it takes such steps and sends them. */
  kept: { account: Hex; token: Hex; amount: bigint; round: number; isRun?: boolean }[] = [];
  keeps = false;
  /** How long it takes until the steps of a round are signed. */
  keepMs = 0;
  relays = true;
  deposits: { account: Hex; token: Hex; amount: bigint }[] = [];
  /** Takes the steps, but its answer is lost on the way. */
  mumbles = false;
  /** How many of the deposits the scan has seen; null while it sees each at once. */
  scanned: number | null = null;
  constructor(
    readonly id: 'base' | 'bnb',
    readonly number: number,
  ) {}
  give(to: Hex, token: Hex, amount: bigint) {
    this.held.set(`${to} ${token}`, amount);
    setTimeout(() => this.relay(), 3);
  }
  /** What a relayer does with the steps it keeps, once their money is there. */
  relay() {
    if (!this.relays) return;
    for (const step of this.kept) {
      const { account: at, token, amount } = step;
      if ((this.held.get(`${at} ${token}`) ?? 0n) < amount) continue;
      const rest = this.held.get(`${at} ${token}`)! - amount;
      step.isRun = true;
      this.enter(at, token, amount);
      if (rest > 0n) this.held.set(`${at} ${token}`, rest);
    }
  }
  enter(at: Hex, token: Hex, amount: bigint) {
    this.held.delete(`${at} ${token}`);
    this.used.add(at);
    this.balance.push([token, amount - 1n]);
    this.deposits.push({ account: at, token, amount: amount - 1n });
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
      named: (token) => (token === USDC ? { token: 'USDC', decimals: 6 } : null),
      written: () => ({ take: USDC, decimals: 6 }),
      door: {
        held: (at, tokens) =>
          this.silent || tokens.some((token) => this.foreign.has(token))
            ? Promise.reject(new Error('no node answers'))
            : Promise.resolve(
                tokens.map((token) => ({ token, amount: this.held.get(`${at} ${token}`) ?? 0n })),
              ),
        used: (at) => Promise.resolve(this.used.has(at)),
      },
      isWorth: (_, amount) => amount >= 10n,
      dollars: (_, amount) => (this.priced ? Number(amount) : null),
      noted: () => this.noted,
      quote: ({ amount }, _, onFirst) => {
        if (!this.prices) return Promise.resolve(null);
        onFirst?.({ ...PRICE, arrives: amount - 10n });
        return Promise.resolve({ ...PRICE, arrives: amount - 3n });
      },
      left: (_, amount, isDearer) => Promise.resolve(amount - (isDearer ? 3n : 1n)),
      putIn: ({ salt, side, held: { token, amount } }) => {
        if (this.refuses) return Promise.reject(this.refuses);
        if (amount <= this.tooLittle) return Promise.reject(new FeesTooHighError());
        this.enter(account(salt, side), token, amount);
        return Promise.resolve({ txHash: `0x${'1'.repeat(64)}`, amount: amount - 1n });
      },
      deposited: (at) =>
        this.deposits.slice(0, this.scanned ?? undefined).filter((d) => d.account === at),
      readAgain: () => {
        if (this.scanned !== null) this.scanned = this.deposits.length;
        return Promise.resolve();
      },
      waiting:
        ({ salt, side, coins }) =>
        async (round) => {
          if (this.keepMs) await new Promise((resolve) => setTimeout(resolve, this.keepMs));
          if (!this.keeps) return Promise.reject(new Error('the relayer keeps no steps'));
          const steps = coins.flatMap(({ token, amounts }) =>
            amounts.map((amount) => ({ account: account(salt, side), token, amount, round })),
          );
          this.kept.push(...steps);
          this.relay();
          if (this.mumbles) return Promise.reject(new Error('no answer'));
          return Promise.resolve(
            steps.map((step) => ({
              ...{ token: step.token, amount: step.amount - 1n },
              ran: () => Promise.resolve('isRun' in step),
            })),
          );
        },
      settled: {
        end: (at) => this.marks.get(at) ?? null,
        add: (at, end) => void this.marks.set(at, end),
      },
    };
  }
}
