/** Short explanations behind the (?) and (!) next to trade terms. Wording follows the Fees and How privacy works docs. */
export const TIPS = {
  relayer:
    'A relayer sends the transaction and pays its gas, so your wallet is not shown as the sender. Its fee comes out of what you swap, send or withdraw. A send uses private ETH instead when you have some, so it doesn’t show which token moved.',
  mergeFees:
    'Your balance is in several notes, so they are combined before the swap. Each of those transactions pays its relayer in the token you sell.',
  laterFees:
    'The swap itself has room for two other Moor addresses. The rest are paid right after it by private sends, and each of those pays its relayer.',
  walletGas:
    'Your wallet sends this one and pays the network gas itself, so it shows as the sender.',
  route:
    'Which pools the swap goes through. Prices are read from the contracts themselves, so no price service learns what you are about to trade.',
  noPool: 'No relayer quotes a fee until this chain has a Moor pool, so nothing can be sent yet.',
  mixedDeposits:
    'These funds come from more than one deposit. After this, they can no longer be shown to come from a single deposit in a published set.',
  crowd:
    'Your withdrawal is only as hidden as the crowd you are in. Withdrawing soon after a deposit, a matching amount, or to the wallet you deposited from makes the link easy to guess.',
} as const;
