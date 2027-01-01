import type { Address, Hex } from 'viem';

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
