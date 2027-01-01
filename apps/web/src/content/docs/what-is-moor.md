---
title: What is Moor
description: A private balance next to your normal wallet, run by contracts nobody controls.
slug: what-is-moor
group:
order: 2
updated: 2027-01-01
---

# What is Moor

On a public blockchain, everyone can see what your wallet holds and everyone you pay. Moor adds a private balance that sits next to your wallet. Funds inside it can move between Moor users without the chain showing who paid whom or how much.

## How it fits together

- **The pool.** On each chain, Moor keeps a shared pool of funds in smart contracts. Inside the pool, balances are notes: encrypted records that only their owner can read.
- **Proofs.** To spend a note, your browser builds a zero-knowledge proof that you own it and have not spent it before. The contract checks the proof without learning which note it was.
- **Your keys.** Your private balance is opened by your normal wallet. You sign one message, and the app turns that signature into your Moor keys. Nothing extra to back up.
- **Relayers.** A relayer can send your private transactions for you, so your own wallet does not appear as the sender. Moor runs the first one. Anyone can run a Relayer Agent once the relayer registry is deployed.

## What you can do

- **Deposit** tokens from your wallet into your private balance. 0.15% Moor fee.
- **Receive** to your Moor address, which stays the same on each chain.
- **Private Send** to another Moor address. Free. Recipient and amount stay hidden; so does the sender when a relayer sends it.
- **Private Swap** one token for another inside your private balance, through Uniswap, or Raydium on Solana. 0.20% Moor fee.
- **Withdraw** to any wallet, your own included. 0.15% Moor fee.

<!-- with swaps between chains -->

You can also swap into a token on another chain, straight into your private balance there. Bridges run by others carry the money: Relay, deBridge, Mayan or LI.FI, whichever leaves you the most.

<!-- end -->

<!-- with swaps to solana -->

From the other chains you can also swap into a token in a Solana wallet. A bridge run by others, deBridge, carries the money there.

<!-- end -->

The app offers private features only. There is no public trading mode.

## What Moor is not

- **Not a custodian.** Moor never holds your funds or your keys. The contracts have no owner and no admin; only a vote of Moor token holders can upgrade them, after a 5-day wait. On Solana, until the token exists, the Moor contributors can upgrade the program, also after 5 days in public.
<!-- with swaps between chains -->
- **Not a bridge.** Each chain has its own pool. When you swap to another chain, a bridge run by others carries the money.
<!-- without swaps between chains -->
- **Not a bridge.** Each chain has its own pool. Funds do not move between chains inside Moor.
<!-- end -->
- **Not a promise of anonymity.** Moor hides some links between transactions, not all of them. See [How privacy works](/docs/how-privacy-works).

## Where things stand

Moor is built for every chain. It is live on Robinhood Chain, Base, Ethereum, BNB Chain and Solana today, and more will follow. The public [trusted setup ceremony](/ceremony) is done. An independent cryptographic review has not been done yet. See [Supported chains](/docs/supported-chains) and [Security](/docs/security).
