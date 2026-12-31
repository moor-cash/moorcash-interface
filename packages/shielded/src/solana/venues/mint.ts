import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../address';
import type { SolanaAddress } from '../address';
import { Reader } from '../layout';
import { MINT_BYTES, TOKEN_ACCOUNT_BYTES, readMint, readTokenAmount } from '../tokens';
import { CLOCK } from './venue';
import type { HeldAccount, Snapshot } from './venue';

/** What a swap has to know about a token. */
export interface SwapMint {
  address: SolanaAddress;
  /** The token program it belongs to. */
  program: SolanaAddress;
  decimals: number;
  /** False when a transfer of it fails or needs more than a pool passes on, so no swap can sell or buy it now. */
  usable: boolean;
  /** What the token itself keeps of a transfer of `amount` in `epoch`; the receiver gets the rest. */
  transferFee(amount: bigint, epoch: bigint): bigint;
  /** True when it keeps some of a transfer now, or will from an epoch that is set already. */
  keepsPart: boolean;
  /** True when wallets show another amount than the one that moves: with interest on it, or times a changing number. */
  isScaled: boolean;
  /** What its issuer can do to every holder, a pool that keeps it for others included. */
  canFreeze: boolean;
  canTakeBack: boolean;
}

/** Numbers of Token-2022's extensions of a mint. */
const EXTENSION = {
  transferFee: 1,
  startState: 6,
  interest: 10,
  permanentDelegate: 12,
  hook: 14,
  multiplier: 25,
  pausable: 26,
} as const;
/** Bytes of the extensions that are read here. */
const EXTENSION_BYTES = new Map<number, number>([
  [EXTENSION.transferFee, 108],
  [EXTENSION.startState, 1],
  [EXTENSION.permanentDelegate, 32],
  [EXTENSION.hook, 64],
  [EXTENSION.pausable, 33],
]);
/**
 * The others that leave a plain transfer alone: who may close or seize, confidential settings, interest and scaled amounts for
 * display, metadata, groups. One that is not listed here may change what a transfer does, so its token is not swapped.
 */
const HARMLESS = new Set([3, 4, 10, 12, 16, 18, 19, 20, 21, 22, 23, 25]);

/** Extensions follow the bytes of a token account and one byte that says which kind of account it is. */
const KIND_AT = TOKEN_ACCOUNT_BYTES;
const KIND_MINT = 1;
const MINT_READY_AT = 45;
/** Set when the mint names somebody who may freeze its accounts. */
const MINT_FREEZER_AT = 46;
const FROZEN = 2;

type Extensions = ReadonlyMap<number, Uint8Array>;

/** The token at `address`, or null when no token program has a mint there. */
export function readSwapMint(address: SolanaAddress, account: HeldAccount | null): SwapMint | null {
  if (!account || (account.owner !== TOKEN_PROGRAM && account.owner !== TOKEN_2022_PROGRAM)) {
    return null;
  }
  const { owner: program, data } = account;
  const extensions = extensionsOf(program, data);
  if (!extensions || data[MINT_READY_AT] !== 1) return null;
  return {
    address,
    program,
    decimals: readMint(data).decimals,
    usable: movesFreely(extensions),
    transferFee: transferFeeOf(extensions.get(EXTENSION.transferFee)),
    keepsPart: schedulesIn(extensions.get(EXTENSION.transferFee)).some((s) => s.basisPoints > 0n),
    isScaled: extensions.has(EXTENSION.interest) || extensions.has(EXTENSION.multiplier),
    canFreeze: data[MINT_FREEZER_AT] === 1 || names(extensions.get(EXTENSION.pausable)),
    canTakeBack: names(extensions.get(EXTENSION.permanentDelegate)),
  };
}

/** Whether an extension that begins with an address names anybody. */
const names = (value: Uint8Array | undefined) =>
  value !== undefined && value.subarray(0, 32).some((b) => b !== 0);

function extensionsOf(program: SolanaAddress, data: Uint8Array): Extensions | null {
  if (data.length === MINT_BYTES) return new Map();
  if (program === TOKEN_PROGRAM || data[KIND_AT] !== KIND_MINT) return null;
  const found = new Map<number, Uint8Array>();
  for (let at = KIND_AT + 1; at + 4 <= data.length;) {
    const [type, length] = [u16At(data, at), u16At(data, at + 2)];
    if (type === 0) break;
    const value = data.slice(at + 4, at + 4 + length);
    if (value.length !== length || (EXTENSION_BYTES.get(type) ?? length) !== length) return null;
    found.set(type, value);
    at += 4 + length;
  }
  return found;
}

const u16At = (data: Uint8Array, at: number) => data[at]! | (data[at + 1]! << 8);

const movesFreely = (extensions: Extensions) =>
  [...extensions].every(([type, value]) => {
    switch (type) {
      case EXTENSION.transferFee:
        return true;
      case EXTENSION.startState:
        return value[0] !== FROZEN;
      case EXTENSION.hook:
        return value.subarray(32).every((b) => b === 0);
      case EXTENSION.pausable:
        return value[32] === 0;
      default:
        return HARMLESS.has(type);
    }
  });

/** The fee has two schedules, so that a change is known two epochs before it counts. */
function transferFeeOf(config: Uint8Array | undefined): SwapMint['transferFee'] {
  const [older, newer] = schedulesIn(config);
  if (!older || !newer) return () => 0n;
  return (amount, epoch) => {
    const { basisPoints, maximum } = epoch >= newer.since ? newer : older;
    const fee = (amount * basisPoints + 9_999n) / 10_000n;
    return fee < maximum ? fee : maximum;
  };
}

const schedulesIn = (config: Uint8Array | undefined) =>
  config ? [feeSchedule(config.subarray(72)), feeSchedule(config.subarray(90))] : [];

function feeSchedule(bytes: Uint8Array) {
  const from = new Reader(bytes);
  return { since: from.u64(), maximum: from.u64(), basisPoints: BigInt(u16At(bytes, 16)) };
}

/** Whether nothing can enter or leave a token account, by the word of whoever issues its token. */
export const isFrozen = (tokenAccountData: Uint8Array): boolean => tokenAccountData[108] === FROZEN;

/** What a pool's own token account holds of `mint`, or null when it is none of that token or is frozen. */
export function vaultBalance(
  account: HeldAccount | null,
  mint: Pick<SwapMint, 'address' | 'program'>,
): bigint | null {
  if (account?.owner !== mint.program || account.data.length < TOKEN_ACCOUNT_BYTES) return null;
  if (new Reader(account.data).address() !== mint.address || isFrozen(account.data)) return null;
  return readTokenAmount(account.data);
}

/** The network's epoch and its time in seconds, or null when the snapshot has no clock. */
export function readClock(snapshot: Snapshot): { epoch: bigint; time: bigint } | null {
  const clock = snapshot.get(CLOCK);
  if (clock?.data.length !== 40) return null;
  const from = new Reader(clock.data).skip(16);
  return { epoch: from.u64(), time: from.skip(8).u64() };
}
