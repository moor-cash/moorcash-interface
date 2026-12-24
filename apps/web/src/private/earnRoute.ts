import { encodeSwapPath, type SwapHop } from '@moor/circuits';
import {
  encodeFunctionData,
  multicall3Abi,
  parseAbi,
  zeroAddress,
  type Address,
  type PublicClient,
} from 'viem';

import type { EarnVault } from '../lib/earnVaults';
import { VAULT_FULL, VAULT_SHORT } from '../lib/market';
import { MULTICALL3 } from '../lib/onchain';
import {
  AMOUNT_MARKER,
  approve,
  call,
  callsHop,
  NONE,
  simulatePath,
  type Call,
} from './launchpads';
import type { Route } from './route';

const VAULT_ABI = parseAbi([
  'function deposit(uint256 assets, address onBehalf) returns (uint256 shares)',
  'function redeem(uint256 shares, address receiver, address onBehalf) returns (uint256 assets)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function previewRedeem(uint256 shares) view returns (uint256 assets)',
]);

/** Where a call holds the address the swap's clone writes itself into, found by the zero address left there. */
const selfAt = (c: Call, offset: number): Call => ({ ...c, selfOffset: BigInt(offset) });

/** Lends all of the hop's input: the clone approves the vault, then deposits for itself. */
export const lendCalls = (vault: EarnVault): Call[] => [
  approve(vault.assetAddress, vault.address),
  selfAt(
    call(
      vault.address,
      encodeFunctionData({
        abi: VAULT_ABI,
        functionName: 'deposit',
        args: [AMOUNT_MARKER, zeroAddress],
      }),
      true,
      false,
    ),
    4 + 32,
  ),
];

/**
 * Redeems all of the hop's shares. The vault wants both the owner and the receiver, and the clone can write its address
 * into a call once, so the shares go through Multicall3: they arrive and are redeemed to the clone in the same
 * transaction, and nothing is ever left there.
 */
export function redeemCalls(vault: EarnVault): Call[] {
  const move = call(
    vault.address,
    encodeFunctionData({
      abi: VAULT_ABI,
      functionName: 'transfer',
      args: [MULTICALL3, AMOUNT_MARKER],
    }),
    true,
    false,
  );
  const redeem = encodeFunctionData({
    abi: VAULT_ABI,
    functionName: 'redeem',
    args: [AMOUNT_MARKER, zeroAddress, MULTICALL3],
  });
  const all = call(
    MULTICALL3,
    encodeFunctionData({
      abi: multicall3Abi,
      functionName: 'aggregate3',
      args: [[{ target: vault.address, allowFailure: false, callData: redeem }]],
    }),
    true,
    false,
  );
  if (all.amountOffset === NONE) throw new Error('the redeem call has no amount');
  // The receiver is the word right after the shares.
  return [move, selfAt(all, Number(all.amountOffset) + 32)];
}

const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();

/**
 * The route into or out of a vault, priced by running the whole path in a simulation. In: from the vault's asset, or
 * from any token one Uniswap pool trades for it (`typed`). Out: to the asset only. Null when there is no such route;
 * throws VAULT_SHORT when the vault holds the money but has lent out too much of it to pay now, and VAULT_FULL when it
 * turns a deposit away.
 */
export async function earnRoute(
  client: PublicClient,
  adapter: Address,
  vault: EarnVault,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
  typed: (tokenIn: Address, tokenOut: Address, amountIn: bigint) => Promise<Route | null>,
): Promise<Route | null> {
  const run = (via: Address[], hops: SwapHop[]) =>
    simulatePath(
      client,
      adapter,
      tokenIn,
      amountIn,
      encodeSwapPath([tokenIn, ...via, tokenOut].map(BigInt), hops),
    );

  if (same(tokenIn, vault.address)) {
    if (!same(tokenOut, vault.assetAddress)) return null;
    const hops = [callsHop(redeemCalls(vault))];
    const amountOut = await run([], hops);
    if (typeof amountOut === 'bigint') return { amountOut, hops, via: [], label: vault.name };
    const worth = await client.readContract({
      address: vault.address,
      abi: VAULT_ABI,
      functionName: 'previewRedeem',
      args: [amountIn],
    });
    if (worth > 0n) throw new Error(VAULT_SHORT);
    return null;
  }

  const lend = callsHop(lendCalls(vault));
  if (same(tokenIn, vault.assetAddress)) {
    const amountOut = await run([], [lend]);
    if (typeof amountOut !== 'bigint') throw new Error(VAULT_FULL);
    return { amountOut, hops: [lend], via: [], label: vault.name };
  }
  const buy = await typed(tokenIn, vault.assetAddress, amountIn);
  if (!buy || buy.via.length > 0) return null;
  const via = [vault.assetAddress];
  const hops = [buy.hops[0]!, lend];
  const amountOut = await run(via, hops);
  if (typeof amountOut !== 'bigint') throw new Error(VAULT_FULL);
  return {
    amountOut,
    hops,
    via,
    firstOut: buy.amountOut,
    label: `${buy.label}, then ${vault.name}`,
  };
}
