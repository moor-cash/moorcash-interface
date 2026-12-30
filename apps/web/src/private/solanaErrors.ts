import { POOL_ERRORS } from './poolErrors';

/** What the pool's program refuses a transaction for, by its error number (solana/SPEC.md), in the user's words. */
const SOLANA_ERRORS: Readonly<Record<number, string>> = {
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

/** What a relayer finds wrong before the program is asked, by its word for it. */
const RELAYER_REASONS: ReadonlyMap<string, string> = new Map([
  [
    'token_account',
    'The recipient’s account for this token can’t be used. Nothing was sent. Try another address.',
  ],
  ['rent', 'Solana wouldn’t keep an account with so little in it. Try a larger amount.'],
  ['balance', 'Your Solana wallet doesn’t hold enough for that.'],
  ['fee_token', 'The relayer takes no fee in this token right now. Nothing was sent. Try again.'],
]);

/** Undefined for a reason this page has no words for. */
export const refusalText = (reason: string | number | undefined): string | undefined =>
  RELAYER_REASONS.get(String(reason)) ?? SOLANA_ERRORS[Number(reason)];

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
