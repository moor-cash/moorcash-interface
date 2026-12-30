---
title: How voting works
description: Who can change Moor's contracts, how a proposal passes, and what a vote could do to your funds.
slug: governance
group:
order: 8.5
updated: 2026-12-23
---

# How voting works

Moor's Pool, Reserves, relayer registry and relay router can be upgraded, and the voting rules themselves can be changed. Only the Moor Governance contract can do either, and it acts only by running a proposal that passed a vote of people who lock Moor tokens. Proposals and votes are on the [Vote](/vote) page.

## Before the token

Until the Moor token exists and is set in the Governance contract, nothing can be locked and nothing can be proposed, so nobody can upgrade these contracts, the team included. One address, fixed at deployment, can set the token once and has no other power. It has to announce the token onchain 7 days before, so everyone can read the token's code first.

Solana is the exception. Until the token exists, the Moor contributors can upgrade Moor's program there without a vote. Each upgrade waits 5 days in public before it can run, which leaves time to withdraw. Once the token exists, that right passes to the vote described here.

## The rules

- **Voting power is locked Moor.** You lock Moor in the Governance contract. Your voting power on a proposal is everything you have locked when you vote. There is no delegation.
- **Proposing takes 0.1% locked.** Anyone with at least 0.1% of the token supply locked can propose up to 16 changes at once. Each change is an upgrade of one contract or a change to the voting rules. An address can have one open proposal at a time.
- **Voting lasts 5 days.** You vote For or Against. Votes for close 12 hours before the end and votes against are taken to the end, so support that turns up at the last minute can always be answered. Voting again while the vote is open replaces your earlier vote, using what you have locked at that moment.
- **A proposal passes when** more votes are for than against, and at least 10% of the supply voted for it. Votes against never help a proposal reach that share. The 0.1% and the 10% are taken from the supply when the proposal was made, rounded up.
- **Locked tokens stay locked.** Tokens you voted with can't be unlocked until the proposal could run, 10 days after it was made, whether it passes or not. Tokens you proposed with stay locked until the vote ends. One date covers all of them.
- **A passed proposal waits 5 days.** Then anyone can run it during the next 7 days, paying the gas. If nobody runs it in that time, it expires. A proposal can also be overtaken: once a newer one has changed the same contract, the older one can never run.
- **The rules change only by vote.** The 0.1%, the 10%, the 5-day vote and the 5-day wait are the starting values. A passed proposal can change them within fixed bounds: at most 5% to propose, at most 30% for the quorum, a voting period between 5 and 30 days, and a wait between 5 and 90 days.
- **Votes are public.** A vote is tied to the wallet address that cast it, not to your private balance.

## What a vote could do

A passed vote can replace the code of the Pool and the Reserves that hold deposits. If one group gathered enough votes, it could install code that takes funds. That is why every passed proposal waits 5 days before it can run: you can read exactly what it changes and withdraw first.

The [Vote](/vote) page shows each proposal's changes in plain words: which contract, its current code and the new code, and any rule it changes. Check that new code is verified on the explorer before you vote, and watch for proposals you don't trust.

No proposal can touch the Moor that people have locked. Moor sent to the Governance contract without locking it stays there for good.

Vote early if you can. Whoever orders the chain's transactions could hold yours back for a while, and a vote sent in the last hours has the least time to get through.

More detail: [Security](/docs/security) and [Contracts](/docs/technical/contracts).
