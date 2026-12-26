---
title: Introduction
description: What these docs cover and where to start.
slug: introduction
group:
order: 1
updated: 2026-12-26
---

# Introduction

Moor is open-source privacy software for EVM blockchains. It gives you a private balance next to your normal wallet. You deposit tokens from your wallet, and inside Moor you can send them to other Moor users and swap them without your wallet showing up as the sender. When you want them back in a normal wallet, you withdraw.

> Moor is live on Robinhood Chain, at https://moor.cash. The other chains are not open yet. No independent cryptographic review has been done yet, so a flaw nobody has found could lose funds. Do not put in more than you can afford to lose.

## What these docs cover

- **[What is Moor](/docs/what-is-moor):** the idea in one page, and what Moor does not do.
- **[How to use Moor](/docs/how-to-use-moor):** unlock, deposit, receive, send, swap and withdraw, step by step.
- **[How privacy works](/docs/how-privacy-works):** what is public, what is hidden, and the habits that make the difference.
- **[Fees](/docs/fees):** every cost you can pay, and who receives it.
- **[Relayers](/docs/relayers):** who sends your transaction, and what they can and cannot see.
- **[Supported chains](/docs/supported-chains):** where Moor is planned to run, and in what order.
- **[Security](/docs/security):** how Moor is built, what it depends on, and where things stand.
- **[FAQ](/docs/faq):** short answers to common questions.

The **Technical** pages go one level deeper, into the [contracts](/docs/technical/contracts), the [cryptography](/docs/technical/cryptography) and [how your keys are made](/docs/technical/wallet-keys). Developers can use a private balance from their own programs with the [SDK](/docs/sdk).

## Source code

The app, the circuit, the relayer and the SDK are at https://github.com/moor-cash. The source of the contracts on Robinhood Chain is [verified on Sourcify](https://repo.sourcify.dev/4663/0x00000000333a85a114daE0eC29c4A626caEcd1bd). The SDK is under the MIT license, and everything else under the GNU General Public License, version 3. Report security problems privately through the repository's Security tab, not in a public issue.
