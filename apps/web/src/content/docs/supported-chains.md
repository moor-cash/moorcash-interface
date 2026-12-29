---
title: Supported chains
description: Where Moor runs today, which chains come next, and what differs between them.
slug: supported-chains
group:
order: 7
updated: 2026-12-29
---

# Supported chains

Moor is built for every chain. Robinhood Chain is open today, and the others are not yet: a chain counts as supported only after Moor's tests pass on it.

## Order

1. **Robinhood Chain.** The first network, with no test-network stage first: Deposit, Private Send, Withdraw and Private Swap, for ETH, USDG and any ERC-20 token with a Uniswap v2, v3 or v4 pool there. The app lists ETH, USDG and the most traded tokens there: Bitcoin as cbBTC, Robinhood's stock and fund tokens such as NVDA, AAPL and SPY, and two of the chain's own, PONS and CASHCAT. Any other token is added by pasting its address, and Moor has not checked it.
2. **Base, Ethereum and BNB Chain.** Next, each with its own pool.
3. **More chains.** Their order is not fixed yet.

The [trusted setup ceremony](/ceremony) is done. Robinhood Chain opened first, before the independent cryptographic review. See [Security](/docs/security).

## The chains

| Chain           | Native coin | Default RPC in the app            |
| --------------- | ----------- | --------------------------------- |
| Robinhood Chain | ETH         | `rpc.mainnet.chain.robinhood.com` |
| Base            | ETH         | `base-rpc.publicnode.com`         |
| Ethereum        | ETH         | `ethereum-rpc.publicnode.com`     |
| Arbitrum        | ETH         | `arb1.arbitrum.io`                |
| Optimism        | ETH         | `mainnet.optimism.io`             |
| BNB Chain       | BNB         | `bsc-dataseed.bnbchain.org`       |

On Ethereum the default RPC keeps only recent blocks, so the app reads the pool's history from `eth.api.pocket.network`.

No free node searches old blocks on BNB Chain, so the app finds the pool's transactions there by itself. It asks `rpc.sentio.xyz`, or `56.rpc.thirdweb.com` when that one is busy, how many private notes the pool held at one block and another, which leads it to the blocks that added some. It reads those blocks from BNB Chain's own nodes, under `bnbchain.org`, `defibit.io` and `ninicoin.io`, and the last hour from `bsc-rpc.publicnode.com`, then counts what it read against the pool's contract. The first time you open a private balance in a browser, this takes longer on BNB Chain than on the others. After that the app reads only what is new.

If a default RPC does not answer within a few seconds, the app asks a second node, run by someone else. One node answers for balances, prices and transactions, another for the pool's history, which few nodes keep in full:

| Chain           | Second node                       | Second node for the pool's history |
| --------------- | --------------------------------- | ---------------------------------- |
| Robinhood Chain | `robinhood-rpc.publicnode.com`    | `robinhood.api.pocket.network`     |
| Base            | `mainnet.base.org`                | `base.api.pocket.network`          |
| Ethereum        | `eth.api.pocket.network`          | `rpc.mevblocker.io`                |
| Arbitrum        | `arbitrum-one-rpc.publicnode.com` | `arb-one.api.pocket.network`       |
| Optimism        | `optimism-rpc.publicnode.com`     | `op.api.pocket.network`            |
| BNB Chain       | `bsc-rpc.publicnode.com`          | `bsc-rpc.blockreq.com`             |

While no node answers, the app keeps asking and carries on by itself when one does. If the connection drops right after your wallet sends a transaction, the app waits to learn whether it went through, so don't send it again.

You can replace any default RPC with your own `https://` node in Settings. The app then reads everything on that chain from yours.

## One pool per chain

Each chain has its own pool, its own Moor addresses and its own keys. Funds do not move between chains inside Moor. To move value to another chain, withdraw on one chain and deposit on the other. Both steps are public.

Each new pool starts empty, so early users on a chain have less cover. See [How privacy works](/docs/how-privacy-works).

## The relayer registry

The list of relayers for every chain will live in one registry contract on Robinhood Chain, which the app reads whichever chain you use. Until it is deployed, Moor's own relayer sends private transactions on Robinhood Chain. See [Relayers](/docs/relayers).

## Chain powers

Every chain has operators with powers Moor cannot override. On Robinhood Chain the operator screens transactions, can block or delay them, and can upgrade the chain without a waiting period. Other chains have their own sequencers, validators and upgrade rules. Moor is only as available as the chain under it.
