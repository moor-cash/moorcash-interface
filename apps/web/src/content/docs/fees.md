---
title: Fees
description: The three kinds of cost in Moor, who receives each one, and how they are worked out.
slug: fees
group:
order: 5
updated: 2027-01-01
---

# Fees

There are three kinds of cost in Moor: the Moor fee, the relayer fee and network gas. The app shows each one by name before you confirm.

## Moor fee

| Action                                    | Moor fee |
| ----------------------------------------- | -------- |
| Deposit                                   | 0.15%    |
| Receive                                   | None     |
| Private Send to a Moor address            | None     |
| Withdraw to any wallet, your own included | 0.15%    |
| Private Swap                              | 0.20%    |

- The fee is worked out on the amount you enter and comes out of it. Deposit 100 USDC and 99.85 USDC lands in your private balance; withdraw 100 USDC and the recipient gets 99.85.
- It is rounded to the nearest smallest unit of the token, with an exact half rounded up.
- There is no maximum. A larger amount pays a proportionally larger fee.
- The rates are written into the contracts. Changing them takes a contract upgrade, which only a vote of Moor token holders can approve, and it then waits 5 days before it takes effect. On Solana, until the token exists, the Moor contributors can make that upgrade, with the same 5-day wait.
- A Private Swap pays the 0.20% only. There is no withdrawal fee on top of it.
- Fees stay in each token's reserve, counted apart from user funds. Anyone can call a sweep that sends them to one fixed address. The current contracts cannot send them anywhere else; only an upgrade could.

## Relayer fee

If a relayer sends your transaction, it is paid a fixed fee per transaction. The app works it out from the current gas price, and it is the same for every relayer that takes that price. One that asks for more is only tried when the others fail. The app shows the fee in the review before you confirm.

- The relayer is paid in the chain's native coin (ETH, or BNB on BNB Chain). On Solana it takes SOL or the token you move, and nothing is sold for it.
- You do not need to deposit that coin first. A swap or a withdrawal pays the fee out of the amount. A Private Send uses the coin from your private balance when you have enough, and otherwise sells just enough of the token you send.
- That sale happens in the same transaction, through a public pool. The app sells about 3% more than the fee needs, in case the price moves; whatever the sale brings goes to the relayer.
- If no pool trades your token for the native coin, the fee comes from your private native coin.
- On Solana the fee is higher when the relayer has to open an account: for a recipient who never held that token, or for a token new to Moor.
- The relayer receives the whole fee. Moor takes no share of other relayers' fees. The only relayer so far is Moor's. The fee covers the gas, with room for the gas price to rise before the transaction is mined. Once the relayer registry is deployed it also covers the stake that is burned. Once others join, the app picks Moor's relayer no more often than any other.
- If the relayer you were given fails and the next one charges more, the app asks you before using it.

Example: a relayed Private Send of 50 USDC with a relayer fee of 0.001 ETH. You pay no Moor fee on the 50 USDC. The relayer gets 0.001 ETH from your private ETH, or from a small part of your remaining USDC if you hold none.

<!-- with swaps to solana -->

## Swap to a Solana wallet

This swap leaves your private balance, so it costs the same as a withdrawal: 0.15%, with no swap fee. The relayer fee applies as usual.

deBridge, which carries the money, charges 0.001 ETH per order, or 0.005 BNB on BNB Chain, however small the order is. The app sells a little of what you swap to pay that and shows it as the bridge fee before you confirm. deBridge also takes 0.04% of the amount, and whoever fills the order on Solana keeps a margin. Both are already in the price you see.

<!-- end -->

<!-- with swaps between chains -->

## Swap to another chain

Such a swap leaves your private balance on one chain and enters it on the other, so it costs a withdrawal and a deposit: 0.15% and 0.15%. Sent to a wallet, it costs the first 0.15% only. There is no swap fee.

Each chain's relayer is paid for its own transaction. The bridge takes a fee too, and sometimes a token has to be sold on the way. The app adds all of it up under Fee before you confirm, and the amount shown as arriving is what is left after it.

- **deBridge** charges a fixed 0.001 ETH, 0.005 BNB or 0.015 SOL for each order, and 0.04% of the amount.
- **Relay** has no fixed charge. Its price already holds its fee.
- **Mayan** has no fixed charge. Its price already holds its fee and what whoever fills the order keeps.
- **LI.FI** charges 0.25% and serves swaps between the EVM chains only.

The fixed charge weighs more on a small swap. Moor picks the bridge that leaves you the most at your amount, so small and large swaps often go different ways. When a swap comes back, you have paid both Moor fees and the relayers, and a bridge may keep a small fee for bringing it back. deBridge returns its fixed charge.

<!-- end -->

## Refund

The contracts support a refund on withdrawals: a small amount of native coin, taken from your private native-coin balance and sent with the withdrawal, so the receiving wallet can pay gas later. Each deployment fixes a cap per transaction, which can be zero. The refund is visible on chain. Moor takes no fee on it.

## Network gas

If you send a transaction from your own wallet, you pay the chain's gas like any other transaction. Moor does not collect or set gas. When a relayer sends it, the relayer pays the gas and covers it through its fee.
