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

On Ethereum the default RPC keeps only recent blocks, so the app reads the pool's history from `eth.api.pocket.network`. BNB Chain has the same limit, and the node for it will be named here before that chain opens.

If a default RPC does not answer within a few seconds, the app asks a second node, run by someone else. One node answers for balances, prices and transactions, another for the pool's history, which few nodes keep in full:

| Chain           | Second node                       | Second node for the pool's history |
| --------------- | --------------------------------- | ---------------------------------- |
| Robinhood Chain | `robinhood-rpc.publicnode.com`    | `robinhood.api.pocket.network`     |
| Base            | `mainnet.base.org`                | `base.api.pocket.network`          |
| Ethereum        | `eth.api.pocket.network`          | None                               |
| Arbitrum        | `arbitrum-one-rpc.publicnode.com` | `arb-one.api.pocket.network`       |
| Optimism        | `optimism-rpc.publicnode.com`     | `op.api.pocket.network`            |
| BNB Chain       | `bsc-rpc.publicnode.com`          | None                               |

The second nodes also check the first. Before a transaction in the pool counts toward your private balance, the app asks a node run by someone else for the same transaction and compares the two answers. If they differ, the app asks again, and until they agree it says it is checking your balance and shows no number. If no second node answers, the balance opens on the first node's word and the check is made as soon as one does.

The older part of the pool's history on Robinhood Chain comes with the app, so that opening a balance does not have to wait for a node to hand it over. It is put together before each release, only from transactions that two nodes report the same way, and the app still compares the result with the pool itself.

While no node answers, the app keeps asking and carries on by itself when one does. If the connection drops right after your wallet sends a transaction, the app waits to learn whether it went through, so don't send it again.

You can replace any default RPC with your own `https://` node in Settings. The app then reads everything new on that chain from yours and asks no second node.

## One pool per chain

Each chain has its own pool, its own Moor addresses and its own keys. Funds do not move between chains inside Moor. To move value to another chain, withdraw on one chain and deposit on the other. Both steps are public.

Each new pool starts empty, so early users on a chain have less cover. See [How privacy works](/docs/how-privacy-works).

## The relayer registry

The list of relayers for every chain will live in one registry contract on Robinhood Chain, which the app reads whichever chain you use. Until it is deployed, Moor's own relayer sends private transactions on Robinhood Chain. See [Relayers](/docs/relayers).

## Chain powers

Every chain has operators with powers Moor cannot override. On Robinhood Chain the operator screens transactions, can block or delay them, and can upgrade the chain without a waiting period. Other chains have their own sequencers, validators and upgrade rules. Moor is only as available as the chain under it.
