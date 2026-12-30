import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

import { base64 } from '@scure/base';

import { fromBase58 } from '../../../src/solana/address';
import type { SolanaAddress } from '../../../src/solana/address';
import { amm4 } from '../../../src/solana/venues/amm4';
import { clmm } from '../../../src/solana/venues/clmm';
import { cpmm } from '../../../src/solana/venues/cpmm';
import type { HeldAccount, Snapshot, VenueName, VenuePool } from '../../../src/solana/venues/venue';

interface Packed {
  owner: string;
  data: string;
}

interface Trade {
  moment: number;
  sell: string;
  /** One pool, or two in one call of the routing program. */
  pools: string[];
  in: string;
  /** What mainnet's own simulation paid and the units the call took, or how it failed. */
  out?: string;
  units?: number;
  refused?: string;
  /** The call that was simulated: accounts as `w` (writable), `s` (signer) or `r` before the address. */
  route?: { accounts: string[]; data: string };
}

interface Recording {
  authority: string;
  pools: Record<string, { venue: VenueName; address: string }>;
  /** Everything about the pools, each time read in one call: a later moment has only what had changed. */
  moments: { slot: number; accounts: Record<string, Packed | null> }[];
  trades: Trade[];
  /** Accounts of the authority as the token programs made them in the simulations, by mint. */
  tokenAccounts: Record<string, { address: string; owner: string; data: string }>;
}

const recording = JSON.parse(
  readFileSync(new URL('./router.json', import.meta.url), 'utf8'),
) as Recording;

type Held = ReadonlyMap<SolanaAddress, HeldAccount | null>;

const venues = { amm4, clmm, cpmm };

export const AUTHORITY = fromBase58(recording.authority);

/** The recorded pools by a name that says their tokens and their program. */
export const listed = new Map(
  Object.entries(recording.pools).map(([name, { venue, address }]) => [
    name,
    { venue, address: fromBase58(address) },
  ]),
);

export class Moment implements Snapshot {
  constructor(readonly held: Held) {}

  get(address: SolanaAddress): HeldAccount | null {
    return this.held.get(address) ?? null;
  }

  pool(name: string): VenuePool {
    const { venue, address } = listed.get(name)!;
    return venues[venue].open(address, this)!;
  }

  /** The same moment with `bytes` in an account from `at` on. */
  with(address: SolanaAddress, at: number, bytes: Uint8Array | readonly number[]): Moment {
    const account = this.get(address)!;
    const data = account.data.slice();
    data.set(bytes, at);
    return new Moment(new Map(this.held).set(address, { ...account, data }));
  }
}

const unpacked = (account: Packed | null): HeldAccount | null =>
  account && {
    owner: fromBase58(account.owner),
    data: new Uint8Array(inflateRawSync(base64.decode(account.data))),
  };

export const moments: readonly Moment[] = recording.moments.reduce<Moment[]>(
  (before, { accounts }) => {
    const changed = Object.entries(accounts).map(
      ([address, account]) => [fromBase58(address), unpacked(account)] as const,
    );
    return [...before, new Moment(new Map([...(before.at(-1)?.held ?? []), ...changed]))];
  },
  [],
);

const nameOf = new Map(
  Object.entries(recording.pools).map(([name, { address }]) => [address, name]),
);

export const trades = recording.trades.map((trade) => ({
  moment: moments[trade.moment]!,
  pools: trade.pools.map((address) => nameOf.get(address)!),
  mintIn: fromBase58(trade.sell),
  amountIn: BigInt(trade.in),
  out: trade.out === undefined ? null : BigInt(trade.out),
  units: trade.units ?? 0,
  route: trade.route,
}));

/** The authority's own account of a token, which is where the simulations kept what passed through. */
export function tokenAccount(mint: string): { address: SolanaAddress; account: HeldAccount } {
  const { address, owner, data } = recording.tokenAccounts[mint]!;
  return {
    address: fromBase58(address),
    account: { owner: fromBase58(owner), data: base64.decode(data) },
  };
}
