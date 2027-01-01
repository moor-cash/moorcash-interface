import { useEffect, useEffectEvent, useState } from 'react';

import { busyWith } from '../lib/busy';
import { useLocalAction } from '../lib/localAction';
import { useRegistry } from '../lib/registry';
import { useSession } from '../lib/session';
import { drawRelay, useRelay } from './privacy';
import { addresses, paidText } from './unpaidText';
import { failsOf, noteFail, payerOf } from './unasked';
import { useUnpaidSwaps } from './useUnpaidSwaps';

const AGAIN_MS = 20_000;

/**
 * Pays the rest of a swap that was cut off, on whichever page the private balance is open. Nobody has to press for what
 * a relayer sends at the fee the swap was made with; anything else waits in the card over the swap form.
 */
export function FinishUnpaid() {
  const unpaid = useUnpaidSwaps();
  // The relayers are asked for their fees once there is something to send.
  const [isNeeded, setIsNeeded] = useState(false);
  if (unpaid.list.length > 0 && !isNeeded) setIsNeeded(true);
  return isNeeded && <Finish {...unpaid} />;
}

function Finish({ list, refresh }: ReturnType<typeof useUnpaidSwaps>) {
  const { notify, refreshBalance, syncLocal } = useSession();
  const { status } = useRegistry();
  const local = useLocalAction();
  const relay = useRelay();
  const [isPaying, setIsPaying] = useState(false);
  const next = isPaying
    ? undefined
    : list.find((swap) => !swap.pending && payerOf(swap, relay, status) === 'app');

  const pay = useEffectEvent(async () => {
    if (!local.pool || !next) return;
    setIsPaying(true);
    try {
      const terms = local.relayFor(drawRelay(relay));
      // The setting changed a moment ago: the wallet sends nothing that was not pressed.
      if (!terms) return;
      const paid = await busyWith(
        local.pool.payUnpaid(next.id, () => undefined, {
          ...terms,
          confirmFeeIncrease: ({ newFee, token }) =>
            Promise.resolve(!token && newFee <= next.unaskedFee!),
        }),
      );
      if (paid > 0) notify(paidText(paid));
    } catch {
      if (noteFail(next.id))
        notify(`${addresses(next.owed.length)} not paid yet. You can pay them in Swap.`);
    } finally {
      refreshBalance();
      await syncLocal().catch(() => 0);
      await refresh();
      setIsPaying(false);
    }
  });

  const id = next?.id;
  useEffect(() => {
    if (!id) return;
    const timer = window.setTimeout(() => void pay(), failsOf(id) > 0 ? AGAIN_MS : 0);
    return () => window.clearTimeout(timer);
  }, [id]);
  return null;
}
