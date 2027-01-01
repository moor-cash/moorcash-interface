---
title: FAQ
description: Short answers to the questions people ask most.
slug: faq
group:
order: 10
updated: 2027-01-01
---

# FAQ

## Is Moor live?

Yes, on Robinhood Chain, Base, Ethereum, BNB Chain and Solana, for the chain's own coin and any token with a Uniswap pool there, or with a deep enough Raydium pool on Solana. The [trusted setup ceremony](/ceremony) is done. An independent cryptographic review has not been done yet, so read [Security](/docs/security) first.

## Which chains will Moor support?

We want Moor on every chain. Today it runs on Robinhood Chain, Base, Ethereum, BNB Chain and Solana, and more will follow. See [Supported chains](/docs/supported-chains).

## Does Moor hold my money?

No. Your funds sit in contracts that have no owner or admin. Nobody, Moor included, can move or recover them through the contracts as they are. The contracts can be upgraded, but only by a vote of Moor token holders followed by a 5-day wait, and nobody can upgrade them before the Moor token exists. Solana is the exception: until the token exists, the Moor contributors can upgrade the program there, and each upgrade waits 5 days in public first. Some token issuers can freeze addresses, including a Moor reserve, and chain operators can delay or block transactions. See [Security](/docs/security).

## Does Moor make me anonymous?

No tool can promise that. Moor hides who sent to whom inside the pool, how much a Private Send was and which deposit a withdrawal came from. Deposits, withdrawals and swap amounts are public. How well the link stays hidden depends on how many people use the pool and on your habits. See [How privacy works](/docs/how-privacy-works).

## What does it cost?

Deposits cost 0.15%, withdrawals 0.15% and Private Swaps 0.20%. Private Sends to a Moor address are free. A relayer, if you use one, is paid a separate fee in the native coin, and Moor takes no share of what other relayers earn. See [Fees](/docs/fees).

## Why do I have to sign a message?

Your private balance's keys are derived from that signature, so there is nothing extra to back up and you can unlock from any browser with the same wallet. The message reads "Moor account key v2". It is not a transaction and costs nothing. One signature opens every chain. Only sign it in the Moor app.

## Why does the app download a 37 MB file?

Your browser builds each proof itself, so nobody else sees which funds you spend. It needs the proving key from the [ceremony](/ceremony) for that, about 37 MB. With your private balance open, the download starts when you go to deposit, send, swap or withdraw, and browsers usually keep the file for later visits. If your browser is set to save data, the download waits until you enter an amount. Everyone gets the same file, and the app checks it against a known hash before using it. Nothing is installed on your device.

## What if I lose my wallet?

You lose your private balance too. There is no separate recovery phrase and nobody who can reset it. Back up your wallet.

## Can Moor undo a transaction or get my funds back?

No. The contracts offer no way to reverse, freeze or recover anything. A token-holder vote could in principle replace the contracts' code, but that takes at least 10 days from proposal to effect and the current code has no such function. On Solana, until the token exists, the Moor contributors can replace the code after 5 days of public notice.

## Does Moor see my data?

<!-- with usernames -->

Only a username, if you set one. The app uses no analytics or cookies. Moor runs a server for usernames: it keeps the name and a fingerprint of your Moor address, never the address, and no logs. A second one tells the app whether Moor is working and learns nothing about you beyond your IP address, which it does not keep. The app searches the list of names on your device, so Moor never learns whom you pay. A third server helps once a pool is large, and is explained [below](#how-does-my-balance-open-fast-in-a-large-pool). Moor also runs a relayer. When it sends for you, it sees your IP address and when you sent, like any relayer, and keeps no logs of either. Your browser also talks to blockchain nodes, a price feed and, once others run them, their relayers. See the [Privacy Policy](/privacy-policy).

<!-- without usernames -->

No. The app uses no analytics or cookies. Moor runs a server that tells the app whether Moor is working; it sees your IP address when asked and does not keep it. A second one helps once a pool is large, and is explained [below](#how-does-my-balance-open-fast-in-a-large-pool). Moor also runs a relayer. When it sends for you, it sees your IP address and when you sent, like any relayer, and keeps no logs of either. Your browser also talks to blockchain nodes, a price feed and, once others run them, their relayers. See the [Privacy Policy](/privacy-policy).

<!-- end -->

## How does my balance open fast in a large pool?

At first the app reads every transaction of the pool, which is the same work for everyone. Once more than about 2,000 of them are new to your device, it asks Moor's server for a short list of all of them instead. It finds yours on your device, then loads them from the chain and checks that they match the list. Moor's relayer builds the same list on its own and signs it, and the app uses only a list that both agree on.

BNB Chain is slower to read, so there the app asks from about 200 transactions on. No free node searches old blocks on that chain, and the server also says which transactions to load. The app counts what it got against the pool's contract, and searches by itself when something is missing.

The server also keeps an encrypted copy of what your device found, so that a new phone or browser does not start from the beginning. Moor cannot open that copy or tell whose it is. If it is ever lost, your money is not: the app reads the chain again and says that it is still checking until it is sure of the number.

You can deposit while that check runs. If you set your own node in Settings, the app does not use this server and reads everything itself.

On Solana there is no such list or copy yet. The app reads the whole pool there, mostly in large pieces from the relayer, and checks what it read against the pool.

## Why does my balance say "Updating…" or "Checking older payments"?

"Updating…" stands beside the balance your browser saw last. The app shows it right away and reads the chain behind it, usually for a few seconds. You can send, swap or withdraw once that is done.

"Checking older payments" shows on an account that is new to this browser, in a pool with a long history. The app is still looking through the older part for payments to you. What you see is yours and you can use it, and the balance can still go up. If you close the page before it has finished, it starts that search again on your next visit.

## Why does my wallet ask once for a deposit, and sometimes twice?

A token deposit has two steps: allowing Moor to take that amount, and the deposit itself. Wallets that can put both in one transaction ask once. Others ask for each step. The result is the same.

Some wallets first ask to turn on a smart account. That is the wallet's own setting, your address and your tokens stay where they are, and you can say no: the app then goes back to two steps and does not ask for it again in that browser.

## Do I need ETH in my private balance to send USDC?

No. Relayers are paid in ETH, or in BNB on BNB Chain. On Solana they take the USDC itself. When you hold none of it privately, the app sells just enough of your USDC in the same transaction to cover the fee. The review shows what it takes before you confirm.

This needs a pool that trades your token for ETH or BNB. If there is none, keep a little of that coin in your private balance for the fee. Without it the app sends from your own wallet and says so above the button, which makes your wallet the public sender.

## Can I move funds between chains inside Moor?

<!-- with swaps between chains -->

Yes, with a swap. Each chain has its own pool, so a bridge carries the money from one to the other, and it ends up in your private balance there. What leaves and what arrives is public; whose it is does not show on chain. See [Swap to another chain](/docs/how-to-use-moor#swap-to-another-chain).

<!-- without swaps between chains -->

No. Each chain has its own pool. Withdraw on one chain and deposit on the other; both steps are public.

<!-- end -->

## Can I prove my funds did not come from a hack?

Not today. Work on a way to show this without giving up your privacy has started, but nothing is built and the app does not offer it.

## Where is the source code, and how do I report a bug?

At https://github.com/moor-cash. Report security bugs privately through the repository's Security tab, not in a public issue.
