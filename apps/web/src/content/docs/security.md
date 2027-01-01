---
title: Security
description: Where Moor stands before real funds, what protects your money, and what Moor depends on.
slug: security
group:
order: 8
updated: 2027-01-01
---

# Security

## Where things stand

Moor is live on Robinhood Chain, Base, Ethereum, BNB Chain and Solana.

- **The trusted setup ceremony.** Groth16 proofs need a one-time setup for Moor's circuit. That setup was a public [ceremony](/ceremony), which finished in December 2026. The pool runs on its result.
- **No independent review yet.** Moor opened before an independent cryptographic review of the circuit, the contracts and the wallet code. The review is still to come. Until then, a flaw nobody has found could lose funds, and nobody can step in. Only put in what you can afford to lose.

The contracts and circuits have their own test suites, which do not replace a review.

## What protects your funds

- **No admin.** The contracts have no owner, no pause, no freeze and no seizure. Nobody, Moor included, can touch the funds in them through the code as it is. A token issuer using its own freeze powers is the exception. On Solana, one right stays with the Moor contributors for now: they can upgrade the program there, as described below.
- **Upgrades go through a vote.** The Pool, the Reserves, the relayer registry and the relay router can be upgraded. Only the Moor governance contract can do it, and only after Moor token holders vote for it: holders lock tokens to vote, a proposal needs 0.1% of the supply locked behind it, the vote lasts 5 days, and it passes only if more tokens vote for than against and at least 10% of the supply votes for it. A passed upgrade then waits 5 days before anyone can apply it, so you have time to withdraw first.
- **Before the token, no upgrades outside Solana.** Until the Moor token exists and is set in the governance contract, nobody can propose anything, so nobody can upgrade these contracts. One address, fixed at deployment, can set the token once, after announcing it onchain 7 days before, and has no other power.
- **Solana, before the token.** The Moor contributors can upgrade Moor's program on Solana without a vote. A time lock on the chain makes each upgrade wait 5 days, in public, before it can run. New code could do anything with the funds in the program, taking them included, so withdraw during those 5 days if you don't trust an upgrade. Once the token exists, the right passes to the token vote.
- **What a vote could do.** An upgrade replaces the code that holds your funds. If one holder or a group gathered enough tokens to win a vote, they could replace that code with code that takes funds, after the 5-day wait. Watch for proposals on the [Vote](/vote) page and withdraw during the wait if you don't trust one. [How voting works](/docs/governance) has the full rules.
- **Losses stay per token, mostly.** Each token's losses cannot exceed what that token's reserve holds, and a bug in one token or a freeze by its issuer does not reach other tokens. A bug in the shared circuit or pool, though, could be used against every token on every chain. Nobody can pause the contracts, and a fix through a vote takes at least 21 days.
- **Fees go to one address.** Moor fees sit in each reserve apart from user funds, and the current contracts can only send them to one fixed address.
- **Any token can come in, honest or not.** Anyone can bring any token into Moor, and its reserve is created with no review. A token's contract can be written to charge fees on transfers, shrink balances, block addresses or simply be worthless, and its name can copy a famous one. Whatever it does stays inside that token's reserve: it cannot reach ETH, USDG or any other token's funds. The app labels every token Moor does not list with part of its address, and puts a red mark on one that goes by a listed token's name. No mark is not a clean bill of health: check the address yourself.
- **A token few people hold hides you less.** Each token's holders form their own crowd. If only a handful of deposits and swaps have brought a token in, a deposit and a later withdrawal of it are easy to link. The app shows when a token's crowd is small.
- **Swaps use other people's markets as they are.** A Private Swap trades through Uniswap pools, launchpad curves and, on Solana, Raydium pools. Moor runs none of them. A thin pool or curve gives a bad price, a launchpad can tax early buyers or cap a buy, and a hooked pool runs its own code; your minimum stops the swap from filling below it, and whatever goes wrong stays with the tokens of that swap.
- **A route is code you choose.** A swap through a launchpad or a hooked pool runs a list of calls in a throwaway contract that holds only that swap's input. It cannot reach Moor's reserves or anyone else's funds, but a wrong or hostile route can lose that input; the app builds routes only from contracts it has checked.

More detail: [Contracts](/docs/technical/contracts).

## Your keys

- Your Moor keys come from your wallet's signature of the "Moor account key" message. They are never sent anywhere. So you sign only once, this browser keeps a sealed copy for each wallet and opens it when that wallet connects again.
- **Only sign that message in the Moor app.** Anyone who has the signature can see and spend your private balance on every chain. A site that asks for it is trying to steal from you.
- If you lose your wallet, you lose your private balance. There is no other recovery.
- **Anyone who can use your browser with your wallet connected can open and spend your private balance,** and a payment sent by a relayer does not ask your wallet again. Lock now in Settings removes the sealed copy. Press it on a shared computer, or set Auto-lock, which is off by default.

More detail: [Wallet keys](/docs/technical/wallet-keys).

## What Moor depends on

- **Uniswap and Raydium.** Private Swaps go through Uniswap's contracts, or Raydium's programs on Solana. A flaw in them, or a pool that gives a bad price, affects the swaps that use it. Raydium can upgrade its programs.
- **The chain.** Chain operators can delay or block transactions and upgrade their chains. On Robinhood Chain the sequencer screens transactions, and forcing a transaction in through the base layer is not a reliable way around it.
- **Token issuers.** USDC, USDT and some other tokens can freeze addresses, including a Moor reserve. Any token you add by address can do the same, or worse: on Solana some issuers can also take tokens back, and the app says so before you add one. Tokens bridged by a custodian, such as Binance-Peg tokens on BNB Chain, also depend on that custodian.
- **The cryptography.** Groth16 on BLS12-381, Poseidon2, ristretto255 and ChaCha20-Poly1305. The note encryption is not quantum-safe. See [Cryptography](/docs/technical/cryptography).
- **The ceremony.** The setup is safe if, in each of its two phases, at least one participant was honest and destroyed their secret.
- **Relayers and RPC nodes.** At least one honest relayer, or your own wallet, is needed to get transactions through.

<!-- with swaps to solana -->

A swap to a Solana wallet also depends on deBridge. Others run it, and they can upgrade or pause it. From the start of the swap until it arrives, that money is with the bridge and no longer in Moor, so a flaw or a pause there can delay it or lose it. The rest of your balance stays in Moor and is not affected.

<!-- end -->

<!-- with swaps between chains -->

A swap to another chain also depends on the bridge that carries it: Relay, deBridge, Mayan or LI.FI. Others run them and can upgrade or pause them. From the start of the swap until the money arrives or comes back, it is with the bridge and not in Moor, and a flaw there can delay it or lose it. Relay lost money from its deposits in an attack on 1 January 2027. It runs again and has not yet published the cause. Moor can stop using a bridge within a minute, without a new version of the app. The rest of your balance stays in Moor and is not affected.

<!-- end -->

## Check what you run

- Use the app from the official address announced at https://github.com/moor-cash, or build it yourself from the source.
- Check that the contract addresses the app uses match the published ones.
- Your wallet should never be asked to sign "Moor account key v2" on any other site.

## Reporting a vulnerability

Do not open a public issue for a security bug. Use private vulnerability reporting on the Moor repositories at https://github.com/moor-cash.
