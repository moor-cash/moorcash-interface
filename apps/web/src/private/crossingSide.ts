import {
  accountOf,
  crossingAccount,
  crossingKey,
  crossingSolanaKey,
  moorFeeOf,
  newCrossing,
  type FeeLaneTerms,
  type NotedCrossing,
  type PreparedTransaction,
  type ShieldedKeys,
} from '@moor/shielded';
import { signedRun, type AccountStep } from '@moor/shielded/accounts';
import { SOLANA_CHAIN } from '@moor/shielded/bridges';
import {
  arrivalSteps,
  feeLeft,
  restTo,
  type AccountVenue,
  type Arrival,
  type SaleForFees,
} from '@moor/shielded/crossing-steps';
import { bytesToHex, isAddressEqual, pad, zeroAddress, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';

import { minOutFor } from '../lib/split';
import type { CrossingPrices, CrossingWish, PricedCrossing, TakenCrossing } from './crossingPrice';
import { priceSale, salePath } from './feeRoute';
import { FeesTooHighError, NotPossibleError } from './refusals';
import type { Route } from './route';

/**
 * The gas limit a relayer sets on a transaction of a crossing, which is what its share of the published fee is for: what
 * it burns and a quarter. Measured on all four chains, with a sale on the way out. A limit above it only costs a second
 * asking.
 */
export const CROSSING_GAS = { leave: 2_050_000n, putIn: 1_650_000n };
/** A price older than this is asked for again before its order is signed. */
const FRESH_MS = 15_000;

/** What sends an account's order: a relayer, or the connected wallet, which is paid nothing. */
type Sender = { address: Address };
/** Called again for every relayer that is tried. */
export type CrossingBuild = (terms?: FeeLaneTerms, sender?: Sender) => Promise<PreparedTransaction>;

export interface CrossingSideOptions {
  chainId: number;
  /** MoorAccounts. */
  contract: Address;
  venue: AccountVenue;
  spending: ShieldedKeys['spending'];
  prices: CrossingPrices;
  quoteRoute: (from: Address, to: Address, amount: bigint) => Promise<Route | null>;
  /** Proves a withdrawal to the crossing's first account. */
  withdraw: (params: {
    token: Address;
    amount: bigint;
    crossing: NotedCrossing;
  }) => Promise<PreparedTransaction>;
  /** Takes the notes of a proved transaction again; false once they are spent or held by another one. */
  hold: (tx: PreparedTransaction) => boolean;
  /** Frees the notes of one that will not be sent. */
  release: (tx: PreparedTransaction) => void;
  /** Proves a deposit into the private balance. */
  deposit: (params: { token: Address; amount: bigint }) => Promise<PreparedTransaction>;
  reserveOf: (token: Address) => Promise<Address>;
  /** Until when an order signed now may run. */
  deadline: () => bigint;
}

type Leaving = Omit<CrossingWish, 'fee' | 'paidOut'> & {
  /** What leaves the private balance, Moor's fee included. */
  entered: bigint;
};

const word = (address: Address): Hex => pad(address.toLowerCase() as Hex);
const freshSalt = () => bytesToHex(crypto.getRandomValues(new Uint8Array(32)));

/**
 * What one EVM chain does for a swap between two chains (ADR-0072): money leaves the private balance here through a
 * one-time account and a bridge, or comes out of such an account into the private balance. Both are single transactions
 * that whoever sends them is paid by.
 */
export function crossingSide({
  chainId,
  contract,
  venue,
  spending,
  prices,
  quoteRoute,
  withdraw,
  hold,
  release,
  deposit,
  reserveOf,
  deadline,
}: CrossingSideOptions) {
  const { wrappedNative } = venue;

  const isNativeLike = (token: Address) =>
    token === zeroAddress || isAddressEqual(token, wrappedNative);

  /** The order of an account, as part of the transaction that is sent for it. */
  const signed = async (
    tx: PreparedTransaction,
    secret: Hex,
    /** What the account holds first; any but the native coin is sold in part for the fees. */
    token: Address,
    moves: AccountStep[],
    { fee, sender, until }: { fee: bigint; sender: Sender | undefined; until: bigint },
  ): Promise<PreparedTransaction> => {
    const feeTo = sender?.address ?? zeroAddress;
    const key = privateKeyToAddress(secret);
    const steps = sender && !isNativeLike(token) ? [...moves, restTo(feeTo, fee)] : moves;
    const order = { key, steps, fee, feeTo, deadline: until, salt: freshSalt() };
    const { data } = await signedRun({ contract, chainId, order, secret });
    return { ...tx, fees: { ...tx.fees, relayerFee: fee }, run: { contract, data, feeTo } };
  };

  const quote = ({ entered, ...wish }: Leaving & { fee: bigint }) =>
    prices.price({ ...wish, paidOut: entered - moorFeeOf(entered) });

  const leave = ({
    agreed,
    receiver,
    ...leaving
  }: Leaving & {
    /** The price the user said yes to. */
    agreed: PricedCrossing;
    /** In 32 bytes; left out for the user's own private balance on the other chain. */
    receiver?: Hex;
  }) => {
    const { token, entered, toChain, take, slippage } = leaving;
    const crossing = newCrossing({
      ...{ contract, toChain, takeToken: take },
      ...(receiver && { receiver }),
    });
    const { secret } = crossingKey(spending, crossing.salt, 'departure');
    const account = crossingAccount(contract, spending, crossing.salt, 'departure');
    const pricedAt = Date.now();
    let proved: PreparedTransaction | null = null;
    let taken: TakenCrossing | null = null;
    /** The highest fee that was said yes to. */
    let agreedFee = agreed.wish.fee;

    const floor = minOutFor(agreed.least, slippage);
    /** The least it may bring: a fee that was agreed to lowers it, and the price protection covers the rest. */
    const leastOf = (fee: bigint) => floor - agreed.worth(fee - agreed.wish.fee);
    /** Whether the price protection covers a higher fee as well, so that nobody has to be asked about it. */
    const bears = (fee: bigint) => agreed.worth(fee - agreedFee) <= agreed.least - floor;
    const agreeTo = (fee: bigint) => {
      if (fee > agreedFee) agreedFee = fee;
    };

    /** The way through the best bridge of this moment, unless the price has left what was agreed to. */
    const stepsFor = async (fee: bigint) => {
      let now = agreed;
      if (agreed.wish.fee !== fee || Date.now() - pricedAt > FRESH_MS) {
        const again = await quote({ ...leaving, fee });
        if (!again) throw new NotPossibleError('No bridge carries that right now');
        now = again;
      }
      taken = await prices.take(now, { account, ...arrivalOf(crossing) });
      if (taken.least < leastOf(agreedFee))
        throw new NotPossibleError('The price moved. Check the new one and try again.');
      return taken.steps;
    };
    const build: CrossingBuild = async (terms, sender) => {
      const fee = terms?.relayerFee ?? 0n;
      if (!proved || !hold(proved)) proved = await withdraw({ token, amount: entered, crossing });
      try {
        return await signed(proved, secret, token, await stepsFor(fee), {
          ...{ fee, sender, until: deadline() },
        });
      } catch (e) {
        release(proved);
        throw e;
      }
    };
    return { crossing, account, build, bears, agreeTo, taken: () => taken };
  };

  /** Where a crossing ends on the other chain, and who answers for it there. */
  const arrivalOf = ({ toChain, salt, receiver }: NotedCrossing) => {
    const arrival =
      toChain === SOLANA_CHAIN
        ? crossingSolanaKey(spending, salt, 'arrival').key
        : word(crossingAccount(contract, spending, salt, 'arrival'));
    return { arrival, receiver: receiver === zeroHash ? arrival : receiver };
  };

  /** From an account into the private balance: what a bridge brought here, or what came back. */
  const putIn = ({
    secret,
    token,
    amount,
  }: {
    secret: Hex;
    token: Address;
    amount: bigint;
  }): CrossingBuild => {
    const account = accountOf(contract, privateKeyToAddress(secret));
    const isDirect = isNativeLike(token);
    let sale: { fee: bigint; at: number; sale: SaleForFees } | null = null;
    let proved: { left: bigint; tx: PreparedTransaction } | null = null;

    const saleFor = async (fee: bigint): Promise<SaleForFees> => {
      if (sale?.fee === fee && Date.now() - sale.at < FRESH_MS) return sale.sale;
      const probe = await quoteRoute(wrappedNative, token, fee);
      const priced =
        probe &&
        (await priceSale(fee, probe.amountOut, (sold) => quoteRoute(token, wrappedNative, sold)));
      if (!priced) throw new NotPossibleError('No pool sells this token for the fees right now');
      const path = salePath(token, wrappedNative, priced.result);
      sale = { fee, at: Date.now(), sale: { sold: priced.sold, path } };
      return sale.sale;
    };

    return async (terms, sender) => {
      const fee = terms?.relayerFee ?? 0n;
      const forNative = isDirect ? undefined : await saleFor(fee);
      const costs = isDirect ? fee : forNative!.sold;
      if (amount <= costs) throw new FeesTooHighError();
      const at: Arrival = { venue, account, token, amount, fee, ...(forNative && { forNative }) };
      const left = feeLeft(at);
      if (proved?.left !== left) proved = { left, tx: await deposit({ token, amount: left }) };
      const { tx } = proved;
      const reserve = token === zeroAddress ? undefined : await reserveOf(token);
      const steps = arrivalSteps(at, { deposit: tx, ...(reserve && { reserve }) });
      return signed(tx, secret, token, steps, { fee, sender, until: tx.extData.deadline });
    };
  };

  return { quote, leave, putIn };
}
