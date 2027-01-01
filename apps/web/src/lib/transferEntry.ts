import type { CrossingSide } from '@moor/shielded';

import type { LocalTransfer } from '../private/localPool';
import { waitingEntryId } from './activityFacts';
import { shortHex } from './address';
import { chainOf, movedAmount, PRIVATE_BALANCE, type Activity, type ChainId } from './market';
import type { Symbol } from './market';

type Entry = Partial<Activity> &
  Pick<Activity, 'id' | 'scope' | 'kind' | 'title' | 'amount' | 'status'>;

/** What is known of a swap between two networks beyond the transfer itself. */
type Across = {
  /** Where a withdrawal that is such a swap goes, and the token that arrives when it has a name here. */
  to?: { chain: ChainId; token: Symbol | null } | null | undefined;
  /** The swap whose one-time account made this deposit. */
  end?: { from: ChainId; to: ChainId; side: CrossingSide } | null | undefined;
};

/** A deposit or a withdrawal as a row of the history. */
export function transferEntry(t: LocalTransfer, { to, end }: Across = {}): Entry {
  const isDeposit = t.kind === 'Deposit';
  const what = `${movedAmount(t.amount)} ${t.token}`;
  const fee = { moorFee: { amount: t.moorFee, symbol: t.token } };
  const row = { id: t.id, scope: 'public' as const, amount: `${isDeposit ? '+' : '−'}${what}` };
  const inside = { from: PRIVATE_BALANCE, to: PRIVATE_BALANCE };
  if (isDeposit && end) {
    const hasArrived = end.side === 'arrival';
    const across = hasArrived ? end.from : end.to;
    return {
      ...{ ...row, ...fee, ...inside, kind: 'Swap', status: 'Completed', across },
      ...(!hasArrived && { isReturn: true }),
      title: `${hasArrived ? 'From' : 'Back from a swap to'} ${chainOf(across).name}`,
    };
  }
  if (isDeposit)
    return {
      ...{ ...row, ...fee, kind: 'Deposit', title: 'Into private balance', status: 'Completed' },
      ...{ from: t.wallet, to: PRIVATE_BALANCE },
      // The pool takes a deposit from whoever submits it.
      ...{ sender: t.wallet, relayed: false },
    };
  if (t.crossing && to) {
    const { receiver, end: ended } = t.crossing;
    const { name } = chainOf(to.chain);
    return {
      ...{ ...row, ...fee, ...inside, kind: 'Swap', across: to.chain },
      ...(receiver && { to: receiver }),
      ...(to.token && { pair: [t.token, to.token] }),
      title: `To ${receiver ? `${shortHex(receiver)} on ${name}` : name}`,
      status: ended === null ? 'Pending' : ended === 'back' ? 'Failed' : 'Completed',
    };
  }
  const waitsAt = t.waitingAt ?? (t.order && !t.order.end ? t.order.account : undefined);
  return {
    ...{ ...row, ...fee, kind: t.order ? 'Swap' : 'Withdraw' },
    ...(waitsAt && { id: waitingEntryId(waitsAt) }),
    title: `To ${shortHex(t.wallet)}${t.order ? ' on Solana' : ''}`,
    status: waitsAt ? 'Pending' : t.order?.end === 'back' ? 'Failed' : 'Completed',
    ...{ from: PRIVATE_BALANCE, to: t.wallet },
  };
}
