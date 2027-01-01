import { encodeFunctionData, multicall3Abi } from 'viem';
import type { Address, Hex } from 'viem';

/** The same address on every chain Moor is on. */
const MULTICALL: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';

/**
 * Several calls as one transaction, which fails whole if one of them does: a withdrawal and the order of the account it
 * pays. The Pool and MoorAccounts both look only at what was signed or proved, not at who calls.
 */
export const sentTogether = (
  calls: readonly { to: Address; data: Hex }[],
): { to: Address; data: Hex } => ({
  to: MULTICALL,
  data: encodeFunctionData({
    abi: multicall3Abi,
    functionName: 'aggregate3',
    args: [calls.map(({ to, data }) => ({ target: to, allowFailure: false, callData: data }))],
  }),
});
