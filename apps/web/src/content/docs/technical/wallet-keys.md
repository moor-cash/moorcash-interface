---
title: Wallet keys
description: How one wallet signature becomes your Moor keys, and what that means for backup and phishing.
slug: technical/wallet-keys
group: Technical
order: 12
updated: 2026-12-25
---

# Wallet keys

Moor has no separate seed phrase. Your keys come from your normal wallet.

## How the keys are made

1. When you unlock, the app asks your wallet to sign a message called "Moor account key". In the wallet it reads "Moor account key v1". It is not a transaction and costs nothing.
2. One signature opens the private balance. Before a new balance can receive anything (your first deposit, or showing your Moor address), the app asks for the same signature again and checks that both give the same keys. A wallet that signs the same message differently each time cannot be used, because the keys would change. A private balance that has already received a payment skips this: an earlier signature gave the same keys. The app then keeps a domain-separated hash of the key root in the browser (never the signature or a key), so it does not ask again on that device.
3. The app turns the signature into the keys that can see and spend your private balance.

One message opens every chain: the app always asks for the Robinhood Chain message, and the keys of each chain come from that one signature with the chain mixed in, so keys on two chains have nothing in common. A wallet on another network may be asked to switch to Robinhood Chain for the signature. Each chain has one Moor address per wallet, the same in every browser. The same wallet always gives the same keys, so you can unlock from any browser.

## Where the keys live

- In the page's memory while your private balance is open. They are never sent anywhere.
- So your wallet signs only once per browser, the app keeps each wallet's key root sealed with AES-GCM in `localStorage`. The key that seals it sits in IndexedDB: a key the page cannot export, or plain key bytes in browsers that cannot keep one, such as those inside some iPhone apps. The sealed copy alone is useless. Someone who copies the whole browser profile, or can use it, may be able to open it.
- Disconnecting, switching account or closing the tab drops the keys from memory and leaves the sealed copy for the next visit. Lock now in Settings removes the sealed copy too, in every tab. So does auto-lock, if you turn it on, after 15 minutes or an hour without use.
- The local cache of your notes is encrypted with a key derived from your viewing keys. Someone who copies the database without your keys sees only ciphertext.

## What follows

- **Losing your wallet means losing your private balance.** Back up your wallet properly. There is no other recovery.
- **The signature is as powerful as the keys.** Anyone who gets it can see and spend your private balance on every chain. Only sign it in the Moor app. A phishing site that asks for it is trying to steal from you.
- **Nobody from Moor will ever ask for it.** Not for support, not for any other reason.
