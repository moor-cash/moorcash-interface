import { moorSwapAbi } from '@moor/contracts';
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  parseAbi,
  size,
  slice,
  zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';

import { AS_VALUE } from './accounts';
import type { AccountFill, AccountStep } from './accounts';
import type { BridgeSpend } from './bridges/ask';

export { sentTogether } from './together';

/**
 * The steps of a crossing's two accounts (ADR-0072). Every amount that is known when the order is signed is written out;
 * only what a sale brings is counted by the account itself. So an order cannot run before its money is there, and what
 * a stranger adds does not change what was proved.
 */
export interface AccountVenue {
  wrappedNative: Address;
  /** The router the Pool sells through. */
  router: Address;
}

/** A sale for the native coin the fees are paid in. The path ends at the wrapped native coin. */
export interface SaleForFees {
  path: Hex;
  /** How much of the token is sold. */
  sold: bigint;
}

export interface Departure {
  venue: AccountVenue;
  account: Address;
  /** What the Pool pays the account; the zero address is the native coin. */
  token: Address;
  amount: bigint;
  /** What whoever sends the order is paid, in the native coin. */
  fee: bigint;
  /** What the bridge takes in the native coin beside the amount. */
  fixed: bigint;
  /** The coin the bridge is given. */
  give: Address;
  /** Needed when neither coin is the native one or its wrapped form. */
  forNative?: SaleForFees;
  /** From what was paid to the coin the bridge is given, or its wrapped form, when they differ. */
  forGive?: { path: Hex; minimum: bigint };
}

export interface Arrival {
  venue: AccountVenue;
  account: Address;
  /** What waits at the account; the zero address is the native coin. */
  token: Address;
  amount: bigint;
  fee: bigint;
  /**
   * Needed for every coin but the native one and its wrapped form: what is sold for the fee. `held` when the fee is at
   * the account in the native coin already, and nothing has to be.
   */
  forNative?: SaleForFees | 'held';
}

export type ArrivalEnd =
  /** A deposit of exactly `feeLeft`. A token's reserve takes it in the Pool's name. */
  | { deposit: { to: Address; data: Hex; value: bigint }; reserve?: Address }
  /** All there is, to an address. */
  | { to: Address };

const wrappedAbi = parseAbi(['function deposit() payable', 'function withdraw(uint256 amount)']);

// Where an amount stands in the calldata of each call.
const WITHDRAWN = 4n;
const SECOND_WORD = 36n;

const isNative = (token: Address) => token === zeroAddress;
const step = (target: Address, data: Hex, fills: AccountFill[] = [], value = 0n): AccountStep => ({
  target,
  value,
  data,
  fills,
});
/** All the account holds of a token by then. */
const allOf = (token: Address, offset: bigint, minimum: bigint, keep = 0n): AccountFill => ({
  token,
  keep,
  numerator: 1n,
  denominator: 1n,
  minimum,
  offset,
});

const approval = (token: Address, spender: Address, amount: bigint, fills?: AccountFill[]) =>
  step(
    token,
    encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }),
    fills,
  );
const wrap = (venue: AccountVenue, amount: bigint) =>
  step(
    venue.wrappedNative,
    encodeFunctionData({ abi: wrappedAbi, functionName: 'deposit' }),
    [],
    amount,
  );
/** Unwraps `amount`, or all there is when it came out of a sale. */
const unwrap = ({ wrappedNative }: AccountVenue, amount: bigint, all = false) =>
  step(
    wrappedNative,
    encodeFunctionData({ abi: wrappedAbi, functionName: 'withdraw', args: [amount] }),
    all ? [allOf(wrappedNative, WITHDRAWN, amount)] : [],
  );

function sale(
  { venue: { router }, account }: Pick<Departure, 'venue' | 'account'>,
  [from, to]: readonly [Address, Address],
  path: Hex,
  amount: bigint,
  minimum: bigint,
): AccountStep[] {
  if (
    size(path) < 43 ||
    !isAddressEqual(slice(path, 0, 20), from) ||
    !isAddressEqual(slice(path, -20), to)
  ) {
    throw new Error('the path of a sale does not join its two tokens');
  }
  return [
    approval(from, router, amount),
    step(
      router,
      encodeFunctionData({
        abi: moorSwapAbi,
        functionName: 'exactInput',
        args: [{ path, recipient: account, amountIn: amount, amountOutMinimum: minimum }],
      }),
    ),
  ];
}

function positive(left: bigint): bigint {
  if (left <= 0n) throw new Error('the fees leave nothing of it');
  return left;
}
function needed<T>(part: T | undefined, what = 'a sale'): T {
  if (!part) throw new Error(`${what} is missing`);
  return part;
}

/** Sells enough of a token for `needs`, and unwraps all that brings. */
const raise = (at: Arrival | Departure, { path, sold }: SaleForFees, needs: bigint) => [
  ...sale(at, [at.token, at.venue.wrappedNative], path, sold, needs),
  unwrap(at.venue, needs, true),
];

/**
 * From what the Pool pays an account to the coin its bridge is given. `given` is the amount to ask the bridge about: all
 * of it, or the least a sale brings, which `spend` then tells the bridge's own steps to follow.
 */
export function departureSteps(d: Departure): {
  steps: AccountStep[];
  given: bigint;
  spend: BridgeSpend;
} {
  const { venue, token, amount, give, fee } = d;
  const wrapped = venue.wrappedNative;
  const needs = fee + d.fixed;
  const exact = (steps: AccountStep[], left: bigint) => ({
    steps,
    given: positive(left),
    spend: { follows: false },
  });
  const follows = (steps: AccountStep[], least: bigint) => ({
    steps,
    given: positive(least),
    spend: { follows: true, keepNative: fee },
  });
  const sellRest = (from: Address, left: bigint) => {
    const { path, minimum } = needed(d.forGive);
    return sale(d, [from, give], path, positive(left), minimum);
  };

  if (isNative(token)) {
    const left = positive(amount - needs);
    if (isNative(give)) return exact([], left);
    if (give === wrapped) return exact([wrap(venue, left)], left);
    return follows([wrap(venue, left), ...sellRest(wrapped, left)], needed(d.forGive).minimum);
  }
  if (token === wrapped) {
    const left = positive(amount - needs);
    if (isNative(give)) return exact([unwrap(venue, amount)], left);
    if (give === wrapped) return exact([unwrap(venue, needs)], left);
    return follows([unwrap(venue, needs), ...sellRest(wrapped, left)], needed(d.forGive).minimum);
  }
  if (isNative(give) || give === wrapped) {
    const { path, minimum } = needed(d.forGive);
    const sold = sale(d, [token, wrapped], path, amount, minimum);
    return follows(
      [...sold, isNative(give) ? unwrap(venue, minimum, true) : unwrap(venue, needs)],
      minimum - needs,
    );
  }
  const forNative = needs > 0n ? needed(d.forNative) : undefined;
  const left = positive(amount - (forNative?.sold ?? 0n));
  const raised = forNative ? raise(d, forNative, needs) : [];
  if (give === token) return exact(raised, left);
  return follows([...raised, ...sellRest(token, left)], needed(d.forGive).minimum);
}

/**
 * The last step of an order that sold something for its fees: what the sale brought beyond them goes to whoever sends
 * it. An account that has passed its money on is then empty, and native coin found there later came back from a bridge.
 */
export const restTo = (sender: Address, fee: bigint): AccountStep =>
  step(sender, '0x', [allOf(zeroAddress, AS_VALUE, 0n, fee)]);

/** What an arrival leaves once its fee is raised: the amount a deposit is proved for. */
export function feeLeft({ venue, token, amount, fee, forNative }: Arrival): bigint {
  if (forNative === 'held') return amount;
  const direct = isNative(token) || token === venue.wrappedNative;
  return positive(amount - (direct ? fee : needed(forNative).sold));
}

/** From what waits at an account into the private balance, or to an address. Money a bridge gave back goes the same way. */
export function arrivalSteps(a: Arrival, end: ArrivalEnd): AccountStep[] {
  const { venue, token, fee, forNative } = a;
  const left = feeLeft(a);
  const steps =
    isNative(token) || forNative === 'held'
      ? []
      : token === venue.wrappedNative
        ? [unwrap(venue, fee)]
        : raise(a, needed(forNative), fee);

  if ('deposit' in end) {
    const { deposit, reserve } = end;
    if (!isNative(token))
      steps.push(approval(token, needed(reserve, 'the reserve of a token'), left));
    steps.push(step(deposit.to, deposit.data, [], deposit.value));
  } else if (isNative(token)) {
    steps.push(step(end.to, '0x', [allOf(token, AS_VALUE, left, fee)]));
  } else {
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [end.to, left],
    });
    steps.push(step(token, data, [allOf(token, SECOND_WORD, left)]));
  }
  return steps;
}
