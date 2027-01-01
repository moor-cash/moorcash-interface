import { BridgeRefusal } from './ask';
import type { BridgeName, BridgeOffer } from './ask';

/** What placing an order with each bridge takes, its approval included; measured on copies of the live chains. */
const GAS: Readonly<Record<BridgeName, bigint>> = {
  relay: 160_000n,
  mayan: 230_000n,
  debridge: 295_000n,
  lifi: 290_000n,
};
/** Their orders name an amount and no rate, and nobody says that giving them more brings more. */
const NAMES_AN_AMOUNT: ReadonlySet<BridgeName> = new Set(['relay']);
/** In thousandths: an offer that may pay out less than this part of what it says is no price to compare. */
const LEAST_SHARE = 995n;

export interface RankedOffer extends BridgeOffer {
  /** What is left of `arrives` once the bridge's fixed part and its gas are paid, in the same token. */
  left: bigint;
}

/** What an account has for its bridge after a sale: for sure, and when the price of now holds. */
export interface Sale {
  given: bigint;
  expected: bigint;
}

export interface BridgeCosts {
  /** Set when a sale comes first, so that the amount is not known to the last digit. */
  sale?: Sale;
  /** Unix time. */
  now: number;
  /** Of the chain the money leaves, in wei; 0 on Solana. */
  gasPrice: bigint;
  /** What an amount of that chain's native coin is worth in the token that arrives. */
  worth: (wei: bigint) => bigint;
}

/** An offer for `asked`, as it would be for `amount`. Close enough to rank by; the order itself is asked for anew. */
export const scaledOffer = (offer: BridgeOffer, amount: bigint, asked: bigint): BridgeOffer => ({
  ...offer,
  arrives: (offer.arrives * amount) / asked,
  least: (offer.least * amount) / asked,
});

/** An offer for `asked`, as it is when a sale comes first: only what is sure to come is counted on. */
export const offerFor = (
  offer: BridgeOffer,
  asked: bigint,
  { given, expected }: Sale,
): BridgeOffer => ({
  ...scaledOffer(offer, NAMES_AN_AMOUNT.has(offer.bridge) ? given : expected, asked),
  least: scaledOffer(offer, given, asked).least,
});

export const leftOf = (
  offer: BridgeOffer,
  { gasPrice, worth }: Pick<BridgeCosts, 'gasPrice' | 'worth'>,
): bigint => offer.arrives - worth(offer.fixed + GAS[offer.bridge] * gasPrice);

/** The offers worth taking, the one that leaves the most first (ADR-0072 C6). */
export function cheapestFirst(offers: readonly BridgeOffer[], costs: BridgeCosts): RankedOffer[] {
  return offers
    .filter(
      (offer) =>
        offer.least * 1000n >= offer.arrives * LEAST_SHARE &&
        (offer.until === null || offer.until > costs.now) &&
        !(costs.sale && offer.bridge === 'lifi'),
    )
    .map((offer) => {
      const counted = costs.sale ? offerFor(offer, costs.sale.expected, costs.sale) : offer;
      return { ...offer, left: leftOf(counted, costs) };
    })
    .filter(({ left }) => left > 0n)
    .sort((a, b) =>
      a.left === b.left
        ? (a.seconds ?? Infinity) - (b.seconds ?? Infinity)
        : a.left > b.left
          ? -1
          : 1,
    );
}

/**
 * The best real order. `ranked` are prices, for which the bridges heard neither the amount nor an address; `ask` gets
 * the order itself from one of them. Nobody else is asked as long as that order is as good as the next price.
 */
export async function takeCheapest<Real extends { left: bigint }>(
  ranked: readonly RankedOffer[],
  ask: (bridge: BridgeName) => Promise<Real>,
): Promise<Real> {
  let best: Real | undefined;
  for (const { bridge, left } of ranked) {
    if (best && best.left >= left) break;
    try {
      const real = await ask(bridge);
      if (!best || real.left > best.left) best = real;
    } catch {
      // A bridge that refuses or is silent now leaves its place to the next one.
    }
  }
  if (!best) throw new BridgeRefusal('No bridge carries that right now.');
  return best;
}
