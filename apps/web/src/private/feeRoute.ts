import { encodeSwapPath, type SwapHop } from '@moor/circuits';
import {
  decodeAbiParameters,
  encodeFunctionData,
  maxUint256,
  pad,
  parseAbi,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import {
  AMOUNT_MARKER,
  approve,
  call,
  CALLS_TYPE,
  callsHop,
  NONE,
  unwrap,
  v4Calls,
  type Call,
  type LaunchpadVenue,
} from './launchpads';
import { bestLeg, type Leg, type Route } from './route';

/**
 * A relayer paid out of the amount that moves, not from a private ETH note (ADR-0049). A swap pays from its own route:
 * where the route passes through WETH the fee is taken from it there, and a route that never does sells a little of
 * one of its two tokens. A withdrawal, or a send without an ETH note, names a small sale of its token instead.
 *
 * The leg that pays has to run as plain calls, so it goes through Uniswap's own routers instead of the pool's adapter.
 */
export type FeeVenue = Pick<LaunchpadVenue, 'weth' | 'universalRouter' | 'permit2'> & {
  swapRouter: Address;
  v2Router: Address;
};

/** A sale of `sold` units of a token, through one v2 or v3 pool, that raises the relayer fee. */
export type FeeSale = { token: Address; sold: bigint; leg: SwapHop };

/** How a swap's route pays the fee: from the WETH it passes through, or by a sale. */
export type RouteFee = { from: 'weth' } | { from: 'sale'; sale: FeeSale; fee: bigint };

const SWAP_ROUTER_ABI = parseAbi([
  'struct SingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }',
  'function exactInputSingle(SingleParams params) payable returns (uint256)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient) payable',
  'function multicall(bytes[] data) payable returns (bytes[])',
]);
/** The v2 router's own swaps, which also trade a token that takes a cut of each transfer. */
const V2_ROUTER_ABI = parseAbi([
  'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);
/** Where `to` stands in a v2 swap: the fourth word after the selector. */
const V2_RECIPIENT = BigInt(4 + 3 * 32);
/** The pool holds the whole transaction to its deadline already. */
const NO_DEADLINE = maxUint256;
/** SwapRouter02 reads these two recipients as its caller and as itself. */
const TO_CALLER: Address = '0x0000000000000000000000000000000000000001';
const TO_ROUTER: Address = '0x0000000000000000000000000000000000000002';

/**
 * What a sale for the fee must quote above it, in percent. The price can move between the quote and the block, and a
 * sale that raises less than the fee reverts; the relayer keeps what is over.
 */
const SALE_MARGIN = 3n;

const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();

/** One v3 hop as a SwapRouter02 call. A v2 one goes to the v2 router: on four chains SwapRouter02 has no v2 pools. */
function routerSwap(
  hop: SwapHop,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
  recipient: Address,
): Hex {
  if (hop.version !== 3) throw new Error('SwapRouter02 trades v3 pools here');
  return encodeFunctionData({
    abi: SWAP_ROUTER_ABI,
    functionName: 'exactInputSingle',
    args: [
      {
        tokenIn,
        tokenOut,
        fee: hop.fee,
        recipient,
        amountIn,
        amountOutMinimum: 0n,
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
}

/** A hop as calls that trade all of `tokenIn`, and whether a WETH payout arrives as the native coin. */
function hopCalls(
  venue: FeeVenue,
  hop: SwapHop,
  tokenIn: Address,
  tokenOut: Address,
): { calls: Call[]; paysNative: boolean } {
  if (hop.version === 'calls') {
    const [options] = decodeAbiParameters(CALLS_TYPE, toHex(hop.route));
    // A launchpad pays out the native coin wherever its quote asset is WETH.
    return { calls: [...options[0]!], paysNative: true };
  }
  if (hop.version === 4) {
    const currency = (token: Address) =>
      hop.native && same(token, venue.weth) ? zeroAddress : token;
    return {
      calls: v4Calls(venue, currency(tokenIn), currency(tokenOut), {
        fee: hop.fee,
        tickSpacing: hop.tickSpacing,
        hooks: zeroAddress,
      }),
      paysNative: hop.native === true,
    };
  }
  if (hop.version === 2) {
    const data = encodeFunctionData({
      abi: V2_ROUTER_ABI,
      functionName: 'swapExactTokensForTokensSupportingFeeOnTransferTokens',
      args: [AMOUNT_MARKER, 0n, [tokenIn, tokenOut], zeroAddress, NO_DEADLINE],
    });
    return {
      calls: [
        approve(tokenIn, venue.v2Router),
        { ...call(venue.v2Router, data, true, false), selfOffset: V2_RECIPIENT },
      ],
      paysNative: false,
    };
  }
  return {
    calls: [
      approve(tokenIn, venue.swapRouter),
      call(
        venue.swapRouter,
        routerSwap(hop, tokenIn, tokenOut, AMOUNT_MARKER, TO_CALLER),
        true,
        false,
      ),
    ],
    paysNative: false,
  };
}

/** The same calls for `amount` instead of everything the route was given. */
const withAmount = (calls: readonly Call[], amount: bigint): Call[] =>
  calls.map((c) => {
    const word = pad(toHex(amount), { size: 32 }).slice(2);
    const at = 2 + Number(c.amountOffset) * 2;
    return {
      ...c,
      value: c.valueIsAmount ? amount : c.value,
      valueIsAmount: false,
      data:
        c.amountOffset === NONE
          ? c.data
          : (`${c.data.slice(0, at)}${word}${c.data.slice(at + 64)}` as Hex),
      amountOffset: NONE,
    };
  });

const plainCall = (target: Address, data: Hex, value = 0n): Call => ({
  target,
  value,
  data,
  amountOffset: NONE,
  selfOffset: NONE,
  valueIsAmount: false,
});

/** Sends `fee` to the relay router out of the WETH, or the native coin, the calls before it left. */
const payFee = (venue: FeeVenue, relayRouter: Address, fee: bigint, fromNative: boolean) => [
  ...(fromNative ? [] : withAmount([unwrap(venue)], fee)),
  plainCall(relayRouter, '0x', fee),
];

/** Sells for the fee and sends all it raises to the relay router, in one call that reverts below `fee`. */
function sellForFee(venue: FeeVenue, relayRouter: Address, sale: FeeSale, fee: bigint): Call[] {
  const { token, sold, leg } = sale;
  const [router, data] =
    leg.version === 2
      ? [
          venue.v2Router,
          encodeFunctionData({
            abi: V2_ROUTER_ABI,
            functionName: 'swapExactTokensForETHSupportingFeeOnTransferTokens',
            args: [sold, fee, [token, venue.weth], relayRouter, NO_DEADLINE],
          }),
        ]
      : [
          venue.swapRouter,
          encodeFunctionData({
            abi: SWAP_ROUTER_ABI,
            functionName: 'multicall',
            args: [
              [
                routerSwap(leg, token, venue.weth, sold, TO_ROUTER),
                encodeFunctionData({
                  abi: SWAP_ROUTER_ABI,
                  functionName: 'unwrapWETH9',
                  args: [fee, relayRouter],
                }),
              ],
            ],
          }),
        ];
  return [...withAmount([approve(token, router)], sold), plainCall(router, data)];
}

/** The route's hops with one of them also paying `fee` to the relay router. */
export function hopsPayingFee(params: {
  venue: FeeVenue;
  relayRouter: Address;
  route: Pick<Route, 'hops' | 'via'>;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  fee: bigint;
  how: RouteFee;
}): SwapHop[] {
  const { venue, relayRouter, route, tokenIn, tokenOut, amountIn, fee, how } = params;
  const tokens = [tokenIn, ...route.via, tokenOut];
  const replace = (index: number, calls: Call[]) =>
    route.hops.map((hop, i) => (i === index ? callsHop(calls) : hop));
  const leg = (i: number) => hopCalls(venue, route.hops[i]!, tokens[i]!, tokens[i + 1]!);

  if (how.from === 'sale') {
    const sale = { ...how.sale, sold: (how.sale.sold * fee) / how.fee + 1n };
    const sell = sellForFee(venue, relayRouter, sale, fee);
    return same(sale.token, tokenIn)
      ? replace(0, [...sell, ...withAmount(leg(0).calls, amountIn - sale.sold)])
      : replace(route.hops.length - 1, [...leg(route.hops.length - 1).calls, ...sell]);
  }
  if (same(tokenIn, venue.weth)) {
    return replace(0, [
      ...payFee(venue, relayRouter, fee, false),
      ...withAmount(leg(0).calls, amountIn - fee),
    ]);
  }
  const at = tokens.findIndex((t) => same(t, venue.weth)) - 1;
  if (at < 0) throw new Error('this route never holds WETH');
  const { calls, paysNative } = leg(at);
  return replace(at, [...calls, ...payFee(venue, relayRouter, fee, paysNative)]);
}

/**
 * What the route pays out once `fee` is taken from the WETH in it, or null when the fee is all of it or how much WETH
 * there is was never quoted. A second hop given less trades at no worse a price, so scaling its output down never
 * promises too much.
 */
export function outputAfterFee(
  route: Pick<Route, 'amountOut' | 'firstOut' | 'via'>,
  tokenOut: Address,
  weth: Address,
  fee: bigint,
): bigint | null {
  if (same(tokenOut, weth)) return route.amountOut > fee ? route.amountOut - fee : null;
  const held = route.via[0] && same(route.via[0], weth) ? route.firstOut : undefined;
  if (held === undefined || held <= fee) return null;
  return (route.amountOut * (held - fee)) / held;
}

/**
 * How much of a token to sell so that `quote` raises `fee` and the margin. `probe` is a first guess: what the fee
 * itself would buy. Null when the token cannot be sold for that much.
 */
export async function priceSale<T extends { amountOut: bigint }>(
  fee: bigint,
  probe: bigint,
  quote: (amountIn: bigint) => Promise<T | null>,
): Promise<{ sold: bigint; result: T } | null> {
  const target = (fee * (100n + SALE_MARGIN)) / 100n;
  let sold = (probe * (100n + SALE_MARGIN)) / 100n + 1n;
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await quote(sold);
    if (!result || result.amountOut === 0n) return null;
    if (result.amountOut >= target) return { sold, result };
    sold = (sold * target * 101n) / (result.amountOut * 100n) + 1n;
  }
  return null;
}

/** Whichever v2 or v3 pool sells `token` for WETH best, sized to raise `fee`. */
export async function feeSaleOf(
  token: Address,
  weth: Address,
  fee: bigint,
  quoteLegs: (tokenIn: Address, tokenOut: Address, amountIn: bigint) => Promise<Leg[]>,
): Promise<FeeSale | null> {
  const legs = async (tokenIn: Address, tokenOut: Address, amountIn: bigint) =>
    bestLeg(
      (await quoteLegs(tokenIn, tokenOut, amountIn)).filter(
        ({ hop }) => hop.version === 2 || hop.version === 3,
      ),
    );
  const probe = await legs(weth, token, fee);
  if (!probe) return null;
  const priced = await priceSale(fee, probe.amountOut, (sold) => legs(token, weth, sold));
  return priced && { token, sold: priced.sold, leg: priced.result.hop };
}

/**
 * The best route for a swap that also pays `fee`, with what is left to come out (ADR-0049 T2): from the WETH it goes
 * through, or by selling a little of the token sold, else of the token bought. Null when none of these covers it.
 */
export async function routePaying(
  {
    weth,
    quoteRoute,
    saleOf,
  }: {
    weth: Address;
    quoteRoute: (tokenIn: Address, tokenOut: Address, amountIn: bigint) => Promise<Route | null>;
    /** The sale of a token that raises `fee`. */
    saleOf: (token: Address) => Promise<FeeSale | null>;
  },
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
  fee: bigint,
): Promise<(Route & { pays: RouteFee }) | null> {
  if (same(tokenIn, weth)) {
    const rest = amountIn > fee ? await quoteRoute(tokenIn, tokenOut, amountIn - fee) : null;
    return rest && { ...rest, pays: { from: 'weth' } };
  }
  // Whether the sale is needed shows only with the route, so it is priced meanwhile and its failure counts only then.
  const saleOfInput = same(tokenOut, weth) ? null : saleOf(tokenIn);
  saleOfInput?.catch(() => {});
  const route = await quoteRoute(tokenIn, tokenOut, amountIn);
  if (!route) return null;
  if (same(tokenOut, weth) || route.via.some((t) => same(t, weth))) {
    const amountOut = outputAfterFee(route, tokenOut, weth, fee);
    if (amountOut) return { ...route, amountOut, pays: { from: 'weth' } };
    if (same(tokenOut, weth)) return null;
  }
  const ofInput = await saleOfInput;
  if (ofInput && ofInput.sold < amountIn) {
    const rest = await quoteRoute(tokenIn, tokenOut, amountIn - ofInput.sold);
    // Another route may now be best, and it may go through WETH; the sale pays on any of them.
    if (rest) return { ...rest, pays: { from: 'sale', sale: ofInput, fee } };
  }
  const ofOutput = await saleOf(tokenOut);
  if (!ofOutput || ofOutput.sold >= route.amountOut) return null;
  return {
    ...route,
    amountOut: route.amountOut - ofOutput.sold,
    pays: { from: 'sale', sale: ofOutput, fee },
  };
}

/** The SwapAdapter path that sells `token` for WETH along `route`, as a withdrawal's terms name it. */
export const salePath = (token: Address, weth: Address, route: Pick<Route, 'hops' | 'via'>): Hex =>
  toHex(encodeSwapPath([token, ...route.via, weth].map(BigInt), route.hops));
