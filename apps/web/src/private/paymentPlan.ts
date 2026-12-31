import {
  FeeNoteError,
  InsufficientFundsError,
  feePartOf,
  moorFeeOf,
  type FeeFromAmount,
  type FeeLaneTerms,
  type Scanner,
  type SpendPlan,
  type TransactionBuilder,
} from '@moor/shielded';
import type { Address } from 'viem';
import { fromUnits } from '../lib/units';
import type { LocalPlan, LocalToken, OwnFee } from './localPool';
import { NotPossibleError } from './refusals';

/** Where a payment's relayers are paid from: a separate private note of the native coin, or the amount itself. */
export type PaidFrom = 'note' | 'amount';
export type PaymentPlan = SpendPlan & {
  from: PaidFrom;
  ownFee: OwnFee | null;
  /** What the note pays on top of the relayers' fees, in units of the native coin. */
  accountFee: bigint;
};
/** More that a withdrawal's relayer takes for this recipient alone, by what it is paid in. */
export type AccountFee = { inToken: bigint; inNative: bigint };
const NO_ACCOUNT_FEE: AccountFee = { inToken: 0n, inNative: 0n };

/**
 * Plans a payment and picks where its relayer fee comes from. A withdrawal pays out of the amount whenever the token
 * can, so accounts with and without a private native note look alike; a send prefers the note, which keeps its token
 * hidden (ADR-0049 T6).
 */
export function paymentPlanner<Source extends FeeFromAmount>({
  builder,
  scanner,
  tokenAddress,
  assetOf,
  decimalsOf,
  settling,
  feeIn,
  takenFor,
}: {
  builder: TransactionBuilder;
  scanner: Pick<Scanner, 'balance'>;
  tokenAddress: (token: LocalToken) => Address;
  assetOf: (token: LocalToken) => bigint;
  decimalsOf: (token: LocalToken) => number;
  /** Whether a transaction that has not been scanned yet still holds notes of `token`. */
  settling: (token: LocalToken) => boolean;
  /** How `token` pays `fee` out of its own amount, by what is known now; null when it cannot. */
  feeIn: (token: LocalToken, fee: bigint) => Source | null;
  /** What a withdrawal's recipient goes without for `fee`. */
  takenFor: (fee: bigint, source: Source) => bigint;
}) {
  return (
    kind: 'send' | 'withdraw',
    token: LocalToken,
    amount: bigint,
    fee: bigint,
    extra = NO_ACCOUNT_FEE,
  ): PaymentPlan => {
    if (amount <= 0n) throw new NotPossibleError('Enter a larger amount');
    const plan = (relay?: FeeLaneTerms) => {
      const params = { token: tokenAddress(token), amount, ...(relay && { relay }) };
      return kind === 'send' ? builder.planSend(params) : builder.planWithdraw(params);
    };
    const fromNote = (): PaymentPlan => ({
      // Asked of every merge too, which only makes it careful.
      ...plan(fee > 0n ? { relayerFee: fee + extra.inNative } : undefined),
      from: 'note',
      ownFee: null,
      accountFee: extra.inNative,
    });
    const source = feeIn(token, fee);
    if (!source) return fromNote();

    const show = (value: bigint) => fromUnits(value, decimalsOf(token));
    const each = feePartOf(fee, source);
    const taken = takenFor(fee, source) + extra.inToken;
    const fromAmount = (): PaymentPlan => {
      try {
        const spend = plan({ relayerFee: fee, fromAmount: source });
        const payers = spend.merges + (kind === 'send' ? 1 : 0);
        return {
          ...spend,
          from: 'amount',
          ownFee: {
            fromPaid: kind === 'withdraw' ? show(taken) : 0,
            onTop: show(each * BigInt(payers)),
          },
          accountFee: 0n,
        };
      } catch (e) {
        if (!(e instanceof InsufficientFundsError) || amount > scanner.balance(assetOf(token)))
          throw e;
        throw new NotPossibleError(
          settling(token)
            ? 'Your last transaction is still settling'
            : 'Leave a little for the relayer fee',
          { cause: e },
        );
      }
    };
    if (kind === 'withdraw') {
      if (taken < amount - moorFeeOf(amount)) return fromAmount();
      try {
        return fromNote();
      } catch (e) {
        if (!(e instanceof FeeNoteError)) throw e;
        throw new NotPossibleError('The relayer fee is more than that', { cause: e });
      }
    }
    try {
      return fromNote();
    } catch (e) {
      if (!(e instanceof FeeNoteError)) throw e;
      return fromAmount();
    }
  };
}

/** The plan as the forms show it. */
export const localPlan = (
  { notes, merges, mixesLabels, ownFee, accountFee }: PaymentPlan,
  nativeDecimals = 18,
): LocalPlan => ({
  notes,
  merges,
  mixesLabels,
  ownFee,
  accountFee: fromUnits(accountFee, nativeDecimals),
});
