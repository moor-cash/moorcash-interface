import { shortAmount } from '../lib/market';
import { useState } from 'react';

import { Reveal } from '../components/Presence';
import { shortHex } from '../lib/address';
import { busyWith } from '../lib/busy';
import { useSession } from '../lib/session';
import { plainSymbol } from '../lib/tokens';
import type { OpenOrder } from '../private/solanaOrders';
import { runErrorText } from './inlineRun';

const TEXT: Record<Exclude<OpenOrder['state'], 'returned'>, string> = {
  waiting:
    'The money left your private balance, but the swap didn’t start. Start it again, or take the money back. Your wallet pays a little gas.',
  open: 'On its way. This disappears once the money is there.',
  cancelled: 'Nobody filled this swap, so the money is on its way back.',
};
const textOf = (o: OpenOrder) => {
  if (o.state !== 'returned') return TEXT[o.state];
  const as = o.back ? ` as ${shortAmount(o.back.amount)} ${plainSymbol(o.back.token)}` : '';
  return `Nobody filled this swap and the money came back${as}. Put it in your private balance again for a little gas.`;
};

/** Swaps to Solana that have not arrived, in view until they do or their money is back. */
export function OpenOrders({ list, refresh }: { list: OpenOrder[]; refresh: () => Promise<void> }) {
  const { localPool, notify, refreshBalance, syncLocal } = useSession();
  const [running, setRunning] = useState<{
    id: string;
    act: 'place' | 'back';
    note: string;
  } | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);

  const act = async (order: OpenOrder, kind: 'place' | 'back') => {
    const engine = localPool?.toSolana;
    if (!engine || running) return;
    setFailed(null);
    const progress = (note: string) => setRunning({ id: order.id, act: kind, note });
    progress('Checking');
    try {
      await busyWith((kind === 'place' ? engine.place : engine.takeBack)(order.id, progress));
      refreshBalance();
      if (kind === 'back') {
        await syncLocal().catch(() => 0);
        notify('The money is back in your private balance.');
      } else notify('The swap is on its way to Solana.');
    } catch (e) {
      setFailed({ id: order.id, text: runErrorText(e) });
    } finally {
      await refresh();
      setRunning(null);
    }
  };

  return (
    <Reveal show={list.length > 0}>
      {list.map((o) => {
        const busy = running?.id === o.id ? running : null;
        const button = (kind: 'place' | 'back', label: string, plain = false) => (
          <button
            type="button"
            className={plain ? 'chip chip--xs chip--plain' : 'chip chip--xs'}
            aria-disabled={running !== null || undefined}
            onClick={() => void act(o, kind)}
          >
            {busy?.act === kind ? `${busy.note}…` : label}
          </button>
        );
        return (
          <section key={o.id} className="waiting" aria-label="Swap to Solana">
            <h3 className="waiting__title">
              {shortAmount(o.sold)} {plainSymbol(o.from)} to {shortHex(o.to)} on Solana
            </h3>
            <p className="waiting__text">{textOf(o)}</p>
            {(o.state === 'waiting' || o.state === 'returned') && (
              <div className="waiting__acts">
                {o.state === 'waiting' && button('place', 'Start it again')}
                {button('back', 'Take the money back', o.state === 'waiting')}
              </div>
            )}
            {failed?.id === o.id && (
              <p className="waiting__text" role="alert">
                {failed.text}
              </p>
            )}
          </section>
        );
      })}
    </Reveal>
  );
}
