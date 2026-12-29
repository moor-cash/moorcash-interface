# MOOR app

The web app: the private balance, Private Swap, Send and Withdraw, the docs and the legal pages. It is a static site;
every key and proof stays in the browser.

```sh
pnpm --filter @moor/web dev        # dev server; `pnpm dev:chain` in this folder adds a local chain with a real pool
pnpm --filter @moor/web test       # unit tests
pnpm --filter @moor/web build      # production build into dist/
pnpm test:e2e                      # Playwright, from the repository root
```

## Deploying

The app is hosted on Cloudflare Pages (`wrangler.jsonc`). Build-time settings come from `VITE_MOOR_*` variables,
listed with what each one does in [`.env.example`](.env.example). They are public: Vite writes them into the
JavaScript it serves, so only contract addresses and URLs go there.

1. Set the variables in the Pages project (or in `.env.production.local` for a local build) and build:
   `pnpm --filter @moor/web build`.
2. Deploy `dist/` from this folder with your own Cloudflare login: `npx wrangler pages deploy`.

Robinhood Chain stays "Coming soon" until `VITE_MOOR_POOL_ROBINHOOD`, `VITE_MOOR_POOL_ROBINHOOD_BLOCK` and
`VITE_MOOR_PROVING_URL` are all set. The proving key is about 85 MB, over the Pages limit of 25 MiB per file, so it is
served in parts. Before the build, run `pnpm --filter @moor/web proving:files`: it downloads the ceremony's final key
from its public release, checks it and writes the parts to `public/proving`, each plain and gzipped. Then set
`VITE_MOOR_PROVING_URL=/proving`. The app fetches the gzipped parts, 37 MB in all, joins them in the browser and refuses
a file whose SHA-256 is not the one in `proving/files.json`.

With the BNB Chain pool set, also run `pnpm --filter @moor/web history:bnb` before each release and commit the file it
writes. No free node searches old blocks on that chain, so the app reads the pool's transactions from this list and
searches only for those that came after it.

`public/_headers` carries the Content-Security-Policy. It allows `'wasm-unsafe-eval'` and `blob:` workers because
the prover compiles WebAssembly, and snarkjs, which checks the ceremony keys and proves in browsers without vector
instructions, starts its threads from `blob:` URLs.

## Credits

UI icons are [Solar](https://www.figma.com/community/file/1166831539721848736) by 480 Design, used under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Full notices are in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
