---
title: How to use Moor
description: Unlock, deposit, receive, send, swap and withdraw, one step at a time.
slug: how-to-use-moor
group:
order: 3
updated: 2026-12-25
---

# How to use Moor

> Moor is live on Robinhood Chain, at https://moor.cash. The other chains are not open yet. No independent cryptographic review has been done yet, so a flaw nobody has found could lose funds. Do not put in more than you can afford to lose.

## What you need

- A browser wallet extension such as MetaMask, Rabby or Coinbase Wallet.
- Some of the chain's native coin (ETH, or BNB on BNB Chain) for gas.
- The tokens you want to make private.

## 1. Connect and unlock

Connect your wallet. To open your private balance, the wallet asks you to sign a message called "Moor account key". In the wallet it reads "Moor account key v2". This is not a transaction and costs nothing.

One signature is enough. MetaMask, Phantom, Brave Wallet and Trust Wallet are asked only once. Moor cannot tell in advance whether another wallet will open the same balance again later, so it asks that wallet for the same signature once more before your first deposit, or before it shows your Moor address. After that, this browser opens your private balance by itself whenever the same wallet connects, until you press Lock now in Settings. One signature opens your private balance on every chain, and the app reads each chain's balance so Portfolio shows them together. Your wallet can sign on any network. Each chain still gets its own keys and its own Moor address. The same wallet always gives the same keys, so you can unlock from any browser.

Two things follow from this:

- Losing your wallet means losing your private balance. There is no separate recovery phrase.
- Only sign "Moor account key" in the Moor app. A site that gets that signature can see and spend your private balance on every chain.

More detail: [Wallet keys](/docs/technical/wallet-keys).

## 2. Deposit

Pick a token and an amount and confirm in your wallet. The Moor fee is 0.15% of the amount, and the rest lands in your private balance. You also pay gas. ETH and USDG each have a maximum per deposit, fixed when the reserves were deployed; every other token has none.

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

Private Send only takes Moor addresses. To pay an ordinary 0x wallet, use Withdraw.

## 5. Private Swap

Swap one token for another inside your private balance. The token list is ordered by what each token traded in the last 24 hours; to swap a token that is not on it, paste its contract address into the search. The swap goes through a Uniswap router fixed for that chain. The token pair and the amounts are public; who swapped is not. The Moor fee is 0.20%. Set price protection to limit how far the price may move before the swap fails.

Private Swap comes after Deposit, Private Send and Withdraw in the delivery plan.

## 6. Withdraw

Send funds from your private balance to any wallet, your own included. The Moor fee is 0.15% of the amount you enter, and the recipient gets the rest. The receiving address, the token and the amount are public.

Moor lets you withdraw any token in your private balance, including one you got from a Private Swap. A token's own contract can still block the transfer. That token then stays where it is until transfers are allowed again, which may be never. Your other tokens are not affected.

### Before you withdraw

Look at the button first. "Withdraw privately" means a relayer sends it. "Withdraw" alone means your own wallet does, and the transaction then shows that wallet next to the one that gets the money, even a brand new one.

No relayer is running yet, so for now every withdrawal shows the wallet that sent it, and none of the tips below can hide that. If that matters to you, wait for a relayer before you withdraw.

Once a relayer sends for you, these habits make it harder to tell which deposit the money came from:

- **Use a new wallet and keep it apart.** Withdrawing to the wallet you deposited from joins the two ends, and so does moving funds between the two wallets later. The new wallet needs a little ETH for gas (BNB on BNB Chain) before it can send anything. Withdraw that from Moor too.
- **Wait a few days after a deposit or a swap.** That leaves time for other people to deposit and withdraw the same token. If few people use it, wait longer.
- **Leave some behind.** Deposit 50 USDG and 49.925 lands in your private balance. Withdrawing exactly 49.925 points back to that deposit, while 20 could have come from any larger one. Max takes everything, so it is the easiest amount to match.
- **Split a large amount.** Send the parts on different days, to different wallets. Parts that reach one wallet within minutes add up to one sum.
- **Swap a rare token first.** If few people hold a token in Moor, its withdrawal is easy to trace. Swap it to ETH or USDG inside your private balance and wait before you withdraw. The swap's amounts are public, so take out a different amount from the one you received.

[How privacy works](/docs/how-privacy-works) explains the reasons.

## Who sends your transaction

Once relayers run, the app picks one by default to send private transactions for you, so your wallet does not appear on chain. The relayer charges a fee, which on Robinhood Chain comes out of what you swap, send or withdraw, so you do not need to deposit ETH first. You can turn this off in Settings and send from your own wallet instead. Your wallet then shows up as the sender.

If no relayer takes fees on that chain, or the fee can be paid neither from the token nor from private native coin, the app sends from your own wallet, and anyone can see that wallet as the sender. The button then leaves out the word "privately", and Visibility in the fees above it says so. Wait for a relayer if you don't want that. See [Relayers](/docs/relayers).

## Lock when you are done

Your private balance opens by itself the next time your wallet connects in this browser. On a computer other people use, press Lock now in Settings before you leave: closing the tab or disconnecting is not enough. The next opening then takes a signature again.

To have Moor lock by itself after 15 minutes or an hour without use, set Auto-lock in Settings. It is off by default.
