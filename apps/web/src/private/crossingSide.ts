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
import { SOLANA_CHAIN, bridgeEnds } from '@moor/shielded/bridges';
import type { BridgeEnds, BridgeLogs } from '@moor/shielded/bridges';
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
import { WAITS_SECONDS } from './lastSteps';
import { FeesTooHighError, NotPossibleError } from './refusals';
import type { Route } from './route';

/**
 * The gas limit a relayer sets on a transaction of a crossing, which is what its share of the published fee is for: what
 * it burns and a quarter. Measured on the chains, each with a sale. A limit above it only costs a second
 * asking.
 */
export const CROSSING_GAS = { leave: 2_050_000n, putIn: 1_850_000n };
/** A price older than this is asked for again before its order is signed. */
const FRESH_MS = 15_000;
/**
 * A departure's order for a relayer ends before any bridge can give its money back, the first after five minutes. Of
 * the relayers that were tried each holds an order for that money, and one that was not sent could send it off again.
 */
const RELAYED_FOR = 300n;
/** Nobody but the user holds an order the connected wallet sends, and a wallet may take its time. */
const OWN_FOR = 600n;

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
  deposit: (params: {
    token: Address;
    amount: bigint;
    /** Seconds, where the money may be a while in coming. */
    validFor?: bigint;
  }) => Promise<PreparedTransaction>;
  reserveOf: (token: Address) => Promise<Address>;
  /** Unix seconds by the chain's own clock: the one of a device may be minutes off. */
  chainTime: () => Promise<bigint>;
  decimalsOf: (token: Address) => number;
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
  chainTime,
  decimalsOf,
}: CrossingSideOptions) {
  const { wrappedNative } = venue;

  const isNativeLike = (token: Address) =>
    token === zeroAddress || isAddressEqual(token, wrappedNative);

  /** The order of an account, as part of the transaction that is sent for it. */
  const signed = async (
    tx: PreparedTransaction,
    secret: Hex,
    moves: AccountStep[],
    {
      fee,
      sender,
      until,
      sells,
    }: {
      fee: bigint;
      sender: Sender | undefined;
      until: bigint;
      /** Whether a coin is sold for the fees. What that brings beyond them goes to whoever sends the order. */
      sells: boolean;
    },
  ): Promise<PreparedTransaction> => {
    const feeTo = sender?.address ?? zeroAddress;
    const key = privateKeyToAddress(secret);
    const steps = sender && sells ? [...moves, restTo(feeTo, fee)] : moves;
    const order = { key, steps, fee, feeTo, deadline: until, salt: freshSalt() };
    const { data } = await signedRun({ contract, chainId, order, secret });
    return { ...tx, fees: { ...tx.fees, relayerFee: fee }, run: { contract, data, feeTo } };
  };

  const quote = (
    { entered, ...wish }: Leaving & { fee: bigint },
    onFirst?: (priced: PricedCrossing) => void,
  ) => prices.price({ ...wish, paidOut: entered - moorFeeOf(entered) }, onFirst);

  const leave = ({
    agreed,
    receiver,
    wallet,
    ...leaving
  }: Leaving & {
    /** The price the user said yes to. */
    agreed: PricedCrossing;
    /** The wallet that sends it, where no relayer does. */
    wallet: Address | null;
    /** In 32 bytes; left out for the user's own private balance on the other chain. */
    receiver?: Hex;
  }) => {
    const { token, entered, toChain, take, takeDecimals, slippage } = leaving;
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

    /** The price to go by now, the best first. */
    const pricesFor = async (fee: bigint): Promise<PricedCrossing[]> => {
      if (agreed.wish.fee !== fee || Date.now() - pricedAt > FRESH_MS) {
        const again = await quote({ ...leaving, fee });
        if (!again) throw new NotPossibleError('No bridge carries that right now');
        return [again];
      }
      const best = await agreed.best;
      return best ? [best, agreed] : [agreed];
    };
    /** The way through the best bridge of this moment, unless the price has left what was agreed to. */
    const stepsFor = async (fee: bigint) => {
      let fault: unknown;
      for (const now of await pricesFor(fee))
        try {
          const way = await prices.take(now, { account, ...arrivalOf(crossing) });
          if (way.least < leastOf(agreedFee))
            throw new NotPossibleError('The price moved. Check the new one and try again.');
          taken = way;
          return way.steps;
        } catch (e) {
          fault = e;
        }
      throw fault;
    };
    const build: CrossingBuild = async (
      terms,
      sender = wallet ? { address: wallet } : undefined,
    ) => {
      const fee = terms?.relayerFee ?? 0n;
      if (!proved || !hold(proved)) proved = await withdraw({ token, amount: entered, crossing });
      try {
        const steps = await stepsFor(fee);
        return await signed(proved, secret, steps, {
          ...{ fee, sender, sells: !isNativeLike(token) },
          until: (await chainTime()) + (terms ? RELAYED_FOR : OWN_FOR),
        });
      } catch (e) {
        release(proved);
        throw e;
      }
    };
    /** Where the money of the order that was sent can end. `logs` are what the chain wrote down in that transaction. */
    const ends = (logs: BridgeLogs): BridgeEnds => {
      const { bridge, give, steps, arrives, least } = taken!;
      const order = { data: steps.at(-1)!.data, giveDecimals: decimalsOf(give), takeDecimals };
      return bridgeEnds(bridge, { logs, arrives, least, order });
    };
    return { crossing, account, build, bears, agreeTo, ends, taken: () => taken };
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
    holdsFee = () => false,
    isAlone = true,
    validFor,
  }: {
    secret: Hex;
    token: Address;
    amount: bigint;
    /** Whether the account has this fee in the native coin beside the coin itself. */
    holdsFee?: (fee: bigint) => boolean;
    /** False when the account has native coin that another order is for. */
    isAlone?: boolean;
    validFor?: bigint;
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
      const sold = isDirect || holdsFee(fee) ? null : await saleFor(fee);
      const costs = sold ? sold.sold : isDirect ? fee : 0n;
      if (amount <= costs) throw new FeesTooHighError();
      const forNative = sold ?? (isDirect ? undefined : 'held');
      const at: Arrival = { venue, account, token, amount, fee, ...(forNative && { forNative }) };
      const left = feeLeft(at);
      if (proved?.left !== left) {
        const tx = await deposit({ token, amount: left, ...(validFor && { validFor }) });
        proved = { left, tx };
      }
      const { tx } = proved;
      const reserve = token === zeroAddress ? undefined : await reserveOf(token);
      const steps = arrivalSteps(at, { deposit: tx, ...(reserve && { reserve }) });
      const sells = sold !== null && isAlone;
      return signed(tx, secret, steps, { fee, sender, until: tx.extData.deadline, sells });
    };
  };

  /**
   * Orders for money that is still on its way, signed now for the relayer that will send them once it is there (ADR-0072
   * C10). Of `amounts` one will be there, the most first. Each round is for the next of `fees`.
   */
  const waiting = ({
    secret,
    coins,
    fees,
    sender,
  }: {
    secret: Hex;
    coins: readonly { token: Address; amounts: readonly bigint[] }[];
    fees: readonly bigint[];
    sender: Sender;
  }) => {
    const native = coins.find(({ token }) => token === zeroAddress);
    const others = coins.filter((coin) => coin !== native);
    const held = native?.amounts[0] ?? 0n;
    // What a bridge gives back in the native coin pays the fee of the other coin too, if it is enough for both orders.
    const forOthers = (others.length > 0 && fees.findLast((fee) => held >= 2n * fee)) || 0n;
    const shared = { secret, isAlone: !native, validFor: WAITS_SECONDS };
    const ordersFor = (token: Address, amounts: readonly bigint[]) =>
      // The least comes first: whatever arrives, that one runs.
      amounts.toReversed().map((needs) => ({
        ...{ token, needs },
        build: putIn({ ...shared, token, amount: needs, holdsFee: (fee) => fee <= forOthers }),
      }));
    const orders = others.map(({ token, amounts }) => ordersFor(token, amounts));
    if (native)
      orders.push(
        ordersFor(
          zeroAddress,
          native.amounts.map((amount) => amount - forOthers),
        ),
      );

    return async (round: number) => {
      const signedNow: { token: Address; needs: bigint; tx: PreparedTransaction }[] = [];
      for (const { build, ...order } of orders.flatMap((o) => (round === 0 ? o : o.slice(0, 1))))
        try {
          signedNow.push({ ...order, tx: await build({ relayerFee: fees[round]! }, sender) });
        } catch (e) {
          if (!(e instanceof FeesTooHighError)) throw e;
        }
      return signedNow;
    };
  };

  return { quote, leave, putIn, waiting };
}
