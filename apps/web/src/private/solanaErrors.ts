import { POOL_ERRORS } from './poolErrors';

/** What the pool's program refuses a transaction for, by its error number (solana/SPEC.md), in the user's words. */
export const SOLANA_ERRORS: Readonly<Record<number, string>> = {
  54: 'This took too long to send, so the pool turned it away. Try again.',
  55: POOL_ERRORS.UnknownRoot!,
  65: POOL_ERRORS.InvalidProof!,
  66: POOL_ERRORS.InvalidProof!,
  67: POOL_ERRORS.NullifierAlreadySpent!,
  // The relayer does the tree's work between payments, so there is room again within seconds.
  68: 'The pool is busy for a moment. Try again.',
  98: POOL_ERRORS['Too little received']!,
  100: 'The pool is busy for a moment. Try again.',
};

/** For a payment nobody can say the end of. Trying again is safe: the second try spends the same notes. */
export const NOT_ARRIVED =
  'This did not arrive in time, and it still may. You can try again: only one of the two can go through.';

const FROM_WALLET = 'You can send it from your wallet, which then shows as the sender.';

/** Why a relayer turned a transaction down, by its code. Its own words are never shown: they could say anything. */
export function relayRefusal(code: string): string {
  switch (code) {
    case 'fee_too_low':
      return 'The relayer asks for more than the fee you saw. Nothing was sent. Try again.';
    case 'deadline_too_soon':
      return 'The clock on this device is wrong. Nothing was sent. Set the clock, then try again.';
    case 'conflict':
      return 'A payment with the same funds is already on its way. Look at your balance in a minute.';
    case 'rate_limited':
      return 'The relayer is busy. Nothing was sent. Try again in a minute.';
    case 'unsupported_transaction':
      return `The relayer does not send this kind of payment. Nothing was sent. ${FROM_WALLET}`;
    case 'simulation_failed':
      return 'The pool would refuse this now. Nothing was sent. Try again in a moment.';
    default:
      return `The relayer cannot send anything right now. Nothing was sent. ${FROM_WALLET}`;
  }
}
