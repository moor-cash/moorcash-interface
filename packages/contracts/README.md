# @moor/contracts (ABIs only)

The typed ABIs of the MOOR contracts, as `const` exports for viem. The Solidity sources, their tests and the
deploy scripts live in [moor-cash/moorcash-core](https://github.com/moor-cash/moorcash-core); this package keeps only the
generated `src/index.ts`.

Do not edit `src/index.ts` by hand. When the contracts change in moor-core, copy the new file:

```sh
pnpm --filter @moor/contracts sync ../moor-core          # copy
pnpm --filter @moor/contracts sync ../moor-core --check  # fail if this copy is stale
```

`apps/web/test/abi.test.ts` fails when the app calls a function, reads an event or decodes an error that the copied
ABIs no longer have, so a contract change that breaks the interface shows up in the web tests.
