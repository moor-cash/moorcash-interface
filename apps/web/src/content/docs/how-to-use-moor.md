---
title: How to use Moor
description: Unlock, deposit, receive, send, swap and withdraw, one step at a time.
slug: how-to-use-moor
group:
order: 3
updated: 2027-01-01
---

# How to use Moor

> Moor is live on Robinhood Chain, Base, Ethereum, BNB Chain and Solana, at https://moor.cash.

## What you need

- A browser wallet extension such as MetaMask, Rabby or Coinbase Wallet, or Phantom for Solana.
- Some of the chain's native coin for gas: ETH, BNB on BNB Chain or SOL on Solana.
- The tokens you want to make private.

## 1. Connect and unlock

Connect your wallet. To open your private balance, the wallet asks you to sign a message called "Moor account key". In the wallet it reads "Moor account key v2". This is not a transaction and costs nothing.

One signature is enough. MetaMask, Phantom, Brave Wallet and Trust Wallet are asked only once. Moor cannot tell in advance whether another wallet will open the same balance again later, so it asks that wallet for the same signature once more before your first deposit, or before it shows your Moor address. After that, this browser opens your private balance by itself whenever the same wallet connects, until you press Lock now in Settings. One signature opens your private balance on every chain, and the app reads each chain's balance so Portfolio shows them together. Your wallet can sign on any network. Each chain still gets its own keys and its own Moor address. The same wallet always gives the same keys, so you can unlock from any browser.

Two things follow from this:

- Losing your wallet means losing your private balance. There is no separate recovery phrase.
- Only sign "Moor account key" in the Moor app. A site that gets that signature can see and spend your private balance on every chain.

More detail: [Wallet keys](/docs/technical/wallet-keys).

## 2. Deposit

Pick a token and an amount and confirm in your wallet. The Moor fee is 0.15% of the amount, and the rest lands in your private balance. You also pay gas. There is no maximum.

Depositing a token takes two steps on the chain: your wallet allows Moor to take that amount, then the deposit takes it. If your wallet can do both at once, you confirm one time and they go through together or not at all. The first time, such a wallet may ask you to turn on its smart account; your address stays the same. If you say no, or your wallet cannot do it, you confirm the two steps one after the other. The chain's own coin always takes one confirmation, and so does every deposit on Solana.

A deposit is public: anyone can see your wallet address, the token and the amount.

## 3. Receive

Open Wallet to copy your Moor address. It is long and starts with a short chain prefix. Give it to whoever is paying you. Your wallet has one on each chain and it stays the same, so people you give it to can tell that it is the same address.

<!-- with usernames -->

### Set a username

A username is optional. Open Settings, type a name under Username and choose Set username. The app asks once more, because a username is permanent: you cannot change or remove it later. Setting it takes a second, costs nothing and sends no transaction. Within about ten minutes, anyone who enters your Moor address sees the name before they pay.

The name belongs to one address on one chain. To use it on another chain, switch to that chain, open Settings and choose Use it here too. The public list then shows that both addresses are yours.

<!-- end -->

## 4. Private Send

Paste a Moor address and an amount. The app builds a proof in your browser. There is no Moor fee. Who received it and how much stay hidden. Who sent it stays hidden too when a relayer sends it; send from your own wallet and that wallet is public.

The person you pay sees it within seconds if their private balance is open, marked Pending until the block is settled, about a second later on Robinhood Chain. To hear about payments while you are in another tab, turn on Payment alerts in Settings.

<!-- with usernames -->

If the address has a username, a line under the field says who you are sending to. Ask them once whether that is their name. The payment always goes to the address, so one without a username works just as well.

<!-- end -->

Private Send only takes Moor addresses. To pay an ordinary wallet, use Withdraw.

## 5. Private Swap

Swap one token for another inside your private balance. The token list is ordered by what each token traded in the last 24 hours; to swap a token that is not on it, paste its contract address into the search. The swap goes through Uniswap, or through [Raydium](/docs/technical/solana) on Solana. The token pair and the amounts are public; who swapped is not. The Moor fee is 0.20%. Set price protection to limit how far the price may move before the swap fails.

<!-- with swaps to solana -->

### Swap to a Solana wallet

On the other chains the token list also has SOL and USDC on Solana, and you can paste the address of any other token there. A swap into one of these goes to a Solana wallet and not to your private balance. Connect that wallet or type its address, then confirm once, as for any other swap.

deBridge, a bridge run by others, carries the money, usually within seconds. The receiving wallet, the token and the amounts are public, as they are for a withdrawal. Nothing on chain links them to your deposit, but the amount and the timing can still give it away, so the advice under [Before you withdraw](#before-you-withdraw) applies here too.

If nobody at the bridge fills the swap, it stays on the Swap page. After five minutes you can cancel it there, which costs a Solana wallet about 0.036 SOL. The bridge can cancel a swap too, at no cost to you. Either way the money comes back as the stablecoin the swap was paid in, USDG on Robinhood Chain and USDC elsewhere, and you put it in your private balance again from the same page. Your wallet pays a little gas for that, and anyone can see that it is the wallet behind this swap.

<!-- end -->

<!-- with swaps between chains -->

### Swap to another chain

The Buy list has the tokens of every chain Moor runs on. Pick one that lives on another chain and the swap ends there, in your private balance on that chain. To pay a wallet instead, turn on "Send to a wallet" and enter its address. That wallet is then public, as with a withdrawal.

Bridges run by others carry the money. Moor asks Relay, deBridge, Mayan and LI.FI for every swap and takes the one that leaves you the most after all fees. The details under the price name it and say how long it usually takes.

Keep the page open for about 20 seconds after you confirm. By then the last step is signed and the relayer holds it. The relayer sends it once the money arrives, so the swap finishes without you. It cannot change the amount or where the money goes. If you close the page too early, your browser asks first. If the relayer is down, Moor finishes the swap the next time you open your private balance.

If nobody at the bridge fills the swap, the money comes back to your private balance on the chain it left, less the fees. This usually takes about five minutes with deBridge and a quarter of an hour with Mayan. Relay sends it back by itself as well, less the cost of doing so, and you have to open Moor again for the last step. With LI.FI it takes at least two days, and you have to open Moor again after that. What comes back is the coin the bridge was given: the chain's own coin or its stablecoin, which may not be the token you sold.

<!-- end -->

## 6. Withdraw

Send funds from your private balance to any wallet, your own included. The Moor fee is 0.15% of the amount you enter, and the recipient gets the rest. The receiving address, the token and the amount are public.

Moor lets you withdraw any token in your private balance, including one you got from a Private Swap. A token's own contract can still block the transfer. That token then stays where it is until transfers are allowed again, which may be never. Your other tokens are not affected.

### Before you withdraw

Moor's relayer sends your withdrawal, so your own wallet does not show as the sender. The relayer pays the gas and takes its fee out of the amount, so the wallet you withdraw to can be empty. This is how the app works from the start; there is nothing to turn on.

The amount, the token and the wallet that gets the money are still public. These habits make it harder to tell which deposit the money came from:

- **Use a new wallet and keep it apart.** Withdrawing to the wallet you deposited from joins the two ends, and so does moving funds between the two wallets later. The new wallet needs no ETH to receive, but it needs a little for gas (BNB on BNB Chain, SOL on Solana) once it sends something itself. Withdraw that from Moor too.
- **Wait a few days after a deposit or a swap.** That leaves time for other people to deposit and withdraw the same token. If few people use it, wait longer.
- **Leave some behind.** Deposit 50 USDG and 49.925 lands in your private balance. Withdrawing exactly 49.925 points back to that deposit, while 20 could have come from any larger one. The relayer's fee does not blur the match, because the fee is public too. Max takes everything, so it is the easiest amount to match.
- **Split a large amount.** Send the parts on different days, to different wallets. Parts that reach one wallet within minutes add up to one sum. Each part pays its own relayer fee.
- **Swap a rare token first.** If few people hold a token in Moor, its withdrawal is easy to trace. Swap it to ETH or USDG inside your private balance and wait before you withdraw. The swap's amounts are public, so take out a different amount from the one you received.

Check the button before you confirm. "Withdraw privately" means the relayer sends it. If it says only "Withdraw", your own wallet sends it, and the transaction shows that wallet next to the one that gets the money, even a brand new one. That happens when you picked your own wallet in Settings, or when the relayer cannot take the withdrawal right now. Your wallet then opens to confirm. Reject it there if you would rather wait for the relayer.

[How privacy works](/docs/how-privacy-works) explains the reasons.

## Who sends your transaction

By default a relayer sends your private transactions, so your wallet does not appear on chain and does not open to confirm them. For now that is Moor's own relayer, on every chain. The [Relayer Agent page](/relayers) shows its fee and whether it is online. The fee comes out of what you swap, send or withdraw, so you do not need to deposit ETH first. You can turn this off in Settings and send from your own wallet instead. Your wallet then shows up as the sender.

If the relayer cannot take a transaction, or its fee can be paid neither from the token nor from private native coin, the app sends from your own wallet, and anyone can see that wallet as the sender. The button then leaves out the word "privately", and Visibility in the fees above it says so. Wait for the relayer if you don't want that. See [Relayers](/docs/relayers).

## Lock when you are done

Your private balance opens by itself the next time your wallet connects in this browser. On a computer other people use, press Lock now in Settings before you leave: closing the tab or disconnecting is not enough. The next opening then takes a signature again.

To have Moor lock by itself after 15 minutes or an hour without use, set Auto-lock in Settings. It is off by default.
