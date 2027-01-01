---
title: Contracts
description: The Pool, the per-token Reserves, the swap adapter, and how a token-holder vote is the only way to upgrade them.
slug: technical/contracts
group: Technical
order: 10
updated: 2027-01-01
---

# Contracts

On each chain Moor deploys one Pool, one Reserve per token and one swap adapter. None of them has an owner or an admin. Each sits behind an upgradeable proxy, and only the Moor governance contract can upgrade it (see [Upgrades](#upgrades)).

## Pool

The Pool checks proofs and keeps the record of notes: which notes exist and which have been spent. It holds no money. One Pool serves every Reserve on its chain.

## Reserves

Each Reserve holds one token, and only its Pool can move it. Keeping tokens apart means a bug in one token, a token that cheats, or a freeze by its issuer does not reach the others.

- **Any token gets one.** A token with no Reserve gets one the first time someone deposits it or swaps into it, created in that same transaction by a separate factory. Nobody approves it and there is no vote. Withdrawals and swaps out of a token never create one. The factory puts each Reserve at an address you can compute in advance, so you can approve a deposit before the Reserve exists.
- **Approval and deposit together.** Where the wallet supports it, the app hands it both calls as one batch (EIP-5792), which the account runs in a single transaction (EIP-7702). The approval is for the exact amount and the deposit uses it up. Other wallets send the two calls one after the other.
- **Per-deposit cap.** A Reserve created at deployment can have a limit for a single deposit, set then for good. No Reserve on Robinhood Chain has one, and a Reserve created later never does. What remains is the largest amount a note can hold.
- **Amounts are measured.** A deposit counts only what actually arrived, so a token that takes a fee on transfer cannot be deposited. It can still arrive as a swap's output, which counts what came in.
- **Fees kept apart.** Moor fees collect in the Reserve, counted apart from user funds. Anyone can call a sweep that sends them to one fixed address. If an issuer freezes that address, only the sweep stops; withdrawals keep working.
- **Refund cap.** Each deployment fixes the most native coin a withdrawal can carry as a refund. It can be zero.

## Private Swap

A Private Swap goes through Moor's swap adapter, set for each chain when Moor is deployed there. The Reserve hands it the input, and the adapter trades through the venues your route names, in the same transaction, so the swap is instant. On Solana the program calls Raydium instead, as [Moor on Solana](/docs/technical/solana) describes. On the other chains:

- **Uniswap v2, v3 and v4.** Each hop of a route can use a v2 pair, a v3 pool or a v4 pool, and one route can mix them. The adapter finds v2 and v3 pools through Uniswap's own factories and v4 pools by their key in Uniswap's pool manager.
- **Any other venue.** A route can also call any other contract: a launchpad's bonding curve for a token that has not graduated yet, or a v4 pool with a hook through Uniswap's own router. These calls run in a small contract the adapter creates for that one swap and never uses again. It gets exactly the swap's input, has no power over any Moor contract, and may not call the swap's own reserves or the adapter. The app builds such routes for Pons, the largest launchpad on Robinhood Chain, and for tokens that graduated from it. Other venues need only a change in the app, not in the contracts.
- **Plain v4 hops skip hooks.** When a route names a v4 pool directly, the adapter uses only pools with no hook. A hooked pool is reached only through a route of calls, which your minimum bounds like every other route.
- **Your minimum holds.** The adapter checks what actually reached the output Reserve against your minimum and reverts the whole swap below it. A pool that takes less than the full input also reverts the swap, so nothing is left behind in the adapter.
- **Quotes stay on chain.** The app prices routes by asking Uniswap's quoter contracts through your RPC, never a price service, which would see what you are about to trade.

<!-- with swaps between chains -->

## Swap to another chain

`MoorAccounts` gives every key pair one account, at an address that follows from the key alone and is the same on all four EVM chains. A swap uses two such accounts, one where the money leaves and one where it arrives, with keys your browser works out from your Moor keys for that swap only.

The pool pays your withdrawal to the first account. In the same transaction that account carries out the order its key signed: sell for what the bridge takes, hand it to the bridge, pay the relayer. An order lists every call with its amounts, the fee and who gets it. It runs once and whole, or not at all, and a relayer can change nothing in it. When the money arrives, the second account's order puts it into the pool. If a bridge returns the money, it goes back to the first account, and an order from there puts it back into your private balance.

The contract has no owner, holds no funds of its own and cannot be upgraded. On Solana no such contract is needed: a one-time key holds the money for a moment and signs the same steps itself.

<!-- end -->

<!-- with swaps to solana -->

## Swap to a Solana wallet

This is a withdrawal to an address made for that one swap. In the same transaction, a contract at that address sells what arrived for the chain's stablecoin and places an order with deBridge. Its address is worked out from the terms: what the sale must bring, the token, the Solana wallet and the least it must receive. Changing any of them gives another address, so a relayer cannot change them.

If the order is cancelled, the bridge can pay the money back only to that same address. From there only you can move it, into your private balance or to an address you name. The key that cancels an order comes from your Moor keys and never leaves your device.

<!-- end -->

## What nobody can do

There is no pause, no freeze and no seizure. Through the contracts as deployed, nobody can:

- move, block or recover anyone's funds;
- change the fee rates or the fee address;
- block an address from using the contracts.

## Upgrades

The Pool, every Reserve, the swap adapter, the relayer registry and the relay router can be upgraded, which replaces their code while keeping their addresses and balances. One contract holds that right: the Moor governance contract. No person, team or multisig holds it. Moor's program on Solana follows other rules until the token exists, given at the end of this section. All Reserves read their code from one shared beacon that the governance contract owns, so one vote upgrades every Reserve at once, however many tokens have one.

The governance contract acts only on a proposal that Moor token holders voted for:

- **Voting power is locked tokens.** Holders lock Moor in the governance contract to vote. Tokens you voted with stay locked until the proposal could run, whether it passes or not, so the same tokens cannot vote twice and nobody can borrow tokens just for a vote.
- **Proposing** needs 0.1% of the token supply locked by the proposer. The proposer writes the title and the text. A proposal can carry up to 16 contract calls, or none: a proposal with no calls changes nothing and only records what holders think of it.
- **Voting** lasts 5 days. A proposal passes if more tokens vote for it than against it and at least 10% of the supply votes for it. Votes for close 12 hours before the end.
- **Comments.** A voter can add a comment of up to 1,000 bytes to a vote. It is public and stays on the chain for good.
- **Waiting.** A passed proposal waits 5 days before anyone can apply it. If you disagree, withdraw during that time.

Before the Moor token exists, the governance contract has no token and accepts no proposal, so nobody can upgrade these contracts. One address, fixed at deployment, can set the token once, after announcing it onchain 7 days before, and has no other power. After that, only a passed proposal can change the token or these voting rules.

An upgrade can change anything in these contracts, including the code that holds funds. If one holder or a group gathered enough tokens to pass a proposal, they could replace that code with code that takes funds once the 5 days pass. Bugs can be fixed in place the same way, through a vote and the same wait; nobody can pause the contracts while that happens.

On Solana, a program is upgraded by whoever holds its upgrade authority. Until the Moor token exists, that is a time-locked account the Moor contributors control. An upgrade has to be put on the chain first and can run 5 days later at the earliest, and shortening that wait takes the same 5 days. Once the token exists, the authority passes to a program that acts only on votes held on Robinhood Chain.

## Where the code is

The source of the contracts on Robinhood Chain is [verified on Sourcify](https://repo.sourcify.dev/4663/0x00000000333a85a114daE0eC29c4A626caEcd1bd). The app and the circuit are at https://github.com/moor-cash. All of it is under the GNU General Public License, version 3.
