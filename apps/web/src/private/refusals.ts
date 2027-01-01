import { BaseError } from 'viem';

/** Thrown with the wallet's own 4001 code, so the review sheet shows its usual "you rejected" message. */
export class RejectedError extends Error {
  code = 4001;
}

/**
 * The wallet broadcast the transaction but its receipt never came back (a timeout or a dropped RPC). It may still land,
 * so its notes stay held and the app asks for a sync instead of offering a retry.
 */
export class UnconfirmedError extends Error {
  constructor(cause: unknown) {
    super(
      "Sent from your wallet, but Moor couldn't confirm it. It may still go through: sync your balance in a minute before you try again.",
      { cause },
    );
  }
}

/** A refusal already worded for the user. */
export class NotPossibleError extends Error {
  override name = 'NotPossibleError';
}

/** What is there would be used up by bringing it in. */
export class FeesTooHighError extends NotPossibleError {
  constructor() {
    super('The fees are more than that');
  }
}

/** Solana wallets share no code for a no, so what they say decides. */
export const solanaRefusal = (e: unknown) =>
  isRejection(e) || /reject|declin|cancel/i.test(String(e))
    ? new RejectedError('Rejected in the wallet.')
    : e;

export const isRejection = (e: unknown) =>
  e instanceof BaseError
    ? !!e.walk((x) => (x as { code?: number }).code === 4001)
    : (e as { code?: number })?.code === 4001;
