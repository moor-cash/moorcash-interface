import { encodeSwapPath, type SwapHop } from '@moor/circuits';
import {
  decodeAbiParameters,
  decodeFunctionData,
  erc20Abi,
  parseAbi,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { describe, expect, it } from 'vitest';

import {
  feeSaleOf,
  hopsPayingFee,
  outputAfterFee,
  priceSale,
  salePath,
  type RouteFee,
} from '../src/private/feeRoute';
import { CALLS_TYPE, NONE } from '../src/private/launchpads';

const WETH = '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73';
const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const AAPL = '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9';
const ROUTER = '0x00000000000000000000000000000000000000fe';
const venue = {
  weth: WETH,
  swapRouter: '0xCaf681a66D020601342297493863E78C959E5cb2',
  v2Router: '0x89e5DB8B5aA49aA85AC63f691524311AEB649eba',
  universalRouter: '0x8876789976decbfcbbbe364623c63652db8c0904',
  permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
} as const;
const abi = parseAbi([
  'struct SingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }',
  'function exactInputSingle(SingleParams params) payable returns (uint256)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient) payable',
  'function multicall(bytes[] data) payable returns (bytes[])',
]);
const v2Abi = parseAbi([
  'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

const callsOf = (hop: SwapHop) => {
  if (hop.version !== 'calls') throw new Error('not a calls hop');
  const [options] = decodeAbiParameters(CALLS_TYPE, toHex(hop.route));
  expect(options).toHaveLength(1);
  return options[0]!;
};
const swapIn = (data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi, data });
  if (functionName !== 'exactInputSingle') throw new Error(functionName);
  return args[0];
};
const v3 = (fee: number): SwapHop => ({ version: 3, fee });
const pay = (over: Partial<Parameters<typeof hopsPayingFee>[0]>) =>
  hopsPayingFee({
    venue,
    relayRouter: ROUTER,
    route: { hops: [v3(500)], via: [] },
    tokenIn: USDG,
    tokenOut: WETH,
    amountIn: 1_000n,
    fee: 7n,
    how: { from: 'weth' },
    ...over,
  });

describe('a swap route that pays its relayer', () => {
  it('takes the fee from the WETH it ends in', () => {
    const [hop, ...rest] = pay({});
    expect(rest).toEqual([]);
    const [approve, swap, unwrap, send] = callsOf(hop!);
    expect(approve!.target.toLowerCase()).toBe(USDG);
    expect(swap!.target).toBe(venue.swapRouter);
    // The whole input is sold, whatever it turns out to be.
    expect(swap!.amountOffset).not.toBe(NONE);
    expect(unwrap!.target).toBe(WETH);
    expect(BigInt(`0x${unwrap!.data.slice(10)}`)).toBe(7n);
    expect(send).toMatchObject({ target: ROUTER, value: 7n, data: '0x' });
  });

  it('takes it from the WETH between two hops and leaves the second hop alone', () => {
    const second = v3(3000);
    const hops = pay({ route: { hops: [v3(500), second], via: [WETH] }, tokenOut: AAPL });
    expect(hops[1]).toBe(second);
    expect(callsOf(hops[0]!).at(-1)).toMatchObject({ target: ROUTER, value: 7n });
  });

  it('takes it from native coin going in, and trades the rest', () => {
    const [unwrap, send, approve, swap] = callsOf(pay({ tokenIn: WETH, tokenOut: USDG })[0]!);
    expect(BigInt(`0x${unwrap!.data.slice(10)}`)).toBe(7n);
    expect(send).toMatchObject({ target: ROUTER, value: 7n });
    const approval = decodeFunctionData({ abi: erc20Abi, data: approve!.data });
    expect(approval.args?.[1]).toBe(993n);
    expect(swapIn(swap!.data).amountIn).toBe(993n);
    expect(swap!.amountOffset).toBe(NONE);
  });

  it('does not unwrap what a native v4 pool already pays out as the native coin', () => {
    const calls = callsOf(
      pay({
        route: { hops: [{ version: 4, fee: 3000, tickSpacing: 60, native: true }], via: [] },
      })[0]!,
    );
    expect(calls.some((c) => c.target === WETH)).toBe(false);
    expect(calls.at(-1)).toMatchObject({ target: ROUTER, value: 7n });
  });

  it('sells a little of the token sold when the route never holds WETH', () => {
    const how: RouteFee = {
      from: 'sale',
      sale: { token: USDG, sold: 100n, leg: v3(500) },
      fee: 7n,
    };
    const [, sell, , swap] = callsOf(pay({ tokenOut: AAPL, how })[0]!);
    const { args } = decodeFunctionData({ abi, data: sell!.data });
    const [sale, unwrap] = args[0] as readonly [Hex, Hex];
    expect(swapIn(sale).amountIn).toBe(101n);
    expect(decodeFunctionData({ abi, data: unwrap }).args).toEqual([7n, ROUTER]);
    // Everything that went in is used: the sale and the trade add up.
    expect(swapIn(swap!.data).amountIn).toBe(899n);
  });

  it('sells a little of the token bought when the one sold has no WETH pool', () => {
    const how: RouteFee = {
      from: 'sale',
      sale: { token: AAPL, sold: 100n, leg: v3(500) },
      fee: 7n,
    };
    const first = v3(100);
    const hops = pay({
      route: { hops: [first, v3(3000)], via: [ROUTER] },
      tokenOut: AAPL,
      how,
    });
    expect(hops[0]).toBe(first);
    expect(callsOf(hops[1]!)).toHaveLength(4);
  });

  it('trades a v2 pool through the v2 router, which leaves the output with the clone', () => {
    const [approve, swap] = callsOf(pay({ route: { hops: [{ version: 2 }], via: [] } })[0]!);
    expect(decodeFunctionData({ abi: erc20Abi, data: approve!.data }).args?.[0]).toBe(
      venue.v2Router,
    );
    expect(swap!.target).toBe(venue.v2Router);
    const { args } = decodeFunctionData({ abi: v2Abi, data: swap!.data });
    expect(args[2].map((t) => t.toLowerCase())).toEqual([USDG, WETH.toLowerCase()]);
    // The clone writes the amount and its own address where the call left room for them.
    expect(args[3]).toBe(zeroAddress);
    const word = (at: bigint) => swap!.data.slice(2 + Number(at) * 2, 66 + Number(at) * 2);
    expect(BigInt(`0x${word(swap!.selfOffset)}`)).toBe(0n);
    expect(BigInt(`0x${word(swap!.amountOffset)}`)).toBe(args[0]);
    expect(swap!.selfOffset).toBe(100n);
  });

  it('sells for the fee in a v2 pool through the v2 router, which pays the relay router itself', () => {
    const how: RouteFee = {
      from: 'sale',
      sale: { token: USDG, sold: 100n, leg: { version: 2 } },
      fee: 7n,
    };
    const [approve, sell] = callsOf(pay({ tokenOut: AAPL, how })[0]!);
    expect(decodeFunctionData({ abi: erc20Abi, data: approve!.data }).args).toEqual([
      venue.v2Router,
      101n,
    ]);
    expect(sell!.target).toBe(venue.v2Router);
    const { functionName, args } = decodeFunctionData({ abi: v2Abi, data: sell!.data });
    expect(functionName).toBe('swapExactTokensForETHSupportingFeeOnTransferTokens');
    expect(args.slice(0, 2)).toEqual([101n, 7n]);
    expect(args[3]).toBe(ROUTER);
  });

  it('scales the sale to the fee of the relayer that sends it', () => {
    const how: RouteFee = {
      from: 'sale',
      sale: { token: USDG, sold: 100n, leg: v3(500) },
      fee: 7n,
    };
    const swap = callsOf(pay({ tokenOut: AAPL, how, fee: 14n })[0]!)[3]!;
    expect(swapIn(swap.data).amountIn).toBe(1_000n - 201n);
  });
});

describe('what a swap returns after the fee', () => {
  it('takes the fee straight off a WETH output', () => {
    expect(outputAfterFee({ amountOut: 100n, via: [] }, WETH, WETH, 7n)).toBe(93n);
    expect(outputAfterFee({ amountOut: 7n, via: [] }, WETH, WETH, 7n)).toBeNull();
  });

  it('takes it off the WETH at the end when another token comes in between', () => {
    const route = { amountOut: 100n, firstOut: 5_000n, via: [USDG as Address] };
    expect(outputAfterFee(route, WETH, WETH, 7n)).toBe(93n);
    expect(outputAfterFee({ ...route, firstOut: 3n }, WETH, WETH, 7n)).toBe(93n);
  });

  it('scales the second hop by the WETH left for it', () => {
    const left = (firstOut?: bigint, via: Address[] = [WETH]) =>
      outputAfterFee({ amountOut: 1_000n, via, ...(firstOut && { firstOut }) }, AAPL, WETH, 25n);
    expect(left(100n)).toBe(750n);
    expect(left(20n)).toBeNull();
    expect(left()).toBeNull();
    // The first hop pays USDG here, which says nothing about the WETH behind it.
    expect(left(100n, [USDG, WETH])).toBeNull();
  });
});

describe('pricing the sale for a fee', () => {
  it('sells enough to clear the fee with its margin', async () => {
    // Two tokens a wei, less a 1% pool fee: the first guess falls short and is raised.
    const quote = (amount: bigint) => Promise.resolve({ amountOut: (amount * 99n) / 200n });
    const priced = await priceSale(10_000n, 20_000n, quote);
    expect(priced!.result.amountOut).toBeGreaterThanOrEqual(10_300n);
    expect(priced!.result.amountOut).toBeLessThan(10_600n);
  });

  it('gives up on a token nobody buys', async () => {
    expect(await priceSale(10n, 20n, () => Promise.resolve(null))).toBeNull();
    // A pool too thin to ever raise the fee.
    expect(await priceSale(10n, 20n, () => Promise.resolve({ amountOut: 1n }))).toBeNull();
  });

  it('only uses v2 and v3 pools', async () => {
    const v4 = { hop: { version: 4, fee: 500, tickSpacing: 10 } as const, amountOut: 10_000n };
    const v2 = { hop: { version: 2 } as const, amountOut: 5_000n };
    const legs = (both: boolean) => () => Promise.resolve(both ? [v4, v2] : [v4]);
    expect(await feeSaleOf(USDG, WETH, 100n, legs(false) as never)).toBeNull();
    const sale = await feeSaleOf(USDG, WETH, 100n, legs(true));
    expect(sale?.leg).toEqual({ version: 2 });
  });

  it('writes the path the forwarder sells along', () => {
    const route = { hops: [v3(500)], via: [] };
    expect(salePath(USDG, WETH, route)).toBe(
      toHex(encodeSwapPath([BigInt(USDG), BigInt(WETH)], route.hops)),
    );
  });
});
