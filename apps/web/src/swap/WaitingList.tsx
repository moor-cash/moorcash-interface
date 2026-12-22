import { useState } from 'react';

import { Reveal } from '../components/Presence';
import { shortHex } from '../lib/address';
import { copyText } from '../lib/copy';
import { useSession } from '../lib/session';
import type { WaitingWithdrawal } from '../private/localPool';
import { waitingEntryId } from '../lib/localAction';
import { plainSymbol } from '../lib/tokens';
import { resultAmount, runErrorText } from './inlineRun';

/**
 * A relayer can take a withdrawal out of the pool and stop there. Its money then waits where only this browser can
 * reach it, so this stays in view until the user passes it on.
 */
export function WaitingWithdrawals({
  list,
  refresh,
}: {
  list: WaitingWithdrawal[];
  refresh: () => Promise<void>;
}) {
  const { localPool, notify, updateActivity, refreshBalance } = useSession();
  const [running, setRunning] = useState<{ id: string; note: string } | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);

  const finish = async (w: WaitingWithdrawal) => {
    if (!localPool || running) return;
    setFailed(null);
    setRunning({ id: w.id, note: 'Checking' });
    try {
      await localPool.finishWithdrawal(w.id, (note) => setRunning({ id: w.id, note }));
      updateActivity(waitingEntryId(w.id), { status: 'Completed' });
      refreshBalance();
      notify(
        `${resultAmount(w.amount)} ${plainSymbol(w.token)} reached ${w.own ? 'your wallet' : shortHex(w.recipient)}.`,
      );
    } catch (e) {
      setFailed({ id: w.id, text: runErrorText(e) });
    } finally {
      await refresh();
      setRunning(null);
    }
  };

  return (
    <Reveal show={list.length > 0} gap={4}>
      {list.map((w) => (
        <section key={w.id} className="waiting" aria-label="Withdrawal to finish">
          <h3 className="waiting__title">
            {resultAmount(w.amount)} {plainSymbol(w.token)} still has to reach{' '}
            {w.own ? 'your wallet' : shortHex(w.recipient)}
          </h3>
          <p className="waiting__text">
            The relayer took it out of the pool and stopped there. The money is safe, and you can
            pass it on from your wallet for a little gas.
            {!w.own && ' Your wallet will show as the sender.'} Until then, keep this browser’s
            data: the details that unlock it are only saved here.
          </p>
          <div className="waiting__acts">
            <button
              type="button"
              className="chip chip--xs"
              aria-disabled={running !== null || undefined}
              onClick={() => void finish(w)}
            >
              {running?.id === w.id ? `${running.note}…` : 'Finish withdrawal'}
            </button>
            <button
              type="button"
              className="chip chip--xs chip--plain"
              onClick={() =>
                void copyText(w.details).then((ok) =>
                  ok
                    ? notify('Withdrawal details copied.')
                    : notify('Your browser didn’t allow copying.', 'error'),
                )
              }
            >
              Copy details
            </button>
          </div>
          {failed?.id === w.id && (
            <p className="waiting__text" role="alert">
              {failed.text}
            </p>
          )}
        </section>
      ))}
    </Reveal>
  );
}
