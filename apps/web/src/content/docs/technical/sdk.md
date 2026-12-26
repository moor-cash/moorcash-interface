---
title: SDK
description: Deposit, send, withdraw and swap from your own program, with the proofs made on your machine.
slug: sdk
group: Technical
order: 13
updated: 2026-12-26
---

# SDK

`@moorcash/sdk` opens a Moor private balance in your own program, on Robinhood Chain. It runs in Node 24 or later and in current browsers. An account has the same private balance here as on moor.cash.

Proofs are made on your machine and payments go to the chain through the RPC you choose. The only thing the SDK fetches from Moor is the proving files: 37 MB, checked against hashes in the package.

> No independent cryptographic review has been done yet, so a flaw nobody has found could lose funds. Do not put in more than you can afford to lose.

## Install

```sh
npm install --allow-remote=root https://github.com/moor-cash/moorcash-sdk/releases/download/v0.1.0/moorcash-sdk-0.1.0.tgz viem
```

npm 12 and later install from a web address only with that flag, or with `allow-remote=root` in the project's `.npmrc`. pnpm needs neither.

The [source](https://github.com/moor-cash/moorcash-sdk) is on GitHub under the MIT license.

## Read prices

This part needs no key.

```ts
import { createMoor } from '@moorcash/sdk';
import { parseUnits } from 'viem';

const moor = createMoor({ rpcUrl: 'https://…' });

const usdg = await moor.token('USDG');
const nvda = await moor.token('NVDA');
const quote = await moor.quote({
  from: usdg.address,
  to: nvda.address,
  amount: parseUnits('100', usdg.decimals),
});

quote.amountOut; // what 100 USDG buys now, after Moor's fee
quote.minOut; // the least the swap accepts
```

- Amounts are bigints in the token's base units. `NATIVE_COIN` stands for ETH.
- `minOut` is 0.5% below `amountOut` unless you pass `slippage`.
- Symbols work only for the tokens on Moor's own list, because anyone can deploy a token called USDG. For any other token, pass its contract address.

## Make payments

```ts
import { NATIVE_COIN, createMoor } from '@moorcash/sdk';
import { fileStorage, nodeProver } from '@moorcash/sdk/node';
import { parseEther, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const prover = await nodeProver({ directory: './moor-circuit' });
const storage = fileStorage('./moor.db');
const balance = await createMoor().open({
  account: privateKeyToAccount(process.env.PRIVATE_KEY as Hex),
  prover,
  storage,
});

const deposit = await balance.deposit({
  token: NATIVE_COIN,
  amount: parseEther('1'),
});
await deposit.settled(); // a few seconds, then the money can be spent

const sent = await balance.send({
  token: NATIVE_COIN,
  amount: parseEther('0.2'),
  to: 'moor1…',
  memo: 'Invoice 42',
});
await sent.settled(); // the change is back in the balance

await balance.withdraw({
  token: NATIVE_COIN,
  amount: parseEther('0.1'),
  to: '0x…',
});

balance.close();
storage.close();
await prover.close();
```

| Call                        | What it does                                                          | Moor fee |
| --------------------------- | --------------------------------------------------------------------- | -------- |
| `deposit`                   | Moves money from the public account into the private balance          | 0.15%    |
| `send`                      | Pays a Moor address, with an optional memo of up to 64 bytes          | None     |
| `withdraw`                  | Pays any public account, which receives the amount less the fee       | 0.15%    |
| `swap`                      | Trades inside the private balance on the terms of a quote             | 0.20%    |
| `sync`                      | Reads new payments from the chain                                     | None     |
| `balances` and `history`    | What the balance holds and did, as of the last `sync`                 | None     |
| `address` and `newAddress`  | Where others can pay you; a new address cannot be tied to the first   | None     |

The public account sends each transaction and pays its network gas. A payment spends whole notes, so what is left of them can be spent only once `settled` resolves; until then a payment that needs it fails with the code `settling`.

## In a browser

Proofs run in workers. Give them a file of their own, `moor-worker.js`:

```js
import '@moorcash/sdk/worker';
```

Then open the balance of the same kind of `account`, with the browser's prover and storage:

```ts
import { createMoor } from '@moorcash/sdk';
import { browserProver, browserStorage } from '@moorcash/sdk/browser';

const prover = browserProver({
  worker: () =>
    new Worker(new URL('./moor-worker.js', import.meta.url), {
      type: 'module',
    }),
});
const balance = await createMoor().open({
  account,
  prover,
  storage: browserStorage(),
});
```

A strict Content-Security-Policy has to allow `'wasm-unsafe-eval'` for scripts, your own origin for workers, and connections to `https://moor.cash` and to your RPC.

## When a payment fails

A payment that fails throws a `MoorError` with a `code`, such as `insufficient-balance`, `price-moved` or `offline`. Arguments that make no sense throw a `RangeError` or a `TypeError`.

> `unconfirmed` means the payment was sent and no answer came back, so it may still arrive. Do not pay again before you have looked up the error's `hash`.

`cause` holds the original error, which can contain your RPC URL. If that URL has an API key in it, keep `cause` out of your logs.

## Keep the keys safe

- The private balance comes from a signature of `account`. The SDK never writes the key or that signature to disk, logs it or sends it anywhere. What a saved scan holds about your balance is encrypted.
- To open a private balance without its public account, pass `keyRoot` from `keyRootOf(account)`. Those 64 bytes can spend the whole private balance on every chain, so guard them like the private key.
- The SDK is for accounts your own program holds. Do not ask visitors of your site to sign the Moor message: whoever gets that signature can take their private balance. To be paid privately, all you need from someone is their Moor address.

## What others can see

- The public account sends every transaction, so the chain shows that it uses Moor, and when.
- Deposits and withdrawals show their token, amount and public account. Swaps show both tokens and amounts. A private send shows neither the amount nor who received it.
- Your RPC sees your IP address and what you ask for. The SDK believes its answers, prices included, so choose one you trust. If you choose none, the SDK uses two public ones.

[How privacy works](/docs/how-privacy-works) explains what makes a payment harder to match.
