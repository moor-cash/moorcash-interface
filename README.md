# MOOR interface

The web app for MOOR: a private balance on each chain where a MOOR pool is deployed, with deposit, Private Send,
Private Swap and withdraw, plus the governance vote, the relayer pages, the docs and the legal pages. It is a static
React site. Keys, notes and proofs stay in the browser. Two small Cloudflare Workers sit beside it, for usernames and for the status page.

The contracts, the circuits and the trusted setup live in [moor-cash/moorcash-core](https://github.com/moor-cash/moorcash-core).
This repository keeps a source copy of the client packages the app needs and the contract ABIs, nothing else.

## Run it

You need Node 24 and pnpm 11 (`corepack enable` picks the pinned version).

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm test         # unit tests
pnpm build        # production build in apps/web/dist
pnpm test:e2e     # Playwright smoke tests against the production build
```

Copy `apps/web/.env.example` to `apps/web/.env.local` to point the app at deployed contracts. Every value there is
public: Vite writes it into the JavaScript it serves. With no addresses set, each feature that needs one says so.

`pnpm --filter @moor/web dev:chain` runs a local chain with a real pool. It needs a moor-core checkout next to this
repository (or `MOOR_CORE` set to one) with its dependencies installed, plus Foundry.

## Layout

| Path                  | What it is                                                                        |
| --------------------- | --------------------------------------------------------------------------------- |
| `apps/web`            | The app (Vite, React). Deploy notes are in its README.                             |
| `apps/names`          | The usernames server at names.moor.cash, a Cloudflare Worker.                      |
| `apps/status`         | The status page at status.moor.cash, a Cloudflare Worker that checks every minute. |
| `packages/shielded`   | Client side of the shielded pool: keys, addresses, scanning, transactions, prover. |
| `packages/circuits`   | TypeScript reference for the circuit hash, Merkle tree, notes and swap data.       |
| `packages/contracts`  | The contract ABIs, copied from moor-core. No Solidity.                             |
| `packages/config`     | Shared TypeScript and ESLint presets.                                              |

`packages/shielded` and `packages/circuits` are copies of the same packages in moor-core; change them there first.
When the contracts change, run `pnpm --filter @moor/contracts sync <path-to-moor-core>`; the web tests fail if the
app calls a function or reads an event the new ABIs no longer have. ADR numbers in code comments refer to the
decision records in moor-core.

## Status

Experimental. The app proves with the final key of the public setup ceremony, which finished on 17 December 2026;
[the docs](https://moor.cash/docs/ceremony) say how to check it. The local chain from `dev:chain` uses a test key. Use at
your own risk.

## License

GPL-3.0-only. See [LICENSE](LICENSE).
