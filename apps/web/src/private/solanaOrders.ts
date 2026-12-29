import {
  MAX_ORDER_ROUTE_BYTES,
  SOL_MINT,
  moorFeeOf,
  newSolanaOrder,
  routeMiddle,
  solanaOrderAddress,
  solanaOrderRefund,
  solanaOrderTerms,
} from '@moor/shielded';
import type {
  FeeLaneTerms,
  NotedOrder,
  PreparedTransaction,
  PublicTransfer,
  Scanner,
  ShieldedKeys,
  SolanaKey,
  SolanaOrderTerms,
  SolanaOrdersRef,
  TransactionBuilder,
} from '@moor/shielded';
import { moorSolanaOrdersAbi } from '@moor/contracts';
import { fromBase58, isOnCurve, toBase58 } from '@moor/shielded/solana';
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  keccak256,
  parseEventLogs,
  size,
  toHex,
  zeroAddress,
} from 'viem';
import type { Address, Hex, PublicClient } from 'viem';

import { bridgeQuote, orderState, type BridgeToken } from '../lib/bridge';
import { NO_ROUTE } from '../lib/market';
import { minOutFor } from '../lib/split';
import { fromUnits } from '../lib/units';
import { SOLANA_ADDRESS_HINT } from '../lib/walletAddress';
import type { Done, LocalRelay, LocalToken, Progress } from './localPool';
import { priceSale, salePath } from './feeRoute';
import type { PaymentPlan } from './paymentPlan';
import type { Sent, Way } from './paymentSteps';
import { NotPossibleError } from './refusals';
import type { Route } from './route';

/**
 * Swaps from the private balance to a token in a Solana wallet (ADR-0058): a withdrawal to a one-time address whose terms
 * sell what it holds for the chain's stablecoin and give that to the bridge, all in the withdrawal's own transaction.
 */

/** How long a quote stands for the swap it was shown for. */
const FRESH_MS = 60_000;
/** How long a swap waits, on its button, for the money to arrive. The bridge usually takes a few seconds. */
const ARRIVAL_MS = 60_000;
const ARRIVAL_POLL_MS = 1_500;
/** Stablecoins in the question that only wants a token's name back. */
const LOOKUP_AMOUNT = 100n;
const BRIDGE_FEE_ABI = [
  {
    type: 'function',
    name: 'globalFixedNativeFee',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint88' }],
  },
] as const;

export type SolanaQuote = {
  token: BridgeToken;
  /** What arrives at the price of now, and the least an order is placed for. */
  out: number;
  least: number;
  /** Dollars for one whole token. */
  price: number | null;
  /** In the token sold. */
  moorFee: number;
  /** The bridge's own fixed fee, in the native coin. */
  bridgeFee: number;
  seconds: number | null;
  /** For the engine alone: what the order's terms are made from. */
  priced: PricedOrder;
};
type PricedOrder = {
  entered: bigint;
  fee: bigint;
  maxBridgeFee: bigint;
  feeSale?: { sold: bigint; path: Hex };
  stablePath?: Hex;
  minStable: bigint;
  minTake: bigint;
  at: number;
};

export type SolanaSwapParams = {
  from: LocalToken;
  amount: string;
  /** The wallet on Solana, as people write it. */
  to: string;
  slippage: number;
  quote: SolanaQuote;
};
export type SolanaSwapDone = Done & {
  /** What the order brings, in the token bought. Zero while it is still waiting at `waiting`. */
  bought: number;
  state: OpenOrder['state'] | 'arrived';
};

/** How an order ended: its money arrived, or went back into the private balance. */
export type OrderEnd = 'arrived' | 'back';
/** A swap to Solana whose money has not arrived. */
export type OpenOrder = {
  /** Its one-time address. */
  id: Address;
  /** `waiting` was never placed, `open` is with the bridge, `returned` came back to its one-time address. */
  state: 'waiting' | 'open' | 'cancelled' | 'returned';
  sold: number;
  from: LocalToken;
  /** SOL is a line of ones. */
  mint: string;
  to: string;
  hash?: string;
  /** What came back, which is the stablecoin the order was paid in and not the token sold. */
  back?: { amount: number; token: LocalToken };
};

export type SolanaOrdering = ReturnType<typeof solanaOrdering>;

/** The first two digits of an amount: near enough for a price, and no name for the transaction that follows. */
export function roughly(amount: bigint): bigint {
  const rest = 10n ** BigInt(Math.max(amount.toString().length - 2, 0));
  return (amount / rest) * rest;
}

export const mintKey = (mint: string): SolanaKey => {
  const key = fromBase58(mint);
  return /^0x0+$/.test(key) ? SOL_MINT : key;
};

export function solanaOrdering<Wallet>({
  chainId,
  orders,
  dlnSource,
  read,
  keys,
  scanner,
  builder,
  tokenAddress,
  tokenOf,
  decimalsOf,
  spendUnits,
  wei,
  quoteRoute,
  planPayment,
  pay,
  mergeFor,
  firstFee,
  wayOf,
  beforePaying,
  callFromWallet,
  confirmed,
  isClosed,
}: {
  chainId: number;
  orders: SolanaOrdersRef;
  dlnSource: Address;
  /** Waits out a lost connection. */
  read: PublicClient;
  keys: ShieldedKeys;
  scanner: Scanner;
  builder: TransactionBuilder;
  tokenAddress: (token: LocalToken) => Address;
  tokenOf: (address: Address) => LocalToken | null;
  decimalsOf: (token: LocalToken) => number;
  spendUnits: (token: LocalToken, amount: string) => bigint;
  wei: (amount: number) => bigint;
  quoteRoute: (from: Address, to: Address, amount: bigint) => Promise<Route | null>;
  planPayment: (kind: 'withdraw', token: LocalToken, amount: bigint, fee: bigint) => PaymentPlan;
  pay: (
    progress: Progress,
    plan: () => PaymentPlan,
    merge: (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    build: (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    way: Way<Wallet>,
  ) => Promise<Sent>;
  mergeFor: (
    token: LocalToken,
  ) => (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>;
  firstFee: (relay: LocalRelay | null | undefined) => bigint;
  /** How an action goes out, asked at the press. */
  wayOf: (relay: LocalRelay | null | undefined) => Way<Wallet>;
  /** Runs before the first proof: prices the fee for merges, and checks the wallet's gas when it is the sender. */
  beforePaying: (
    progress: Progress,
    token: LocalToken,
    fee: bigint,
    way: Way<Wallet>,
  ) => Promise<void>;
  /** Takes the wallet connected at the press, and gives what sends a call from it and waits for it. */
  callFromWallet: () => (
    call: { to: Address; data: Hex },
    what: string,
    progress: Progress,
  ) => Promise<Hex>;
  confirmed: (hash: Hex) => ReturnType<PublicClient['getTransactionReceipt']>;
  isClosed: () => boolean;
}) {
  const settled = settledOrders(keys);
  const { wrappedNative, stable } = orders;
  const paysAsIs = (token: Address) =>
    token === zeroAddress || isAddressEqual(token, wrappedNative);

  let fixedFee: Promise<bigint> | null = null;
  const readFixedFee = () =>
    (fixedFee ??= read
      .readContract({
        address: dlnSource,
        abi: BRIDGE_FEE_ABI,
        functionName: 'globalFixedNativeFee',
      })
      .catch((e: unknown) => {
        fixedFee = null;
        throw e;
      }));

  /** What selling `token` for `owed` of the native coin takes, with a little to spare. */
  const saleFor = async (token: Address, owed: bigint) => {
    const probe = await quoteRoute(wrappedNative, token, owed);
    const priced =
      probe &&
      (await priceSale(owed, probe.amountOut, (amountIn) =>
        quoteRoute(token, wrappedNative, amountIn),
      ));
    if (!priced) throw new NotPossibleError('No pool sells this token for the fees right now');
    return { sold: priced.sold, path: salePath(token, wrappedNative, priced.result) };
  };

  const price = async (
    from: LocalToken,
    entered: bigint,
    mint: string,
    fee: bigint,
    slippage: number,
  ): Promise<SolanaQuote> => {
    const token = tokenAddress(from);
    const moorFee = moorFeeOf(entered);
    const maxBridgeFee = await readFixedFee();
    const owed = fee + maxBridgeFee;
    const asIs = paysAsIs(token);
    const feeSale = asIs || owed === 0n ? undefined : await saleFor(token, owed);
    const left = entered - moorFee - (feeSale?.sold ?? owed);
    if (left <= 0n) throw new NotPossibleError('The fees are more than that');
    const route = isAddressEqual(token, stable)
      ? null
      : await quoteRoute(asIs ? wrappedNative : token, stable, left);
    if (!route && !isAddressEqual(token, stable)) throw new Error(NO_ROUTE);
    const stablePath = route && salePath(asIs ? wrappedNative : token, stable, route);
    // The order travels in the withdrawal's own memos, and a launchpad's route is too long for them.
    const middles = [feeSale?.path, stablePath].map((path) => (path ? size(routeMiddle(path)) : 0));
    if (middles[0]! + middles[1]! > MAX_ORDER_ROUTE_BYTES)
      throw new NotPossibleError(`Swap it for ${tokenOf(zeroAddress) ?? 'ETH'} first`);
    const give = route?.amountOut ?? left;
    const minStable = route ? minOutFor(give, slippage) : give;
    const asked = roughly(give);
    const bridge = await bridgeQuote({ chainId, stable, amount: asked, mint });
    const takeFor = (amount: bigint) => (bridge.out * amount) / asked;
    const minTake = takeFor(minStable);
    if (minTake === 0n) throw new NotPossibleError('Too little to send to Solana');
    const show = (amount: bigint) => fromUnits(amount, bridge.token.decimals);
    return {
      token: bridge.token,
      out: show(takeFor(give)),
      least: show(minTake),
      price: bridge.price,
      moorFee: fromUnits(moorFee, decimalsOf(from)),
      bridgeFee: fromUnits(maxBridgeFee, 18),
      seconds: bridge.seconds,
      priced: {
        entered,
        fee,
        maxBridgeFee,
        ...(feeSale && { feeSale }),
        ...(stablePath && { stablePath }),
        minStable,
        minTake,
        at: Date.now(),
      },
    };
  };

  const orderIn = (logs: Parameters<typeof parseEventLogs>[0]['logs'], account: Address) =>
    parseEventLogs({ abi: moorSolanaOrdersAbi, eventName: 'Placed', logs }).find(
      (log) =>
        isAddressEqual(log.address, orders.address) && isAddressEqual(log.args.account, account),
    )?.args;

  /** Watches an order until it arrives or fails, or for as long as a button can be kept waiting. */
  const outcomeOf = async (orderId: Hex) => {
    const until = Date.now() + ARRIVAL_MS;
    while (Date.now() < until && !isClosed()) {
      const state = await orderState(orderId).catch(() => 'open' as const);
      if (state !== 'open') return state;
      await new Promise((resolve) => setTimeout(resolve, ARRIVAL_POLL_MS));
    }
    return 'open';
  };

  type Ours = PublicTransfer & { order: NotedOrder };
  /** This account's orders whose money this device has not seen arrive, newest first. */
  const unsettled = () =>
    scanner
      .transfers()
      .reverse()
      .filter(
        (t): t is Ours =>
          t.order !== undefined &&
          isAddressEqual(t.order.contract, orders.address) &&
          !settled.end(t.account),
      );
  const termsOf = (t: Ours) => solanaOrderTerms(t.order, orders, keys.spending);

  /** Its order at the bridge, from the withdrawal's own transaction where that placed it. */
  const placedId = async (t: Ours): Promise<Hex | null> => {
    const receipt = t.transactionHash && (await confirmed(t.transactionHash).catch(() => null));
    const own = receipt && orderIn(receipt.logs, t.account);
    if (own) return own.orderId;
    const id = await read.readContract({
      address: orders.address,
      abi: moorSolanaOrdersAbi,
      functionName: 'orderOf',
      args: [termsOf(t)],
    });
    return /^0x0+$/.test(id) ? null : id;
  };

  const find = (id: Address) => {
    const found = unsettled().find((t) => t.account === id);
    if (!found) throw new Error('This swap has already arrived.');
    return found;
  };

  /** Orders whose address was empty at the last look. Not kept: a node behind the others also finds nothing there. */
  const gone = new Set<Address>();
  /** What an order's address holds of the user's: the token withdrawn, or what the order gave once it was placed. */
  const waitsAt = async (t: Ours, placed: boolean) => {
    const token = placed ? stable : t.order.token;
    return { token, amount: await heldAt(token, t.account) };
  };

  const heldAt = (token: Address, account: Address) =>
    token === zeroAddress
      ? read.getBalance({ address: account })
      : read.readContract({
          address: token,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [account],
        });

  return {
    /** How an order ended, or null while its money is still to arrive. */
    endOf: (order: Address): OrderEnd | null =>
      settled.end(order) ?? (gone.has(order) ? 'back' : null),
    /** What is wrong with a wallet on Solana, in words for its field; null when money can go there. */
    checkWallet: (to: string): string | null => {
      try {
        return isOnCurve(fromBase58(to.trim())) ? null : SOLANA_ADDRESS_HINT.notWallet;
      } catch {
        return SOLANA_ADDRESS_HINT.format;
      }
    },
    /** The token at an address there, by the bridge's own list; it says so when nobody trades it. */
    tokenAt: async (mint: string): Promise<BridgeToken> => {
      const amount = LOOKUP_AMOUNT * 10n ** BigInt(decimalsOf(tokenOf(stable) ?? ''));
      return (await bridgeQuote({ chainId, stable, amount, mint })).token;
    },
    /** `relayFee` in the native coin. Null for an amount of nothing. */
    quote: async (
      from: LocalToken,
      amount: string,
      mint: string,
      slippage: number,
      relayFee = 0,
    ): Promise<SolanaQuote | null> => {
      const entered = spendUnits(from, amount);
      return entered > 0n ? price(from, entered, mint, wei(relayFee), slippage) : null;
    },
    swap: async (
      { from, amount, to, slippage, quote }: SolanaSwapParams,
      progress: Progress,
      relay?: LocalRelay | null,
    ): Promise<SolanaSwapDone> => {
      const way = wayOf(relay);
      const entered = spendUnits(from, amount);
      const receiver = fromBase58(to.trim());
      const { mint, decimals } = quote.token;
      const fee = firstFee(relay);
      await beforePaying(progress, from, fee, way);
      const { tx, ...done } = await pay(
        progress,
        () => planPayment('withdraw', from, entered, fee),
        mergeFor(from),
        async (_, terms) => {
          const now = terms?.relayerFee ?? 0n;
          let priced = quote.priced;
          if (priced.fee !== now || priced.entered !== entered || Date.now() - priced.at > FRESH_MS)
            priced = (await price(from, entered, mint, now, slippage)).priced;
          // A pricier relayer was agreed to on its own. Whatever else moved has to stay within the price protection.
          if (priced.minTake < minOutFor(quote.priced.minTake, slippage) && priced.fee <= fee)
            throw new NotPossibleError('The price moved. Check the new one and try again.');
          const order = newSolanaOrder({
            ...priced,
            orders,
            spending: keys.spending,
            token: tokenAddress(from),
            paidOut: entered - moorFeeOf(entered),
            takeToken: mintKey(mint),
            receiver,
          });
          return builder.withdrawToSolana({ amount: entered, orders, terms: order });
        },
        way,
      );
      const terms = tx.solanaOrder!.terms;
      const account = solanaOrderAddress(orders, terms);
      const receipt = await confirmed(done.txHash as Hex).catch(() => null);
      const order = receipt && orderIn(receipt.logs, account);
      const waiting = account;
      if (receipt && !order) return { ...done, bought: 0, state: 'waiting', waiting };
      const bought = fromUnits(order?.take ?? terms.minTake, decimals);
      // Without a receipt nobody knows yet whether it was placed; the list of open orders asks again.
      if (!order) return { ...done, bought, state: 'open', waiting };
      progress('Arriving on Solana');
      const state = await outcomeOf(order.orderId);
      if (state !== 'arrived') return { ...done, bought, state, waiting };
      settled.add(account, 'arrived');
      return { ...done, bought, state };
    },
    /** Every swap to Solana that has not arrived, newest first. */
    open: async (): Promise<OpenOrder[]> => {
      const found = await Promise.all(
        unsettled().map(async (t): Promise<OpenOrder | null> => {
          const orderId = await placedId(t);
          const state = orderId ? await orderState(orderId) : 'waiting';
          if (state === 'arrived') {
            settled.add(t.account, 'arrived');
            return null;
          }
          let back: OpenOrder['back'];
          if (state === 'waiting' || state === 'returned') {
            const { token, amount } = await waitsAt(t, orderId !== null);
            if (amount === 0n) {
              gone.add(t.account);
              return null;
            }
            const name = tokenOf(token);
            if (state === 'returned' && name)
              back = { amount: fromUnits(amount, decimalsOf(name)), token: name };
          }
          gone.delete(t.account);
          const from = tokenOf(t.token) ?? 'token';
          return {
            id: t.account,
            state,
            sold: fromUnits(t.amount, decimalsOf(from)),
            from,
            mint: toBase58(t.order.takeToken),
            to: toBase58(t.order.receiver),
            ...(t.transactionHash && { hash: t.transactionHash }),
            ...(back && { back }),
          };
        }),
      );
      return found.filter((o) => o !== null);
    },
    /** Places an order a relayer left waiting. The wallet that does it is paid the relayer's part. */
    place: async (id: Address, progress: Progress): Promise<Hex> => {
      const send = callFromWallet();
      const terms = termsOf(find(id));
      const call = { abi: moorSolanaOrdersAbi, functionName: 'place', args: [terms] } as const;
      await read.simulateContract({ address: orders.address, ...call }).catch((e: unknown) => {
        throw new Error('The price moved too far for this swap. Take the money back instead.', {
          cause: e,
        });
      });
      return send({ to: orders.address, data: encodeFunctionData(call) }, 'The swap', progress);
    },
    /** Puts the money of an order that was never placed, or came back, into the private balance again. */
    takeBack: async (id: Address, progress: Progress): Promise<Hex> => {
      const send = callFromWallet();
      const found = find(id);
      const terms: SolanaOrderTerms = termsOf(found);
      const { token, amount } = await waitsAt(found, (await placedId(found)) !== null);
      if (amount === 0n) throw new Error('This money is no longer waiting.');
      // The bridge gives its fixed fee back as the native coin. Next to a token it can only go to the sender.
      const fee = token === zeroAddress ? 0n : await heldAt(zeroAddress, id);
      const tx = await builder.deposit({ token, amount });
      try {
        const call = await solanaOrderRefund({
          chainId,
          contract: orders.address,
          terms,
          spending: keys.spending,
          tx,
          fee,
          deadline: tx.extData.deadline,
        });
        const hash = await send(call, 'The refund', progress);
        settled.add(id, 'back');
        return hash;
      } finally {
        builder.release(tx);
      }
    },
  };
}

const SETTLED_KEY = 'moor.orders.settled';
/** Far more than anyone has open; the oldest are only asked about once more. */
const SETTLED_KEPT = 500;
/** After the mark of an order whose money went back into the private balance. */
const BACK = '<';

/**
 * The orders this device has seen arrive, so the bridge is not asked about all of an account's orders together on every
 * visit. Kept as marks that say nothing without the account's own keys.
 */
export function settledOrders(keys: Pick<ShieldedKeys, 'ivk'>) {
  const mark = (order: Address) =>
    keccak256(toHex(`moor/order-mark/${keys.ivk}/${order.toLowerCase()}`)).slice(2, 18);
  const load = (): string[] => {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTLED_KEY) ?? '[]') as unknown;
      return Array.isArray(saved) ? saved.filter((m) => typeof m === 'string') : [];
    } catch {
      return [];
    }
  };
  let marks = load();
  return {
    end: (order: Address): OrderEnd | null => {
      const own = mark(order);
      if (marks.includes(own)) return 'arrived';
      return marks.includes(own + BACK) ? 'back' : null;
    },
    add: (order: Address, end: OrderEnd) => {
      const own = end === 'back' ? mark(order) + BACK : mark(order);
      marks = [...new Set([...load(), own])].slice(-SETTLED_KEPT);
      try {
        localStorage.setItem(SETTLED_KEY, JSON.stringify(marks));
      } catch {
        // Without storage the bridge is asked again next time.
      }
    },
  };
}
