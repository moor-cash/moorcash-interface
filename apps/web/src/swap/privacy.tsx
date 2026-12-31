import { useEffect, useState } from 'react';
import { useSession, type Settings } from '../lib/session';
import {
  AUTO_RELAYER,
  chainOf,
  drawRelayers,
  feeAmount,
  feePct,
  fmt,
  relayerBand,
  relayerFee,
  relayerOf,
  poolLive,
  type ChainId,
  type RelayerChoice,
  type Symbol,
  usd,
  usdOf,
} from '../lib/market';
import { untilAnswered } from '../lib/keepAsking';
import { poolChain } from '../lib/poolChains';
import { useRegistry } from '../lib/registry';
import { swapRelayFees } from '../lib/split';
import { plainSymbol } from '../lib/tokens';
import type { LocalQuote, LocalSwapPlan, OwnFee } from '../private/localPool';

/**
 * Who submits one private action, as it applies now; see useRelay. The relayer is always paid in the chain's native
 * coin; whether that comes from a private note of it or out of the amount is the plan's to say (OwnFee).
 */
export type Relay = Pick<Settings, 'relay' | 'relayerId'> & {
  chain: ChainId;
  native: Symbol;
  /**
   * Native coin the relayer takes for the whole action (every transaction); 0 when the wallet sends. With the automatic
   * pick before its draw, the highest fee among those drawn from, so balance checks hold whichever relayer it is.
   */
  fee: number;
  transactions: number;
  /** The setting is "Choose automatically": the relayer is drawn per transaction, each with the same chance. */
  auto: boolean;
  /** Lowest fee per transaction the action may cost; below fee / transactions only for an automatic pick not yet drawn. */
  feeFrom: number;
  /** The drawn order to try relayers in (drawRelay), kept for the whole transaction; null until drawn or when pinned. */
  order: RelayerChoice[] | null;
  /**
   * Set when the saved setting asks for a relayer but none can send this action. It is then blocked: the review offers
   * sending from the wallet as a separate choice (walletChoice), never as a silent switch.
   */
  fallback: 'no-relayer' | 'no-native' | null;
  /** The chain has no Moor pool yet, so no relayer has quoted a fee and nothing can be sent. */
  noPool?: true;
};

/**
 * The relay setting for the current chain, for an action of `transactions` withdrawals. When no relayer quotes the
 * native coin, or only a private native balance could pay one and it falls short, it is priced as a wallet send with
 * `fallback` set, and the saved setting is left alone; a relayer is used again as soon as both hold.
 */
export function useRelay(transactions = 1): Relay {
  const { chain, settings, privateBalance, localPool } = useSession();
  useRegistry();
  const native = chainOf(chain).native;
  const auto = settings.relayerId === AUTO_RELAYER;
  const base = {
    chain,
    native,
    relayerId: settings.relayerId,
    transactions,
    auto,
    feeFrom: 0,
    order: null,
  };
  if (settings.relay === 'self') return { ...base, relay: 'self', fee: 0, fallback: null };
  if (!poolLive(chain)) return { ...base, relay: 'network', fee: 0, fallback: null, noPool: true };
  if (!relayerOf(chain, settings.relayerId, native))
    return { ...base, relay: 'self', fee: 0, fallback: 'no-relayer' };
  const band = auto ? relayerBand(chain, native) : [];
  const highest = band.at(-1)?.fee ?? relayerFee(chain, native, settings.relayerId);
  const fee = highest * transactions;
  const feeFromAmount = localPool ? localPool.feeFromAmount : !!poolChain(chain)?.feeForwarder;
  if (!feeFromAmount && fee > (privateBalance[native] ?? 0) + 1e-12)
    return { ...base, relay: 'self', fee: 0, fallback: 'no-native' };
  return { ...base, relay: 'network', fee, feeFrom: band[0]?.fee ?? highest, fallback: null };
}

/**
 * Fixes the relayer for one action when the review opens: with the automatic pick, a fresh draw whose first relayer
 * sets the fee shown and charged. The order is kept, so submitting tries the relayer that was shown first
 * (RelayClient.submit(request, order)). An action priced as several transactions is not drawn here, so its review
 * shows the band and checks the balance at its top.
 */
export function drawRelay(relay: Relay): Relay {
  if (relay.relay !== 'network' || !relay.auto || relay.transactions > 1) return relay;
  const order = drawRelayers(relay.chain, relay.native);
  const first = order[0];
  if (!first) return relay;
  return {
    ...relay,
    order,
    relayerId: first.id,
    fee: first.fee * relay.transactions,
    feeFrom: first.fee,
  };
}

/** How often an open form prices the relayer fee in its token again. */
const FEE_REPRICE_MS = 30_000;
/** And when nobody told it. */
const FEE_AGAIN_MS = 5_000;

/**
 * Prices the relayer fee in the tokens a form moves, so its plan can take the fee out of the amount. True while the
 * first price is on its way: until then the plan does not know which side pays.
 */
export function useFeePricing(relayFee: number, ...tokens: Symbol[]): boolean {
  const { localPool } = useSession();
  const [tick, setTick] = useState(0);
  const [priced, setPriced] = useState<{ pool: unknown; key: string } | null>(null);
  const key = [relayFee, ...tokens].join();
  const needed = !!localPool?.feeFromAmount && relayFee > 0;
  useEffect(() => {
    if (!localPool || !needed) return;
    let live = true;
    let again: number | undefined;
    const [fee, ...of] = key.split(',');
    // The next price is asked for only once this one is in: a slow network would otherwise never settle.
    const settleFor = (ms: number) => () => {
      if (!live) return;
      setPriced({ pool: localPool, key });
      again = window.setTimeout(() => setTick((t) => t + 1), ms);
    };
    untilAnswered(() => localPool.priceRelayFee(Number(fee), ...of), { wanted: () => live }).then(
      settleFor(FEE_REPRICE_MS),
      settleFor(FEE_AGAIN_MS),
    );
    return () => {
      live = false;
      window.clearTimeout(again);
    };
  }, [localPool, needed, key, tick]);
  return needed && (priced?.pool !== localPool || priced?.key !== key);
}

/** What the relayers of one action take, in the coin it is paid with; `from` is the low end before the draw. */
export type RelayerPart = { amount: number; token: Symbol; from?: number };

/**
 * The relayers' part of an action of `transactions` transactions. `ownFee` is the plan's, made for a fee of
 * `plannedFee` each; a relayer drawn since may charge less. `once` is what one of them takes besides, in the native coin.
 */
export function relayerPart(
  relay: Relay,
  transactions: number,
  ownFee?: { fee: OwnFee; token: Symbol; plannedFee: number } | null,
  once = 0,
): RelayerPart {
  if (relay.relay !== 'network') return { amount: 0, token: relay.native };
  const each = ownFee
    ? (ownFee.fee.fromPaid + ownFee.fee.onTop) / (ownFee.plannedFee || 1)
    : transactions;
  return {
    amount: relay.fee * each + once,
    token: ownFee ? ownFee.token : relay.native,
    ...(relay.auto && !relay.order && { from: relay.feeFrom * each + once }),
  };
}

/**
 * What the relayers of a swap take and in which coin. The swap's own fee comes out of the coin sold where the quote says
 * so, and is otherwise the native coin's, paid by the route or by a private note. `inNative` is what such a note needs.
 */
export function swapFeeParts({
  relay,
  relayFee,
  from,
  quote,
  plan,
}: {
  relay: Relay;
  relayFee: number;
  from: Symbol;
  quote: LocalQuote | null;
  plan: LocalSwapPlan | null;
}): {
  swap: RelayerPart;
  /** Combining notes before the swap, where that is paid in the coin sold. */
  merges: RelayerPart | null;
  /** The private sends after a swap that paid its own fee in the coin sold. */
  later: RelayerPart | null;
  inNative: number;
} {
  const inSold = (fee: OwnFee) => relayerPart(relay, 0, { fee, token: from, plannedFee: relayFee });
  const { ownFee = null, merges = 0, followUpSends = 0, accountFee = 0 } = plan ?? {};
  const taken = quote?.relayerTakes;
  const combined = ownFee && merges > 0 ? inSold(ownFee) : null;
  if (taken !== undefined)
    return {
      swap: inSold({ fromPaid: taken, onTop: 0 }),
      merges: combined,
      later: followUpSends > 0 ? relayerPart(relay, followUpSends) : null,
      inNative: 0,
    };
  // Every transaction pays its relayer: merges first, the swap, then one follow-up send per three extra addresses.
  const transactions = merges + 1 + followUpSends;
  return {
    swap: relayerPart(relay, transactions - (ownFee ? merges : 0), null, accountFee),
    merges: combined,
    later: null,
    inNative: plan?.inRoute ? 0 : swapRelayFees(relayFee, transactions) + accountFee,
  };
}

/** The same for the history, which keeps one figure: what went to relayers in the coin that paid for the swap itself. */
export function swapFeePaid(asked: Parameters<typeof swapFeeParts>[0]): RelayerPart {
  const { swap, merges, later } = swapFeeParts(asked);
  const same = [swap, merges, later].filter((part) => part?.token === swap.token);
  return { amount: same.reduce((sum, part) => sum + part!.amount, 0), token: swap.token };
}

const noRelayReason = ({ fallback, native }: Relay) =>
  fallback === 'no-native'
    ? `No ${native} in your private balance for the relayer fee.`
    : fallback === 'no-relayer'
      ? 'No relayer is available right now.'
      : null;

/** Under the form, when no relayer can send this one: what is wrong and where the way out is. */
export const fallbackNote = (relay: Relay) => {
  const reason = noRelayReason(relay);
  if (!reason) return null;
  return relay.fallback === 'no-native'
    ? `${reason} Add some, or choose to send it from your wallet in the review.`
    : `${reason} You can still send it from your wallet in the review.`;
};

/** What the review's blocked confirm says, and the warning above the separate "Send from my wallet" control. */
export type WalletChoice = { reason: string; warning: string };

/**
 * Set when no relayer can send this action. The review then keeps its confirm blocked with `reason` and sends only
 * when the user presses "Send from my wallet", after reading that their wallet gets linked to the transaction.
 */
export function walletChoice(relay: Relay, walletShort: string): WalletChoice | undefined {
  const reason = noRelayReason(relay);
  if (!reason) return undefined;
  return {
    reason:
      relay.fallback === 'no-native'
        ? `No private ${relay.native} for the relayer fee`
        : 'No relayer available',
    warning:
      relay.fallback === 'no-relayer'
        ? `No relayer: anyone can see ${walletShort} sent it.`
        : `${reason} Sending it from your wallet links ${walletShort} to this transaction, and anyone can see that link onchain.`,
  };
}

/**
 * The line above a form's button when the relayer fee cannot be paid, which the user can mend. With no relayer at all
 * there is nothing to do about it, and the fee details say who shows as the sender.
 */
export const missingFeeNote = (relay: Relay, walletShort: string) =>
  relay.fallback === 'no-native' ? walletChoice(relay, walletShort)?.warning : undefined;

/** Closing clause for private actions: who appears as the sender depends on the relay setting. */
export const senderNote = (relay: Settings['relay']) =>
  relay === 'self'
    ? ' Your wallet sends it, so it is shown as the sender.'
    : ' A relayer sends it, so your wallet is not shown.';

/**
 * One line for the fees. The Moor fee and the relayer fee stay separate words because different parties earn them.
 */
export function feeNote(relay: Relay, { moorRate = 0, pool = false, transactions = 1 } = {}) {
  const taken = [
    ...(moorRate > 0 ? [`a ${feePct(moorRate)} Moor fee`] : []),
    ...(pool ? ['the pool fee'] : []),
  ];
  const moor = taken.length ? `Includes ${taken.join(' and ')}.` : '';
  if (relay.relay === 'self') return moor || 'No fees.';
  if (relay.noPool)
    return `${moor ? `${moor} ` : ''}Relayer fee: quoted once this chain has a Moor pool.`;
  const each = relay.fee / transactions;
  // An automatic pick not yet drawn can land on any of those that go first.
  const undrawn = relay.auto && !relay.order && relay.feeFrom < each;
  const per = undrawn
    ? `${fmt(relay.feeFrom, 6)}–${fmt(each, 6)} ${relay.native}`
    : `${fmt(each, 6)} ${relay.native}`;
  const amount =
    transactions > 1
      ? `${per} per withdrawal${undrawn ? '' : ` (${fmt(relay.fee, 6)} ${relay.native} in all)`}`
      : per;
  const exact = !undrawn
    ? ''
    : transactions > 1
      ? ' Each withdrawal gets its own relayer and fee when it is sent.'
      : ' The exact fee is in the review.';
  return `${moor ? `${moor} ` : ''}Relayer fee: ${amount}.${exact}`;
}

/** A withdrawal's fee line: the Moor fee comes out of the amount entered, the relayer fee as everywhere else. */
export function withdrawFeeNote(relay: Relay, rate: number) {
  const moor = `Moor fee: ${feePct(rate)} of the amount entered.`;
  return relay.relay === 'self' ? moor : `${moor} ${feeNote(relay)}`;
}

type FeePart = { amount: number; token: Symbol };

/**
 * The summary's fee: every known fee in dollars. `pending` marks a relayer fee not quoted yet, `upTo` one that is the
 * highest fee among those drawn from until the relayer is known.
 */
export function feeSummary(
  parts: FeePart[],
  { pending = false, upTo = false, label = 'Fee' } = {},
) {
  const due = parts.filter((p) => p.amount > 0);
  if (due.length === 0) return pending ? 'Relayer fee pending' : 'No fees';
  // Dollars where there is a price, the token's own amount where there is none, so no part of the fee goes unsaid.
  const priced = due.flatMap((p) => usdOf(p.amount, p.token) ?? []);
  const total = priced.reduce((s, v) => s + v, 0);
  const unpriced = new Map<Symbol, number>();
  for (const { amount, token } of due)
    if (usdOf(amount, token) === null) unpriced.set(token, (unpriced.get(token) ?? 0) + amount);
  const shares = [...unpriced].map(
    ([token, amount]) => `${feeAmount(amount)} ${plainSymbol(token)}`,
  );
  if (priced.length > 0) shares.unshift(total < 0.01 ? '<$0.01' : usd(total));
  return `${label} ${upTo ? 'up to ' : ''}${shares.join(' + ')}${pending ? ' + relayer' : ''}`;
}
