---
title: Supported chains
description: The six EVM chains Moor is planned for, the order they come in, and what differs between them.
slug: supported-chains
group:
order: 7
updated: 2026-12-24
---

# Supported chains

Moor is planned for six EVM chains. None of them is supported yet: a chain counts as supported only after Moor's tests pass on it.

## Order

1. **Robinhood Chain.** The first network, with no test-network stage first: Deposit, Private Send, Withdraw and Private Swap, for ETH, USDG and any ERC-20 token with a Uniswap v2, v3 or v4 pool there. The app lists ETH, USDG and the most traded tokens there: Bitcoin as cbBTC, Robinhood's stock and fund tokens such as NVDA, AAPL and SPY, and two of the chain's own, PONS and CASHCAT. Any other token is added by pasting its address, and Moor has not checked it.
2. **Base, Ethereum, Arbitrum, Optimism and BNB Chain.** Later, each with its own pool.

The [trusted setup ceremony](/ceremony) is done. Robinhood Chain opens first, before the independent cryptographic review. See [Security](/docs/security).

## The chains

| Chain           | Native coin | Default RPC in the app            |
| --------------- | ----------- | --------------------------------- |
| Robinhood Chain | ETH         | `rpc.mainnet.chain.robinhood.com` |
| Base            | ETH         | `base-rpc.publicnode.com`         |
| Ethereum        | ETH         | `ethereum-rpc.publicnode.com`     |
| Arbitrum        | ETH         | `arb1.arbitrum.io`                |
| Optimism        | ETH         | `mainnet.optimism.io`             |
| BNB Chain       | BNB         | `bsc-dataseed.bnbchain.org`       |

On Ethereum the default RPC keeps only recent blocks, so the app reads the pool's history from `eth.api.pocket.network`. BNB Chain has the same limit, and the node for it will be named here before that chain opens.

If a default RPC does not answer, the app reads your public balance on that chain from a second node:

| Chain           | Second node                       |
| --------------- | --------------------------------- |
| Robinhood Chain | `robinhood-rpc.publicnode.com`    |
| Base            | `mainnet.base.org`                |
| Ethereum        | `eth.api.pocket.network`          |
| Arbitrum        | `arbitrum-one-rpc.publicnode.com` |
| Optimism        | `optimism-rpc.publicnode.com`     |
| BNB Chain       | `bsc-rpc.publicnode.com`          |

You can replace any default RPC with your own `https://` node in Settings. The app then reads everything on that chain from yours.

## One pool per chain

Each chain has its own pool, its own Moor addresses and its own keys. Funds do not move between chains inside Moor. To move value to another chain, withdraw on one chain and deposit on the other. Both steps are public.

Each new pool starts empty, so early users on a chain have less cover. See [How privacy works](/docs/how-privacy-works).

## The relayer registry

The list of relayers for every chain lives in one registry contract on Robinhood Chain. The app reads it from there whichever chain you use. See [Relayers](/docs/relayers).

## Chain powers

Every chain has operators with powers Moor cannot override. On Robinhood Chain the operator screens transactions, can block or delay them, and can upgrade the chain without a waiting period. Other chains have their own sequencers, validators and upgrade rules. Moor is only as available as the chain under it.
