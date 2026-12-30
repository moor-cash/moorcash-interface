---
title: FAQ
description: Short answers to the questions people ask most.
slug: faq
group:
order: 10
updated: 2026-12-30
---

# FAQ

## Is Moor live?

Yes, on Robinhood Chain, for ETH, USDG and any token with a Uniswap pool there. The other chains are not open yet. The [trusted setup ceremony](/ceremony) is done. An independent cryptographic review has not been done yet, so read [Security](/docs/security) first.

## Which chains will Moor support?

We want Moor on every chain. Robinhood Chain is open today. Base, Ethereum and BNB Chain come next, and more will follow. No chain counts as supported until its tests pass. See [Supported chains](/docs/supported-chains).

## Does Moor hold my money?

No. Your funds sit in contracts that have no owner or admin. Nobody, Moor included, can move or recover them through the contracts as they are. The contracts can be upgraded, but only by a vote of Moor token holders followed by a 5-day wait, and nobody can upgrade them before the Moor token exists. Some token issuers can freeze addresses, including a Moor reserve, and chain operators can delay or block transactions. See [Security](/docs/security).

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

No. The contracts offer no way to reverse, freeze or recover anything. A token-holder vote could in principle replace the contracts' code, but that takes at least 10 days from proposal to effect and the current code has no such function.

## Does Moor see my data?

<!-- with usernames -->

Only a username, if you set one. The app uses no analytics or cookies. Moor runs a server for usernames: it keeps the name and a fingerprint of your Moor address, never the address, and no logs. A second one tells the app whether Moor is working and learns nothing about you beyond your IP address, which it does not keep. The app searches the list of names on your device, so Moor never learns whom you pay. A third server helps once a pool is large, and is explained [below](#how-does-my-balance-open-fast-in-a-large-pool). Moor also runs a relayer. When it sends for you, it sees your IP address and when you sent, like any relayer, and keeps no logs of either. Your browser also talks to blockchain nodes, a price feed and, once others run them, their relayers. See the [Privacy Policy](/privacy-policy).

<!-- without usernames -->

No. The app uses no analytics or cookies. Moor runs a server that tells the app whether Moor is working; it sees your IP address when asked and does not keep it. A second one helps once a pool is large, and is explained [below](#how-does-my-balance-open-fast-in-a-large-pool). Moor also runs a relayer. When it sends for you, it sees your IP address and when you sent, like any relayer, and keeps no logs of either. Your browser also talks to blockchain nodes, a price feed and, once others run them, their relayers. See the [Privacy Policy](/privacy-policy).

<!-- end -->

## How does my balance open fast in a large pool?

At first the app reads every transaction of the pool, which is the same work for everyone. Once more than about 2,000 of them are new to your device, it asks Moor's server for a short list of all of them instead. It finds yours on your device, then loads them from the chain and checks that they match the list. Moor's relayer builds the same list on its own and signs it, and the app uses only a list that both agree on.

The server also keeps an encrypted copy of what your device found, so that a new phone or browser does not start from the beginning. Moor cannot open that copy or tell whose it is. If it is ever lost, your money is not: the app reads the chain again and says that it is still checking until it is sure of the number.

You can deposit while that check runs. If you set your own node in Settings, the app does not use this server and reads everything itself.

## Do I need ETH in my private balance to send USDC?

No, on Robinhood Chain. Relayers are paid in ETH, and when you hold no private ETH the app sells just enough of your USDC in the same transaction to cover the fee. The review shows what it takes before you confirm.

This needs a pool that trades your token for ETH. If there is none, or the chain has no relay router yet, keep a little private native coin for the fee. Without it the app sends from your own wallet and says so above the button, which makes your wallet the public sender.

## Can I move funds between chains inside Moor?

No. Each chain has its own pool. Withdraw on one chain and deposit on the other; both steps are public.

## Can I prove my funds did not come from a hack?

Not today. Work on a way to show this without giving up your privacy has started, but nothing is built and the app does not offer it.

## Where is the source code, and how do I report a bug?

At https://github.com/moor-cash. Report security bugs privately through the repository's Security tab, not in a public issue.
