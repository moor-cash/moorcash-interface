---
title: Relayers
description: Who sends your private transaction to the chain, how the app picks one, and what they can see.
slug: relayers
group:
order: 6
updated: 2027-01-01
---

# Relayers

A relayer sends your private transaction to the chain for you and pays its gas. Because the relayer's address appears as the sender, your own wallet stays off the transaction.

For now there is one relayer, run by Moor. The others can join once the relayer registry is deployed, which needs the Moor token. Moor's relayer then registers and stakes like everyone else, burns part of its stake on every transaction, and is picked no more often than any other. You won't have to change anything. The [list](/relayers) will mark it "Run by Moor", so you can choose another one or send from your own wallet.

A green tick under "Verified" on the list means the relayer's server answered with the same wallet address it is listed under. It shows that the server and the address belong together, and says nothing about how well the relayer behaves.

## How the app picks one

This is how it works once the registry is deployed. Until then the app asks Moor's relayer for its fee and sends through it.

1. The app reads the [relayer registry](/relayers), a contract on Robinhood Chain that lists active relayers for every chain Moor is on. To be listed, a relayer puts up a stake in the registry: 0.1% of the token's total supply, the same for everyone. On Robinhood Chain, relayers send through the registry's relay router, which burns a small part of that stake for every transaction they relay. If the app sees a relayer send around the router, it stops offering that relayer on your device.
2. It asks each listed relayer for its fee list. That request is the same for every visitor and carries nothing about you.
3. It works out one price for all of them from the current gas price, then draws one at random. Every relayer that takes that price has the same chance. Staking more, or asking for less, does not get a relayer picked more often.
4. Your browser builds the proof with that relayer's fee in it and sends the proof to the relayer.
5. The app checks the chain to confirm the transaction went through. It does not take the relayer's word for it.

If that relayer fails, the app tries the next one in the draw. Relayers that ask for more than the common price come last, starting with the lowest fee. If the next one charges more, the app shows you the old and the new fee and waits for you to agree. If none is left to try, nothing is sent, and the app offers to send from your own wallet.

You can also pin a relayer by hand in Settings.

## What a relayer can and cannot do

A relayer can:

- see your IP address and the transaction it sends;
- refuse to send it, or be offline;
- log what it sees. Moor's relayer keeps no logs of the requests it serves, but it still sees their IP address and timing while it sends them.

On Solana the relayer also hands the app the pool's past transactions, which free nodes there soon drop, and tells it where a token trades that Moor does not list. The app checks both on the chain.

A relayer cannot:

- spend your funds or change the amount or recipient, because the proof fixes them;
- charge more than the fee in the proof;
- read your private balance or your history.

## Paying a relayer

Relayers are paid in the chain's native coin. On Solana they can also take the token you move, and then nothing is sold. The fee comes out of what you move: a swap pays it from its route, and a withdrawal sells a small part of the token in the same transaction. A Private Send uses that coin from your private balance when you have enough and sells a little of the token when you don't.

When a private send pays from the token, the size of that small sale and the token are public. The recipient and the amount you send are not.

If no pool trades your token for the native coin, keep a little private native coin for the fee. The relayer gets the whole fee. Moor takes no share of other relayers' fees, and its own relayer is paid the same price as the rest. See [Fees](/docs/fees).

## Stake and burn

This starts with the registry. A stake is one seat in the draw, and more tokens on the same seat do not change the odds. Someone who wants a second seat has to stake the full amount again.

For every transaction a relayer sends on Robinhood Chain, the relay router burns tokens worth 10% of the relayer fee from that relayer's stake. They are gone for good, and nobody receives them, Moor included. The fee is set to cover the burn, so a relayer that sends more also burns more without losing money on it.

Burns lower the stake over time. A relayer stays in the draw until its stake is below 90% of a seat, which leaves time to top it up. Taking tokens out is different: a relayer that unstakes below a full seat leaves the draw at once.

## Sending without a relayer

In Settings, set "Private transactions" to "My wallet" to send from your own wallet instead. You pay gas directly and there is no relayer fee. The cost is privacy: your wallet address is public as the sender of that transaction.

If no relayer takes fees on that chain, or the fee can be paid neither from the token nor from private native coin, the app sends from your own wallet, and anyone can see that wallet as the sender. The button then leaves out the word "privately", and Visibility in the fees above it says so. Wait for a relayer if you don't want that. Your saved setting does not change, and the app goes back to a relayer once one is available and its fee can be paid.

Sending from your own wallet always works. No relayer can stop you from using Moor.

## Running a Relayer Agent

Anyone can run one, on the same terms as Moor's, and nobody has to approve you. It gets transactions to send once the registry is deployed and it has a stake there. You need a server, a public https address, a wallet with a little gas money, and a stake in the registry on Robinhood Chain. The server can be in any country. We recommend one in the European Union, where the law protects personal data strictly. The agent runs the relayer for you: it publishes your fee list at `{your url}/fees`, sends the transactions it receives through the relay router, which burns part of your stake per transaction, and restarts the relayer when it stops. It pauses when something looks wrong and alerts you when gas money or stake runs low. It cannot move your funds. [Run a relayer](/docs/run-a-relayer) takes you through the setup. If you run one, you are responsible for following the law that applies to you.

Register, add stake and manage your listing on the [Relayer Agent page](/relayers/join).
