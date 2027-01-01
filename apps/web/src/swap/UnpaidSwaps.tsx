import { useState } from 'react';

import { FeeIncrease } from '../components/FeeIncrease';
import { usePayingWallet } from '../components/PayingWallet';
import { Reveal } from '../components/Presence';
import { shortMoor } from '../lib/address';
import { busyWith } from '../lib/busy';
import { useLocalAction } from '../lib/localAction';
import { chainOf, fmt, shortAmount, type ChainId } from '../lib/market';
import { useRegistry } from '../lib/registry';
import { useSession } from '../lib/session';
import { plainSymbol } from '../lib/tokens';
import { useAddressName } from '../lib/usernames';
import type { LocalUnpaid } from '../private/localPool';
import { runErrorText } from './inlineRun';
import { drawRelay, useRelay, type Relay } from './privacy';
import { addresses, paidText } from './unpaidText';
import { payerOf } from './unasked';
import { useUnpaidSwaps } from './useUnpaidSwaps';

const payLabel = (n: number) => (n === 1 ? 'Pay the last one' : `Pay the ${n} remaining`);

/** Three addresses to a send, each with its own fee. */
const costText = (relay: Relay, addresses: number, isLater: boolean) => {
  if (isLater)
    return ' No relayer can send right now. Moor pays them as soon as one can. You can also pay from your wallet now, which then shows as the sender.';
  if (relay.relay === 'self') return ' Your wallet pays the gas and shows as the sender.';
  const most = fmt(relay.fee * Math.ceil(addresses / 3), 6);
  const undrawn = relay.auto && !relay.order && relay.feeFrom < relay.fee;
  return ` Relayer fee: ${undrawn ? 'up to ' : ''}${most} ${relay.native}.`;
};

/** A send that failed says why. That they are not paid yet is what the card says already. */
const reasonOf = (e: unknown) => ('retry' in Object(e) ? ((e as Error).cause ?? e) : e);

/**
 * Swaps that went through without paying everyone, because a send failed or the page was closed halfway, and that the
 * app does not finish by itself (FinishUnpaid.tsx). In view until the rest is paid or let go of; the form under it stays
 * free for another swap.
 */
export function UnpaidSwaps() {
  const { chain, notify, refreshBalance, syncLocal } = useSession();
  const { list: all, refresh } = useUnpaidSwaps();
  const { status } = useRegistry();
  const local = useLocalAction();
  const relay = useRelay();
  const payer = (swap: LocalUnpaid) => payerOf(swap, relay, status);
  const list = all.filter((swap) => ['user', 'app later'].includes(payer(swap)));
  const sender = usePayingWallet(relay.relay === 'self');
  // The list as it was at the press: a swap being paid is no longer one that waits.
  const [running, setRunning] = useState<{
    id: string;
    list: LocalUnpaid[];
    note: string;
  } | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  const shown = running?.list ?? list;

  const pay = async ({ id }: LocalUnpaid) => {
    const { pool } = local;
    if (!pool || running) return;
    if (sender.missing) return sender.open();
    setFailed(null);
    const progress = (note: string) => setRunning({ id, list, note });
    progress('Checking who is already paid');
    try {
      const paid = await busyWith(pool.payUnpaid(id, progress, local.relayFor(drawRelay(relay))));
      notify(paidText(paid));
    } catch (e) {
      setFailed({ id, text: runErrorText(reasonOf(e)) });
    } finally {
      refreshBalance();
      await syncLocal().catch(() => 0);
      await refresh();
      setRunning(null);
    }
  };
  const drop = async ({ id }: LocalUnpaid) => {
    await local.pool?.dropUnpaid(id);
    await refresh();
    notify('Taken off the list. The money stays in your private balance.');
  };

  return (
    <Reveal show={shown.length > 0}>
      {sender.dialog}
      {shown.map((swap) => {
        const { id, owed, pending, token } = swap;
        const busy = running?.id === id;
        return (
          <section key={id} className="waiting" aria-label="Addresses a swap has not paid yet">
            <h3 className="waiting__title">{addresses(owed.length)} not paid yet</h3>
            <p className="waiting__text">
              {pending
                ? 'Your swap went through and a private send to them is out. It can still arrive, so give it a few minutes. If it doesn’t, you can pay them here.'
                : `Your swap went through, but they didn’t get their ${plainSymbol(token)}. It is still in your private balance.${costText(relay, owed.length, payer(swap) === 'app later')}`}
            </p>
            <ul className="waiting__list">
              {owed.map((p, i) => (
                <li key={i}>
                  <Payee chain={local.pool?.chain ?? chain} address={p.to} />
                  <span className="num">
                    {shortAmount(p.amount)} {plainSymbol(token)}
                  </span>
                </li>
              ))}
            </ul>
            {!pending && (
              <div className="waiting__acts">
                <button
                  type="button"
                  className="chip chip--xs"
                  aria-disabled={running !== null || undefined}
                  onClick={() => void pay(swap)}
                >
                  {busy
                    ? `${running.note}…`
                    : sender.missing
                      ? sender.label
                      : payLabel(owed.length)}
                </button>
                {!busy && (
                  <button
                    type="button"
                    className="chip chip--xs chip--plain"
                    aria-disabled={running !== null || undefined}
                    onClick={() => running === null && void drop(swap)}
                  >
                    Don’t pay them
                  </button>
                )}
              </div>
            )}
            {failed?.id === id && !pending && (
              <p className="waiting__text" role="alert">
                {failed.text}
              </p>
            )}
          </section>
        );
      })}
      {local.feeAsk && (
        <FeeIncrease
          unit={local.feeAsk.token ?? chainOf(chain).native}
          previousFee={local.feeAsk.previousFee}
          newFee={local.feeAsk.newFee}
          relayer={local.feeAsk.relayer}
          onContinue={() => local.feeAsk?.answer(true)}
          onCancel={() => local.feeAsk?.answer(false)}
        />
      )}
    </Reveal>
  );
}

function Payee({ chain, address }: { chain: ChainId; address: string }) {
  const found = useAddressName(chain, address);
  return (
    <span title={address}>{found.state === 'named' ? `@${found.name}` : shortMoor(address)}</span>
  );
}
