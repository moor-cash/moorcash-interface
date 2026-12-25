import { createContext, useContext } from 'react';
import type { Tab } from '../components/navItems';

/** Opens the connect-wallet sheet; provided by the app shell so any primary button can lead there. */
export const OpenConnect = createContext<(() => void) | null>(null);

/**
 * Opens the private balance from a dialog over the current page, so signing never takes the user away from where
 * they pressed it; leads to the connect sheet instead while no wallet is connected.
 */
export const OpenSign = createContext<(() => void) | null>(null);

const nothing = () => {};
export const useOpenSign = () => useContext(OpenSign) ?? nothing;

/** Opens a tab of the trade box; lets a form point to the step that unblocks it ("Deposit USDC first"). */
export const OpenTab = createContext<((tab: Tab) => void) | null>(null);

// The token, and maybe the amount, a form asked Deposit to start on; read once by the Deposit form when it mounts.
let depositPick: { symbol: string; amount: string } | null = null;
export const askDeposit = (symbol: string, amount = '') => {
  depositPick = { symbol, amount };
};
export const takeDepositPick = () => {
  const pick = depositPick;
  depositPick = null;
  return pick;
};

// What was typed into Send before it turned out to be for a wallet; read once by the Withdraw form when it mounts.
export type WithdrawPick = { symbol: string; amount: string; to: string };
let withdrawPick: WithdrawPick | null = null;
export const askWithdraw = (pick: WithdrawPick) => {
  withdrawPick = pick;
};
export const takeWithdrawPick = () => {
  const pick = withdrawPick;
  withdrawPick = null;
  return pick;
};
