---
title: How privacy works
description: What Moor hides, what stays public, and the habits that decide how private you really are.
slug: how-privacy-works
group:
order: 4
updated: 2027-01-01
---

# How privacy works

Moor keeps a shared pool of funds on each chain. Inside the pool, balances are notes that only their owner can read. When you spend a note, your browser makes a zero-knowledge proof that you own a valid note and have not spent it before. The contract checks the proof without learning which note it was.

## What is public

Anyone reading the chain can see:

- **Deposits:** the wallet that deposited, the token, the amount and the 0.15% fee.
- **Withdrawals:** the receiving address, the token, the amount and the 0.15% fee.
- **Private Swaps:** the token pair, the amounts in and out, and the pools the swap went through.
- **Every pool transaction:** that it used the Moor pool, when, and the relayer's address and fee.
- **Self-sent transactions:** if you send from your own wallet instead of through a relayer, your wallet address.

## What is hidden

- Who sent to whom inside the pool.
- The amount of a Private Send.
- Which deposit a withdrawal or swap came from.
- Your private balance.

## What that means in practice

Your deposit and your withdrawal are both public. Moor hides the connection between them, and that connection is only as hidden as the crowd you are in.

These habits weaken your privacy:

- **Withdrawing soon after depositing.** If few people used the pool in between, the link is easy to guess.
- **Matching amounts.** Depositing 1,234.56 USDC and withdrawing 1,233.33 a day later points straight back to you.
- **Withdrawing to the wallet you deposited from.** That joins the two ends for anyone watching.
- **Sending from your own wallet.** Without a relayer, your wallet is the public sender.
- **A new or small pool.** Each chain has its own pool, and each new deployment starts empty. Early users have less cover.
- **A token few people hold.** Your crowd is the people holding the same token. ETH and USDG should have the most company; a stock or meme token has less, and a token you added by address may have only you. If you are the only one who brought a token in, the next withdrawal of that token is plainly yours.

These help:

- Wait, and let other activity pass between deposit and withdrawal.
- Use round, common amounts.
- Withdraw to a fresh wallet, and let a relayer send it. If your own wallet sends the withdrawal, the transaction names both wallets.
- Go through [Before you withdraw](/docs/how-to-use-moor#before-you-withdraw).
- Leave the sending to the relayer, as the app does by default. The button says "privately" when a relayer sends the transaction, and leaves the word out when your own wallet does.
- Use your own RPC node or a VPN. The node sees your IP address next to the transactions you send, even when a relayer sends them. In a large pool, someone who runs a node could also compare which parts of the record you load with the public deposits and withdrawals, and guess which wallet is yours.

Moor does not measure your privacy for you and does not promise anonymity. Treat it as a tool that removes some links, and assume that a determined observer with enough data can still guess some of them.

## Who can see what

<!-- with usernames -->

| Party               | Sees                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anyone on chain     | Everything under "What is public"                                                                                                                                                                                                                                                                                                                                                                                                                    |
| The relayer you use | Your IP address and the transaction it sends for you. It cannot spend your funds or change where they go. On Solana, also which token you look up when Moor does not list it.                                                                                                                                                                                                                                                                                                                                            |
| Your RPC node       | Your IP address; your wallet address when the app reads your public balance; each private transaction you send, because the app checks it with the node before sending and then asks whether it landed. This holds even when a relayer sends it. Once a pool is large, also which parts of the pool's record your device loads, about 200 transactions each: the ones that hold yours and some others as cover.                                                                                                                                                                                                     |
| The person you pay  | The amount and the memo of the note you sent them                                                                                                                                                                                                                                                                                                                                                                                                    |
| Moor                | The list of usernames, which is public. The usernames server also sees your IP address when the app loads that list or checks a name, and your full Moor address while you set one; it keeps neither. The status server sees your IP address when the app asks whether Moor is working, and does not keep it. If the draw gives you Moor's relayer, that relayer sees your IP address and when you sent, and keeps no logs. Once a pool is large, the sync server sees your IP address when the app opens or saves an encrypted copy of your balance; it cannot open that copy and does not keep the address. The web host that serves the app sees your IP address and which files were requested. See the [Privacy Policy](/privacy-policy). |

<!-- without usernames -->

| Party               | Sees                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Anyone on chain     | Everything under "What is public"                                                                                                                                                                                                                                        |
| The relayer you use | Your IP address and the transaction it sends for you. It cannot spend your funds or change where they go. On Solana, also which token you look up when Moor does not list it.                                                                                                                                                                |
| Your RPC node       | Your IP address; your wallet address when the app reads your public balance; each private transaction you send, because the app checks it with the node before sending and then asks whether it landed. This holds even when a relayer sends it. Once a pool is large, also which parts of the pool's record your device loads, about 200 transactions each: the ones that hold yours and some others as cover.                         |
| The person you pay  | The amount and the memo of the note you sent them                                                                                                                                                                                                                        |
| Moor                | Your IP address when the app asks Moor's status server whether Moor is working; it is not kept. If the draw gives you Moor's relayer, that relayer sees your IP address and when you sent, and keeps no logs. Once a pool is large, the sync server sees your IP address when the app opens or saves an encrypted copy of your balance; it cannot open that copy and does not keep the address. The web host that serves the app sees your IP address and which files were requested. See the [Privacy Policy](/privacy-policy). |

<!-- end -->

<!-- with swaps to solana -->

When you swap to a Solana wallet, the bridge that carries it, deBridge, sees your IP address, the token and a rounded amount while the app asks it for a price.

<!-- end -->

<!-- with swaps between chains -->

## Swaps to another chain

Anyone can see that an amount of a token left the pool on one chain, which bridge took it, and what arrived on the other chain. A bridge's order joins the two ends, so they count as one public move. It runs between two accounts that are used once and never again. Nothing on chain says whose deposit paid for it or whose private balance it went to. If you send it to a wallet, that wallet is public.

The app asks Moor's price server, which asks Relay, deBridge, Mayan and LI.FI. They see that server and not your IP address. Until you confirm, they are only told the two tokens and a rounded amount. When Relay or LI.FI is the one chosen, it also learns the exact amount and the two one-time accounts. Moor's server passes questions on and keeps none of them.

The amount and the time can still give a swap away, so the advice under [Before you withdraw](/docs/how-to-use-moor#before-you-withdraw) applies here as well.

<!-- end -->

## Before real funds

These privacy properties rely on a circuit that has not had an independent cryptographic review yet. Until it has, treat them as design goals. The note encryption is not quantum-safe. See [Cryptography](/docs/technical/cryptography).
