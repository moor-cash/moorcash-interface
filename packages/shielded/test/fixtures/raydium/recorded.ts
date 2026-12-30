import { base64 } from '@scure/base';

import { fromBase58 } from '../../../src/solana/address';
import type { SolanaAddress } from '../../../src/solana/address';
import type { HeldAccount, Snapshot } from '../../../src/solana/venues/venue';

/** One trade mainnet simulated: what it paid and the units it took, or the error the pool's program gave instead. */
interface Trade {
  sell: string;
  in: string;
  out?: string | undefined;
  units?: number | undefined;
  error?: number | undefined;
}

/** A real pool with the accounts a price takes, all of one slot, and trades simulated while none of them changed. */
export interface Recording {
  pool: string;
  slot: number;
  accounts: Record<string, string[] | undefined>;
  trades: Trade[];
}

export type Change = (account: HeldAccount) => HeldAccount | null;

export interface RecordedPool extends Snapshot {
  address: SolanaAddress;
  account: HeldAccount;
  addresses: readonly SolanaAddress[];
  trades: readonly { mintIn: SolanaAddress; amountIn: bigint; out: bigint | null; units: number }[];
  /** The same moment with one account changed, or gone. */
  with: (address: SolanaAddress, change: Change) => RecordedPool;
}

export function recordedPool({ pool, accounts, trades }: Recording): RecordedPool {
  const held = Object.entries(accounts).map(([address, account]) => {
    const [owner, data] = account as [string, string];
    return [
      fromBase58(address),
      { owner: fromBase58(owner), data: base64.decode(data) },
    ] satisfies Held;
  });
  return moment(
    fromBase58(pool),
    held,
    trades.map((t) => ({
      mintIn: fromBase58(t.sell),
      amountIn: BigInt(t.in),
      out: t.out === undefined ? null : BigInt(t.out),
      units: t.units ?? 0,
    })),
  );
}

type Held = [SolanaAddress, HeldAccount | null];

function moment(
  address: SolanaAddress,
  accounts: readonly Held[],
  trades: RecordedPool['trades'],
): RecordedPool {
  const held = new Map(accounts);
  const get = (at: SolanaAddress) => held.get(at) ?? null;
  return {
    address,
    account: get(address)!,
    addresses: [...held.keys()],
    trades,
    get,
    with: (changed, change) => moment(address, [...held, [changed, change(get(changed)!)]], trades),
  };
}

/** Writes `bytes` over an account's data from `at` on. */
export const written =
  (at: number, bytes: Uint8Array | readonly number[]) =>
  (account: HeldAccount): HeldAccount => {
    const data = account.data.slice();
    data.set(bytes, at);
    return { ...account, data };
  };

export const gone: Change = () => null;
