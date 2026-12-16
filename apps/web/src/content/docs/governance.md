---
title: How voting works
description: Who can change Moor's contracts, how a proposal passes, and what a vote could do to your funds.
slug: governance
group:
order: 8.5
updated: 2026-12-16
---

# How voting works

Moor's Pool, Vaults, relayer registry and relay router can be upgraded, and the voting rules themselves can be changed. Only the Moor Governance contract can do either, and it acts only by running a proposal that passed a vote of people who lock Moor tokens. Proposals and votes are on the [Vote](/vote) page.

## Before the token

Until the Moor token exists and is set in the Governance contract, nothing can be locked and nothing can be proposed, so nobody can upgrade anything, the team included. The deployer can set the token address once and has no other power.

## The rules

- **Voting power is locked Moor.** You lock Moor in the Governance contract. Your voting power on a proposal is everything you have locked when you vote. There is no delegation.
- **Proposing takes 0.1% locked.** Anyone with at least 0.1% of the token supply locked can propose up to 16 changes at once. Each change is an upgrade of one contract or a change to the voting rules.
- **Voting lasts 5 days.** You vote For or Against. Voting again while the vote is open replaces your earlier vote, using what you have locked at that moment.
- **A proposal passes when** more votes are for than against, and at least 10% of the supply has voted, for and against together. Both shares are taken from the supply when the proposal was made, rounded up.
- **Locked tokens stay locked.** Tokens behind a vote or a proposal can't be unlocked until that vote ends. One date covers every vote you made or cast.
- **A passed proposal waits 7 days.** Then anyone can run it during the next 7 days, paying the gas. If nobody runs it in that time, it expires.
- **The rules change only by vote.** The 0.1%, 10%, 5 days and 7 days above are the starting values. A passed proposal can change them within fixed bounds: the two shares between 0.01% and 100%, the voting period between 1 and 30 days, and the wait between 2 and 90 days.
- **Votes are public.** A vote is tied to the wallet address that cast it, not to your private balance.

## What a vote could do

A passed vote can replace the code of the Pool and the Vaults that hold deposits. If one group gathered enough votes, it could install code that takes funds. That is why every passed proposal waits 7 days before it can run: you can read exactly what it changes and withdraw first.

The [Vote](/vote) page shows each proposal's changes in plain words: which contract, its current code and the new code, and any rule it changes. Check that new code is verified on the explorer before you vote, and watch for proposals you don't trust.

More detail: [Security](/docs/security) and [Contracts](/docs/technical/contracts).
