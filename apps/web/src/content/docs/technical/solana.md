---
title: Moor on Solana
description: The Moor program on Solana, how a Private Swap goes through Raydium, and which tokens can be used.
slug: technical/solana
group: Technical
order: 10.5
updated: 2027-01-01
---

# Moor on Solana

Solana has its own Moor pool. It uses the same circuit, the same finished [trusted setup](/ceremony) and the same encryption as the pools on the other chains, and your wallet's one signature opens it too. What differs is the program around it and where swaps go.

## The program

One program checks the proofs, keeps the record of notes and holds the tokens. Each token sits in a vault of its own, and only the program can move what is in it. The first deposit of a token, or the first swap into it, opens its vault. Nobody has to approve a token.

As on the other chains, there is no pause and no freeze, and the program counts what actually arrived. Who can upgrade it is under [Upgrades](/docs/technical/contracts#upgrades).

## Private Swap through Raydium

A Private Swap on Solana trades in Raydium's pools: concentrated liquidity (CLMM), constant product (CPMM) and AMM v4. The whole swap is one transaction. It either completes or leaves everything as it was.

1. The app reads the pools' accounts through your node and works out the price in your browser. No price service is asked.
2. It compares every direct pool with the routes through one token in between, and takes the one that pays most.
3. Your proof fixes the route and the least you accept.
4. The program calls Raydium once, through an account that can spend only that swap's input. Then it measures what reached the vault. If that is less than your minimum, the whole transaction fails and nothing moves.

The pair and the amounts are public, as they are on every chain. Who swapped is not, when a relayer sends it.

## Which tokens you can use

The app lists SOL and these: USDC, USDT, USD1, EURC, WBTC, JitoSOL, JUP, RAY, PUMP, PYTH, WIF and TRUMP.

To use another token, paste its address into the search. The app looks for its Raydium pools and works out what a $1,000 trade would lose there. If that is more than 5%, the token cannot be swapped. The same limit holds for each swap: when the amount you enter would lose more than 5%, the button says that the market cannot fill it.

The app also turns down tokens it could not count correctly:

- tokens that keep part of every transfer, or are about to;
- tokens whose balance is shown with a multiplier or with interest, such as tokenized stocks.

Some issuers can freeze a token or take it back. The app says so before you add one, and that power also reaches tokens inside Moor.

## Fees

The Moor fees are the same as [everywhere else](/docs/fees). A relayer on Solana takes its fee in SOL or straight in the token you move, with no sale in between. It asks for more when it has to open a token account for the recipient or the vault of a token nobody has used in Moor yet, because Solana keeps a deposit for each new account.

## Reading the pool

A Solana node hands over a pool's transactions one at a time, and most free ones keep only about a day of them. So the app gets the past from the relayer in large pieces and the newest from a node, and asks a node that keeps everything for whatever is still missing. [Supported chains](/docs/supported-chains) names them.

Every answer is checked against the pool. The program hashes every record into a running hash that it keeps on chain. The app does the same with what it has read, and shows a balance only when both come out equal.

## Who learns what

For a token Moor does not list, the app asks the relayer where it trades, and the relayer looks the address up in Raydium's public list. Raydium sees the relayer asking, not you.

When someone pays you in a token this browser has not seen, the app asks the node about it together with other unlisted tokens in the pool, which makes it harder to tell which one is yours.
