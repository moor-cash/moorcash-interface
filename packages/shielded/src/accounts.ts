import { moorAccountsAbi } from '@moor/contracts';
import { encodeFunctionData, hashTypedData, isAddressEqual } from 'viem';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** MoorAccounts.Fill: an amount worked out from what the account holds right before the step (ADR-0072 C4). */
export interface AccountFill {
  /** The token counted; the zero address is the native coin. */
  token: Address;
  /** What of it is left out of the count. */
  keep: bigint;
  numerator: bigint;
  denominator: bigint;
  /** The least the amount may be. It ties the order to its money. */
  minimum: bigint;
  /** The byte of the calldata the amount is written at, or AS_VALUE. */
  offset: bigint;
}

/** MoorAccounts.Step: one call the account makes. */
export interface AccountStep {
  target: Address;
  value: bigint;
  data: Hex;
  fills: AccountFill[];
}

/** In place of an offset: the amount is the native coin sent with the call. */
export const AS_VALUE = 2n ** 256n - 1n;

/** MoorAccounts.Order: what a key signs. */
export interface AccountOrder {
  /** The address of the key that signs; the order runs out of its account. */
  key: Address;
  steps: AccountStep[];
  /** Native coin paid to `feeTo` out of the account after the last step. */
  fee: bigint;
  feeTo: Address;
  /** The last second at which the order runs, as Unix time. */
  deadline: bigint;
  /** Tells two otherwise equal orders apart. */
  salt: Hex;
}

const ORDER_TYPES = {
  Order: [
    { name: 'key', type: 'address' },
    { name: 'steps', type: 'Step[]' },
    { name: 'fee', type: 'uint256' },
    { name: 'feeTo', type: 'address' },
    { name: 'deadline', type: 'uint256' },
    { name: 'salt', type: 'bytes32' },
  ],
  Step: [
    { name: 'target', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'data', type: 'bytes' },
    { name: 'fills', type: 'Fill[]' },
  ],
  Fill: [
    { name: 'token', type: 'address' },
    { name: 'keep', type: 'uint256' },
    { name: 'numerator', type: 'uint256' },
    { name: 'denominator', type: 'uint256' },
    { name: 'minimum', type: 'uint256' },
    { name: 'offset', type: 'uint256' },
  ],
} as const;

interface OrderPlace {
  /** MoorAccounts. */
  contract: Address;
  chainId: number;
  order: AccountOrder;
}

const typedOrder = ({ contract, chainId, order }: OrderPlace) => ({
  domain: { name: 'MoorAccounts', version: '1', chainId, verifyingContract: contract },
  types: ORDER_TYPES,
  primaryType: 'Order' as const,
  message: order,
});

/** What names an order on its chain: MoorAccounts.isUsed answers for it once the order has run. */
export const accountOrderDigest = (place: OrderPlace): Hex => hashTypedData(typedOrder(place));

/**
 * The call that carries an order out. Anyone may send it, and it pays whom the order names. It cannot be taken back
 * before its deadline, so nothing is signed here that is wrong for money arriving later or more than expected.
 */
export async function signedRun(
  params: OrderPlace & { secret: Hex },
): Promise<{ to: Address; data: Hex }> {
  const signer = privateKeyToAccount(params.secret);
  if (!isAddressEqual(signer.address, params.order.key)) {
    throw new Error('an order is signed by its own key');
  }
  const signature = await signer.signTypedData(typedOrder(params));
  return {
    to: params.contract,
    data: encodeFunctionData({
      abi: moorAccountsAbi,
      functionName: 'run',
      args: [params.order, signature],
    }),
  };
}
