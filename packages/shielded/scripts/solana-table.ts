import { zeroAddress } from 'viem';

import {
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  bestRoute,
  createTable,
  extendTable,
  readPools,
  swapAccounts,
} from '../src/solana/index';
import type {
  Instruction,
  PoolAccounts,
  SolanaAddress,
  SolanaRpc,
  SwapRoute,
} from '../src/solana/index';
import { LISTED_TOKENS } from '../src/solana/listed';
import type { ListedToken } from '../src/solana/listed';
import { clmm } from '../src/solana/venues/clmm';

/** A table holds no more. */
const MOST_ADDRESSES = 256;
/** What one transaction has room for next to its signature. */
const ADDRESSES_AT_ONCE = 25;
const TICK_ARRAY_BYTES = 10_000;
/** Stand-ins for what is another address in every transaction. */
const NOBODY: SolanaAddress = `0x${'01'.repeat(32)}`;
const BETWEEN: SolanaAddress = `0x${'02'.repeat(32)}`;
/** What swaps go through between two pools: SOL and USDC. */
const MIDDLES = [WRAPPED_SOL, LISTED_TOKENS[0]!.mint];
const NULLIFIERS = [1n, 2n, 3n];

const sizes = Array.from({ length: 16 }, (_, i) => 10n ** BigInt(i + 3));

/**
 * The addresses swaps of these tokens name again and again: Moor's own accounts, and those of the pools except the parts
 * a trade picks by where the price stands.
 */
export async function tableAddresses(
  rpc: SolanaRpc,
  pool: PoolAccounts,
  tokens: readonly ListedToken[],
): Promise<SolanaAddress[]> {
  const sold = [{ mint: zeroAddress as SolanaAddress, tokenProgram: TOKEN_PROGRAM }, ...tokens];
  const pools = await readPools(
    tokens.flatMap((t) => t.pools),
    (addresses) => rpc.accounts(addresses),
  );
  const accounts = { authority: pool.scratch, source: pool.scratchIn, target: pool.scratchOut };
  const named = new Set<SolanaAddress>();
  for (const from of sold)
    for (const to of sold) {
      if (from === to) continue;
      const [mintIn, mintOut] = [from, to].map(({ mint }) =>
        mint === zeroAddress ? WRAPPED_SOL : mint,
      ) as [SolanaAddress, SolanaAddress];
      const direct = pools
        .filter((p) => p.mints.includes(mintIn) && p.mints.includes(mintOut))
        .flatMap((p) => {
          const size = sizes.find((amount) => p.quote(mintIn, amount));
          return size ? [p.swap(mintIn, size, accounts)] : [];
        });
      const through = sizes
        .map((amountIn) => bestRoute(pools, { mintIn, mintOut, amountIn, through: MIDDLES }))
        .find((route) => route?.middle)
        ?.build(accounts, BETWEEN);
      const routes: SwapRoute[] = [...direct, ...(through ? [through] : [])];
      for (const route of routes)
        for (const { address } of swapAccounts(
          pool,
          NOBODY,
          { nullifiers: NULLIFIERS, mint: from.mint, feeFromAmount: 0n },
          { mintOut: to.mint, ...route },
          { in: from.tokenProgram, out: to.tokenProgram },
        ))
          named.add(address);
    }
  for (const other of [NOBODY, BETWEEN, pool.ref.program, ...NULLIFIERS.map((n) => pool.spent(n))])
    named.delete(other);
  const all = [...named];
  const held = await rpc.accounts(all);
  return all.filter(
    (_, i) => !(held[i]?.owner === clmm.program && held[i].data.length > TICK_ARRAY_BYTES),
  );
}

/** Writes a table down, paid for by `authority`, who can add to it later. Gives its address. */
export async function makeTable(params: {
  rpc: SolanaRpc;
  authority: SolanaAddress;
  addresses: readonly SolanaAddress[];
  /** Sends the instructions in one transaction that `authority` signs. */
  run: (...instructions: Instruction[]) => Promise<void>;
}): Promise<SolanaAddress> {
  const { rpc, authority, addresses, run } = params;
  if (addresses.length > MOST_ADDRESSES)
    throw new RangeError(`${addresses.length} addresses do not fit in one table`);
  const { address, instruction } = createTable(authority, (await rpc.slot()) - 1n);
  await run(instruction);
  for (let at = 0; at < addresses.length; at += ADDRESSES_AT_ONCE)
    await run(extendTable(address, authority, addresses.slice(at, at + ADDRESSES_AT_ONCE)));
  return address;
}
