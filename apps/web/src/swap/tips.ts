/** Short explanations behind the (?) and (!) next to trade terms. Wording follows the Fees and How privacy works docs. */
export const TIPS = {
  relayer:
    'An independent relayer sends the transaction and pays its gas, so your wallet is not shown as the sender. You pay it back from your private balance in the chain’s native coin.',
  crowd:
    'Your withdrawal is only as hidden as the crowd you are in. Withdrawing soon after a deposit, a matching amount, or to the wallet you deposited from makes the link easy to guess.',
} as const;
