import { useContext, type ReactNode } from 'react';
import {
  chainOf,
  decimalsOf,
  feeTopUp,
  floorTo,
  priceOf,
  toInput,
  type Symbol,
} from '../lib/market';
import { useSession } from '../lib/session';
import { Term } from '../components/InfoTip';
import { askDeposit, askWithdraw, OpenTab, type WithdrawPick } from './connect';
import { FeeCell, type DetailRow } from './parts';
import type { Relay, RelayerPart } from './privacy';
import { TIPS } from './tips';

/**
 * The way out of "Insufficient private balance": a press that opens Deposit on the token that ran short. Null where
 * no trade box is around to switch.
 */
export function useDepositFirst() {
  const openTab = useContext(OpenTab);
  return (token: Symbol, amount?: string) =>
    openTab
      ? () => {
          askDeposit(token, amount);
          openTab('deposit');
        }
      : null;
}

/** Opens Deposit on a small amount of the native coin, for when no private note is left to pay the relayer fee. */
export function useDepositForFees() {
  const { chain } = useSession();
  const depositFirst = useDepositFirst();
  const native = chainOf(chain).native;
  return (fee: number) =>
    depositFirst(
      native,
      toInput(floorTo(feeTopUp(fee, priceOf(native)), decimalsOf(native)), decimalsOf(native)),
    );
}

/** Opens Withdraw with what was typed so far, for a payment that turns out to go to a wallet. */
export function useOpenWithdraw() {
  const openTab = useContext(OpenTab);
  return openTab
    ? (pick: WithdrawPick) => {
        askWithdraw(pick);
        openTab('withdraw');
      }
    : null;
}

/** Public or Private in one word; what an onlooker can read sits behind the (?). */
export const visibleRow = (value: 'Public' | 'Private', tip: ReactNode): DetailRow => ({
  key: 'visible',
  label: (
    <Term tip={tip} label="What is visible onchain?">
      Visibility
    </Term>
  ),
  value,
});

/** The wallet sends it itself, so it pays the gas at send time and no amount is known yet. */
export const walletGasRow: DetailRow = {
  key: 'gas',
  label: <Term tip={TIPS.walletGas}>Network gas</Term>,
  value: '—',
};

/**
 * Who pays the network: a relayer, for its fee in whichever coin the action pays it with, or the wallet itself when it
 * sends.
 */
export function relayerRow(relay: Relay, { amount, token, from }: RelayerPart): DetailRow {
  if (relay.relay === 'self') return walletGasRow;
  return {
    key: 'relayer',
    label: <Term tip={relay.noPool ? TIPS.noPool : TIPS.relayer}>Relayer fee</Term>,
    value: relay.noPool ? (
      '—'
    ) : (
      <FeeCell amount={amount} token={token} {...(from === undefined ? {} : { from })} />
    ),
  };
}
