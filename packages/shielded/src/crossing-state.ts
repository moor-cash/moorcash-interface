import { erc20Abi, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';

import { evmAddress } from './bridges/ask';
import { tokenAccountOf } from './solana/address';
import type { SolanaAddress } from './solana/address';
import type { SolanaRpc } from './solana/rpc';
import { readTokenAmount } from './solana/tokens';

/**
 * Where the money of a crossing is (ADR-0072), by what the two chains show at its two accounts. Nothing is kept about a
 * crossing and no bridge is asked: whoever has the spending key finds both accounts again from the withdrawal's memos.
 */
export type CrossingStage =
  /** It left the private balance and waits at the first account, which has not done anything yet. */
  | 'waiting'
  | 'crossing'
  /** It waits at the account on the other chain. */
  | 'arrived'
  /** It waits at the first account again: the bridge gave it back. */
  | 'returned'
  | 'done'
  /** It went to somebody's address. No account of this wallet sees it again unless it comes back. */
  | 'sent'
  /** The chain that was asked has not seen it leave yet. */
  | 'unknown';

/** So much of a token; 32 zero bytes are the native coin. */
export interface Held {
  token: Hex;
  amount: bigint;
}

/** What one chain says about an account of a crossing. Tokens and accounts are 32 bytes, as a bridge is asked. */
export interface Door {
  held(account: Hex, tokens: readonly Hex[]): Promise<Held[]>;
  /** Whether the account's own key has moved something out of it. */
  used(account: Hex): Promise<boolean>;
}

export interface CrossingEnd {
  door: Door;
  account: Hex;
  /** Every token the crossing can leave there. */
  tokens: readonly Hex[];
}

type Side = 'departure' | 'arrival';

export async function crossingStage({
  departure,
  arrival,
  toOneself,
  worth = (_, { amount }) => amount > 0n,
  isBack = () => true,
}: {
  departure: CrossingEnd;
  arrival: CrossingEnd;
  /** Whether it goes into the private balance on the other chain, and not to an address. */
  toOneself: boolean;
  /** Whether that is the crossing's own money. Anybody can send a little to an account they see on chain. */
  worth?: (side: Side, held: Held) => boolean;
  /** Whether what an account that has passed its money on holds is that money again, and not a little somebody sent. */
  isBack?: (held: readonly Held[]) => boolean;
}): Promise<{ stage: CrossingStage; held: Held[] }> {
  const look = async (side: Side, { door, account, tokens }: CrossingEnd) => {
    // In this order: an account that has been used and is empty afterwards has really passed the money on.
    const used = await door.used(account);
    const held = (await door.held(account, tokens)).filter((h) => h.amount > 0n && worth(side, h));
    return { used, held };
  };
  const [from, to] = await Promise.all([look('departure', departure), look('arrival', arrival)]);
  if (to.held.length > 0) return { stage: 'arrived', held: to.held };
  const isThere = from.held.length > 0 && (!from.used || isBack(from.held));
  if (isThere) return { stage: from.used ? 'returned' : 'waiting', held: from.held };
  if (toOneself && to.used) return { stage: 'done', held: [] };
  if (!from.used) return { stage: 'unknown', held: [] };
  return { stage: toOneself ? 'crossing' : 'sent', held: [] };
}

/** The part of viem's PublicClient that is needed. */
export interface EvmReads {
  getBalance(at: { address: Address }): Promise<bigint>;
  getCode(at: { address: Address }): Promise<Hex | undefined>;
  readContract(call: {
    address: Address;
    abi: typeof erc20Abi;
    functionName: 'balanceOf';
    args: [Address];
  }): Promise<bigint>;
}

export const evmDoor = (client: EvmReads): Door => ({
  held: (account, tokens) =>
    Promise.all(
      tokens.map(async (token) => {
        const address = evmAddress(account);
        const amount =
          token === zeroHash
            ? await client.getBalance({ address })
            : await client.readContract({
                ...{ address: evmAddress(token), abi: erc20Abi },
                ...{ functionName: 'balanceOf', args: [address] },
              });
        return { token, amount };
      }),
    ),
  // MoorAccounts puts an account there with the first order it runs, and nobody else can.
  used: async (account) =>
    ((await client.getCode({ address: evmAddress(account) })) ?? '0x') !== '0x',
});

/** More than a key of a crossing ever has, unless somebody sends it dust to hide them. */
const LOOKED_AT = 25;

export const solanaDoor = (
  rpc: Pick<SolanaRpc, 'accounts'> & {
    signatures: (
      key: SolanaAddress,
      options: { limit: number },
    ) => Promise<{ signature: string; err: unknown }[]>;
    transaction: (signature: string) => Promise<{ signers: SolanaAddress[] } | null>;
  },
  programOf: (mint: SolanaAddress) => SolanaAddress | undefined = () => undefined,
): Door => ({
  async held(key, tokens) {
    const found = await rpc.accounts(
      tokens.map((mint) => (mint === zeroHash ? key : tokenAccountOf(key, mint, programOf(mint)))),
    );
    return tokens.map((token, i) => {
      const account = found[i];
      if (!account) return { token, amount: 0n };
      const amount = token === zeroHash ? account.lamports : readTokenAmount(account.data);
      return { token, amount };
    });
  },
  async used(key) {
    const sent = (await rpc.signatures(key, { limit: LOOKED_AT })).filter(({ err }) => !err);
    for (const { signature } of sent) {
      if ((await rpc.transaction(signature))?.signers.includes(key)) return true;
    }
    return false;
  },
});
