import { useContext, type ReactNode } from 'react';
import type { Symbol } from '../lib/market';
import { Term } from '../components/InfoTip';
import { askDeposit, OpenTab } from './connect';
import { FeeCell, type DetailRow } from './parts';
import type { Relay } from './privacy';
import { TIPS } from './tips';

/**
 * The way out of "Insufficient private balance": a press that opens Deposit on the token that ran short. Null where
 * no trade box is around to switch.
 */
export function useDepositFirst() {
  const openTab = useContext(OpenTab);
  return (token: Symbol) =>
    openTab
      ? () => {
          askDeposit(token);
          openTab('deposit');
        }
      : null;
}

/** What an onlooker can read, in a few words, with the full account behind the (?). */
export const visibleRow = (value: ReactNode, tip: ReactNode): DetailRow => ({
  key: 'visible',
  label: (
    <Term tip={tip} label="What is visible onchain?">
      Visible onchain
    </Term>
  ),
  value,
});

/**
 * Who pays the network: a relayer, for its fee in the native coin (`from` is the low end while an automatic pick is
 * not drawn yet), or the wallet itself when it sends.
 */
export function relayerRow(relay: Relay, amount: number, from?: number): DetailRow {
  if (relay.relay === 'self')
    return { key: 'gas', label: 'Network gas', value: 'Paid by your wallet' };
  return {
    key: 'relayer',
    label: <Term tip={TIPS.relayer}>Relayer fee</Term>,
    value: relay.noPool ? (
      'Quoted once this chain has a Moor pool.'
    ) : (
      <FeeCell amount={amount} token={relay.native} {...(from === undefined ? {} : { from })} />
    ),
  };
}
