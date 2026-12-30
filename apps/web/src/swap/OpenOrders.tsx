import { shortAmount } from '../lib/market';
import { useState } from 'react';

import { useConnectSolana } from '../components/ConnectSolana';
import { Reveal } from '../components/Presence';
import { shortHex } from '../lib/address';
import { busyWith } from '../lib/busy';
import { useSession } from '../lib/session';
import { useSolanaWallet } from '../lib/solanaWallet';
import { plainSymbol } from '../lib/tokens';
import type { OpenOrder } from '../private/solanaOrders';
import { runErrorText } from './inlineRun';

const LINKS = 'anyone can see it’s the one behind this swap';
const TEXT: Record<Exclude<OpenOrder['state'], 'returned'>, string> = {
  waiting: `The money left your private balance, but the swap didn’t start. Start it again, or take the money back. Your wallet pays a little gas, and ${LINKS}.`,
  open: 'On its way. This disappears once the money is there.',
  cancelled: 'Nobody filled this swap, so the money is on its way back.',
};
/** Once its time is up. */
const OVERDUE: Partial<typeof TEXT> = {
  waiting: `The money left your private balance, but the swap didn’t start in time. Take the money back: your wallet pays a little gas, and ${LINKS}.`,
  open: `Nobody has filled this swap yet. It may still arrive, or you can cancel it to get the money back. Your Solana wallet pays about 0.036 SOL for that, and ${LINKS}.`,
};
const textOf = (o: OpenOrder) => {
  if (o.state !== 'returned') return (o.overdue && OVERDUE[o.state]) || TEXT[o.state];
  const as = o.back ? ` as ${shortAmount(o.back.amount)} ${plainSymbol(o.back.token)}` : '';
  return `Nobody filled this swap and the money came back${as}. Put it in your private balance again: your wallet pays a little gas, and ${LINKS}.`;
};

type Act = 'place' | 'back' | 'cancel';
const DONE: Record<Act, string> = {
  place: 'The swap is on its way to Solana.',
  back: 'The money is back in your private balance.',
  cancel: 'The swap is cancelled. The money is on its way back.',
};

/** Swaps to Solana that have not arrived, in view until they do or their money is back. */
export function OpenOrders({ list, refresh }: { list: OpenOrder[]; refresh: () => Promise<void> }) {
  const { localPool, notify, refreshBalance, syncLocal } = useSession();
  const payer = useSolanaWallet();
  const solana = useConnectSolana();
  const [running, setRunning] = useState<{ id: string; act: Act; note: string } | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);

  const act = async (order: OpenOrder, kind: Act) => {
    const engine = localPool?.toSolana;
    if (!engine || running) return;
    if (kind === 'cancel' && !payer) {
      solana.open();
      return;
    }
    setFailed(null);
    const progress = (note: string) => setRunning({ id: order.id, act: kind, note });
    progress('Checking');
    try {
      await busyWith(
        kind === 'cancel'
          ? engine.cancel(order.id, payer!, progress)
          : (kind === 'place' ? engine.place : engine.takeBack)(order.id, progress),
      );
      refreshBalance();
      if (kind === 'back') await syncLocal().catch(() => 0);
      notify(DONE[kind]);
    } catch (e) {
      setFailed({ id: order.id, text: runErrorText(e) });
    } finally {
      await refresh();
      setRunning(null);
    }
  };

  return (
    <Reveal show={list.length > 0}>
      {solana.dialog}
      {list.map((o) => {
        const busy = running?.id === o.id ? running : null;
        const button = (kind: Act, label: string, plain = false) => (
          <button
            type="button"
            className={plain ? 'chip chip--xs chip--plain' : 'chip chip--xs'}
            aria-disabled={running !== null || undefined}
            onClick={() => void act(o, kind)}
          >
            {busy?.act === kind ? `${busy.note}…` : label}
          </button>
        );
        const canStart = o.state === 'waiting' && !o.overdue;
        return (
          <section key={o.id} className="waiting" aria-label="Swap to Solana">
            <h3 className="waiting__title">
              {shortAmount(o.sold)} {plainSymbol(o.from)} to {shortHex(o.to)} on Solana
            </h3>
            <p className="waiting__text">{textOf(o)}</p>
            {(o.state === 'waiting' || o.state === 'returned') && (
              <div className="waiting__acts">
                {canStart && button('place', 'Start it again')}
                {button('back', 'Take the money back', canStart)}
              </div>
            )}
            {o.state === 'open' && o.overdue && (
              <div className="waiting__acts">
                {button('cancel', payer ? 'Cancel the swap' : 'Connect a Solana wallet to cancel')}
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
