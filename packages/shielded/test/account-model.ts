import { moorSwapAbi } from '@moor/contracts';
import {
  concatHex,
  decodeFunctionData,
  erc20Abi,
  hexToBigInt,
  numberToHex,
  parseAbi,
  slice,
  zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';

import { AS_VALUE } from '../src/accounts';
import type { AccountFill, AccountStep } from '../src/accounts';

const wrappedAbi = parseAbi(['function deposit() payable', 'function withdraw(uint256 amount)']);

/** What a call outside the model was sent, and the allowance it had. */
export interface Reached {
  target: Address;
  value: bigint;
  data: Hex;
  allowed: ReadonlyMap<Address, bigint>;
}

/**
 * One account of MoorAccounts, its tokens and a router that sells at fixed prices, so a list of steps can be followed to
 * its end. Everything else an account calls is written down in `reached` and takes what it was allowed.
 */
export class AccountModel {
  readonly held = new Map<Address, bigint>();
  readonly reached: Reached[] = [];
  private readonly allowances = new Map<string, bigint>();

  constructor(
    private readonly chain: {
      account: Address;
      router: Address;
      wrappedNative: Address;
      /** What one unit of each token is worth. */
      worth: ReadonlyMap<Address, bigint>;
    },
  ) {}

  of = (token: Address) => this.held.get(token) ?? 0n;
  add(token: Address, amount: bigint) {
    const now = this.of(token) + amount;
    if (now < 0n) throw new Error(`short of ${token}`);
    this.held.set(token, now);
  }

  run(steps: readonly AccountStep[], fee: bigint) {
    for (const step of steps) this.step(step);
    this.add(zeroAddress, -fee);
  }

  private step({ target, value, data, fills }: AccountStep) {
    for (const fill of fills) {
      const amount = this.amountOf(fill);
      if (fill.offset === AS_VALUE) value = amount;
      else data = written(data, Number(fill.offset), amount);
    }
    this.add(zeroAddress, -value);
    const { router, wrappedNative, worth } = this.chain;
    if (target === wrappedNative && data.length <= 74) {
      const call = decodeFunctionData({ abi: wrappedAbi, data });
      const amount = call.functionName === 'deposit' ? value : -call.args[0];
      this.add(wrappedNative, amount);
      if (amount < 0n) this.add(zeroAddress, -amount);
    } else if (target === router) {
      const { args } = decodeFunctionData({ abi: moorSwapAbi, data });
      const sale = (
        args as unknown as [{ path: Hex; recipient: Address } & Record<string, bigint>]
      )[0];
      if (sale.recipient !== this.chain.account) throw new Error('sold for somebody else');
      const from = slice(sale.path, 0, 20);
      const to = slice(sale.path, -20);
      const out = (sale.amountIn! * worth.get(from)!) / worth.get(to)!;
      if (out < sale.amountOutMinimum!) throw new Error('sold for too little');
      this.take(from, router, sale.amountIn!);
      this.add(to, out);
    } else if (worth.has(target)) {
      const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data });
      const [whom, amount] = args as [Address, bigint];
      if (functionName === 'approve')
        this.allowances.set(`${target}>${whom}`.toLowerCase(), amount);
      else {
        this.add(target, -amount);
        this.reached.push({ target, value: amount, data, allowed: new Map() });
      }
    } else {
      const allowed = new Map<Address, bigint>();
      for (const token of worth.keys()) {
        const amount = this.allowances.get(`${token}>${target}`.toLowerCase()) ?? 0n;
        if (amount === 0n) continue;
        allowed.set(token, amount);
        this.take(token, target, amount);
      }
      this.reached.push({ target, value, data, allowed });
    }
  }

  private take(token: Address, spender: Address, amount: bigint) {
    const key = `${token}>${spender}`.toLowerCase();
    const allowed = this.allowances.get(key) ?? 0n;
    if (allowed < amount) throw new Error(`${spender} may not take ${amount}`);
    this.allowances.set(key, allowed - amount);
    this.add(token, -amount);
  }

  private amountOf({ token, keep, numerator, denominator, minimum }: AccountFill) {
    const counted = this.of(token) - keep;
    const amount = (counted * numerator) / denominator;
    if (counted < 0n || amount < minimum) throw new Error('below its minimum');
    return amount;
  }

  /** Every allowance that outlasts the order. */
  standing = () => [...this.allowances.values()].filter((amount) => amount !== 0n);
}

function written(data: Hex, offset: number, amount: bigint): Hex {
  const after = offset + 32;
  hexToBigInt(slice(data, offset, after));
  return concatHex([
    slice(data, 0, offset),
    numberToHex(amount, { size: 32 }),
    ...(after * 2 + 2 < data.length ? [slice(data, after)] : []),
  ]);
}
