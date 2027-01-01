---
title: Supported chains
description: Where Moor runs today, the nodes the app asks on each, and what differs between them.
slug: supported-chains
group:
order: 7
updated: 2027-01-01
---

# Supported chains

Moor is built for every chain. Today it runs on five: Robinhood Chain, Base, Ethereum, BNB Chain and Solana, and more will follow. Deposit, Private Send, Withdraw and Private Swap work the same way on each.

## Tokens

Each chain takes its own coin and any token that trades there: on Solana in a Raydium pool, elsewhere in a Uniswap v2, v3 or v4 pool. The app lists a few on each:

- **Base and Ethereum.** ETH, USDC, USDT and DAI, and WBTC on Ethereum.
- **BNB Chain.** BNB, USDC, USDT and DAI.
- **Robinhood Chain.** ETH, USDG and the most traded tokens there: Bitcoin as cbBTC, Robinhood's stock and fund tokens such as NVDA, AAPL and SPY, and two of the chain's own, PONS and CASHCAT.
- **Solana.** SOL, USDC, USDT, USD1, EURC, WBTC, JitoSOL, JUP, RAY, PUMP, PYTH, WIF and TRUMP.

You can add any other token by pasting its address. Moor has not checked those. On Solana the token also needs enough liquidity: a $1,000 trade may lose at most 5%. [Moor on Solana](/docs/technical/solana) has the details.

Moor opened after the [trusted setup ceremony](/ceremony) and before the independent cryptographic review. See [Security](/docs/security).

## The chains

| Chain           | Native coin | Default RPC in the app            |
| --------------- | ----------- | --------------------------------- |
| Robinhood Chain | ETH         | `rpc.mainnet.chain.robinhood.com` |
| Base            | ETH         | `base-rpc.publicnode.com`         |
| Ethereum        | ETH         | `ethereum-rpc.publicnode.com`     |
| BNB Chain       | BNB         | `bsc-dataseed.bnbchain.org`       |
| Solana          | SOL         | `solana-rpc.publicnode.com`       |

On Ethereum the default RPC keeps only recent blocks, so the app reads the pool's history from `eth.api.pocket.network`.

No free node searches old blocks on BNB Chain. So every release of the app comes with a list of the pool's transactions up to that day, the same for everyone, and the app finds the later ones by itself. It asks `bnb-mainnet.g.alchemy.com`, then `rpc.sentio.xyz` and `56.rpc.thirdweb.com` when that one is busy, how many private notes the pool held at one block and another, which leads it to the blocks that added some. It reads the transactions from BNB Chain's own nodes, under `bnbchain.org`, `defibit.io` and `ninicoin.io`, and the last hour from `bsc-rpc.blockreq.com`. Then it counts what it read against the pool's contract, so a transaction missing from the list does not go unnoticed. Once the pool there has more than about 200 transactions, [Moor's server](/docs/faq#how-does-my-balance-open-fast-in-a-large-pool) tells the app which ones to read, and the app searches by itself only when that server is away or wrong. The app starts reading once your wallet is connected, so most of it is done by the time you have signed. The first time in a browser it can still take a few seconds longer on BNB Chain than on the others. After that the app reads only what is new. If you lock your balance, your next visit reads the whole history again while you sign.

Free nodes on Solana keep about a day of transactions. The app gets the older ones from the relayer, which has already read the pool, and asks `xrpc.sh`, a node that keeps them all, for any that are still missing. The program keeps a running hash of every record in the pool, and what the app has read must end at that same hash, so a node or relayer that leaves something out or changes it is caught.

If a default RPC does not answer within a few seconds, the app asks a second node, run by someone else. One node answers for balances, prices and transactions, another for the pool's history, which few nodes keep in full:

| Chain           | Second node                       | Second node for the pool's history |
| --------------- | --------------------------------- | ---------------------------------- |
| Robinhood Chain | `robinhood-rpc.publicnode.com`    | `robinhood.api.pocket.network`     |
| Base            | `mainnet.base.org`                | `base.api.pocket.network`          |
| Ethereum        | `eth.api.pocket.network`          | `rpc.mevblocker.io`                |
| BNB Chain       | `bsc-rpc.publicnode.com`          | `bsc-rpc.publicnode.com`           |
| Solana          | `solana-rpc.blockreq.com`         | `solana.api.pocket.network`        |

On every chain but Solana, the second nodes also check the first, and for older transactions so do `rpc.sentio.xyz` on Base, Ethereum and BNB Chain and `56.rpc.thirdweb.com` on BNB Chain. Before a transaction in the pool counts toward your private balance, the app asks a node run by someone else for the same transaction and compares the two answers. If they differ, the app asks again, and until they agree it says it is checking your balance and shows no number. If no second node answers, the balance opens on the first node's word and the check is made as soon as one does.

The older part of the pool's history on Robinhood Chain comes with the app, so that opening a balance does not have to wait for a node to hand it over. It is put together before each release, only from transactions that two nodes report the same way, and the app still compares the result with the pool itself.

While no node answers, the app keeps asking and carries on by itself when one does. If the connection drops right after your wallet sends a transaction, the app waits to learn whether it went through, so don't send it again.

You can replace any default RPC with your own `https://` node in Settings. The app then reads everything new on that chain from yours and asks no second node and no server of Moor's for it. A relayer is still asked for its fee. On Solana, use a node that keeps every transaction since the pool opened. With one that keeps a day of them, a balance opens only in a browser that has read the pool within the last day.

## One pool per chain

<!-- with swaps between chains -->

Each chain has its own pool, its own Moor addresses and its own keys. A [swap to another chain](/docs/how-to-use-moor#swap-to-another-chain) takes money out of one pool and puts it into the other, with a bridge in between. Both ends are public.

Every chain can be swapped to from every other. Relay and deBridge serve all of these ways. Mayan serves those between Base, Ethereum, BNB Chain and Solana, and LI.FI most of those between the four EVM chains. Where more than one can carry a swap, Moor takes the one that leaves you the most.

<!-- without swaps between chains -->

Each chain has its own pool, its own Moor addresses and its own keys. Funds do not move between chains inside Moor. To move value to another chain, withdraw on one chain and deposit on the other. Both steps are public.

<!-- end -->

Each new pool starts empty, so early users on a chain have less cover. See [How privacy works](/docs/how-privacy-works).

## The relayer registry

The list of relayers for every chain will live in one registry contract on Robinhood Chain, which the app reads whichever chain you use. Until it is deployed, Moor's own relayer sends private transactions on all five. See [Relayers](/docs/relayers).

## Chain powers

Every chain has operators with powers Moor cannot override. On Robinhood Chain the operator screens transactions, can block or delay them, and can upgrade the chain without a waiting period. Other chains have their own sequencers, validators and upgrade rules. Moor is only as available as the chain under it.
