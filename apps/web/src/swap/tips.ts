/** Short explanations behind the (?) and (!) next to trade terms. Wording follows the Fees and How privacy works docs. */
export const TIPS = {
  moorFeeFree:
    'Moving tokens into your private balance has no Moor fee. Moor charges only on withdrawals and private swaps.',
  moorFeeWithdraw:
    'Moor’s protocol fee: 0.10% of the amount you enter, taken out of that amount. The rate is written into the contracts.',
  relayer:
    'An independent relayer sends the transaction and pays its gas, so your wallet is not shown as the sender. You pay it back from your private balance in the chain’s native coin.',
  gas: 'The chain’s own cost for running a transaction. Moor does not collect or set it. When a relayer sends, the relayer pays it and covers it through its fee.',
  selfSend:
    'Without a relayer, your wallet is the public sender. Anyone can link it to this transaction onchain.',
  minimum:
    'Set by price protection. If the price moves and the swap would return less than this, it stops and nothing swaps.',
  staysPrivate:
    'The part of the output not sent to an address. It goes into your private balance, where only your key can read it.',
  toMoor:
    'A Moor address receives into a private balance in the pool. Who received it and how much stay hidden onchain.',
  toWallet:
    'Sending to a 0x wallet works like a withdrawal: the wallet, the token and the amount are public onchain.',
  crowd:
    'Your withdrawal is only as hidden as the crowd you are in. Withdrawing soon after a deposit, a matching amount, or to the wallet you deposited from makes the link easy to guess.',
} as const;
