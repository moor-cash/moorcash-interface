import { CIPHERTEXT_BYTES } from '../encryption';
import type { Groth16Proof } from '../proof';
import { SYSTEM_PROGRAM, WRAPPED_SOL, solanaAddress } from './address';
import type { SolanaAddress } from './address';
import { Reader, address, concatBytes, u64, u8, word } from './layout';

/** What a transaction does, as its payload says it. */
export const KIND = { send: 0, deposit: 1, withdraw: 2, swap: 3 } as const;
export type Kind = (typeof KIND)[keyof typeof KIND];

/** One account of a swap's route. Only the pool's scratch authority may be asked to sign. */
export interface RouteAccount {
  address: SolanaAddress;
  writable: boolean;
  signer: boolean;
}

/** The call a swap makes: which program, with which accounts and data. The proof binds all of it. */
export interface SwapRoute {
  program: SolanaAddress;
  accounts: readonly RouteAccount[];
  data: Uint8Array;
}

export interface SwapPayload {
  mintOut: SolanaAddress;
  minOut: bigint;
  surplusP: bigint;
  surplusCiphertext: Uint8Array;
  route: SwapRoute;
}

/** `Payload` of the program (`solana/SPEC.md` in the contracts repository). */
export interface Payload {
  /** A, B and C, compressed. */
  proof: Uint8Array;
  root: bigint;
  nullifiers: readonly bigint[];
  commitments: readonly bigint[];
  assocRoot: bigint;
  recipient: SolanaAddress;
  mint: SolanaAddress;
  kind: Kind;
  /** The proof names who submits, and nobody else can: a relayer's fee goes to whoever submits. */
  bound?: boolean;
  amount: bigint;
  relayerFee: bigint;
  refund: bigint;
  moorFee: bigint;
  deadline: bigint;
  feeFromAmount: bigint;
  ciphertexts: readonly Uint8Array[];
  swap?: SwapPayload;
}

const PROOF_BYTES = 192;
/** Set in the byte of the kind when the payload is bound. */
const BOUND = 0x80;
export const PAYLOAD_BYTES = 2_365;

const BASE_FIELD =
  0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaabn;
const COMPRESSED = 0x80;
const LARGER_Y = 0x20;

const isLarger = (y: bigint) => y > (BASE_FIELD - 1n) / 2n;
const base = (value: bigint) => {
  const out = new Uint8Array(48);
  for (let i = 47, v = value; i >= 0; i--, v >>= 8n) out[i] = Number(v & 0xffn);
  return out;
};

/** The proof in 192 bytes: each point as its x and which of the two y it is. */
export function compressProof(proof: Groth16Proof): Uint8Array {
  const g1 = ([x, y]: readonly string[]) => {
    const out = base(BigInt(x!));
    out[0]! |= COMPRESSED | (isLarger(BigInt(y!)) ? LARGER_Y : 0);
    return out;
  };
  const [[x0, x1], [y0, y1]] = [proof.pi_b[0]!, proof.pi_b[1]!].map((p) => p.map(BigInt)) as [
    [bigint, bigint],
    [bigint, bigint],
  ];
  const b = concatBytes(base(x1), base(x0));
  b[0]! |= COMPRESSED | (isLarger(y1 === 0n ? y0 : y1) ? LARGER_Y : 0);
  return concatBytes(g1(proof.pi_a), b, g1(proof.pi_c));
}

/** The route as the program hashes it, and as a payload carries it but for the order of its accounts. */
export function encodeRoute({ program, accounts, data }: SwapRoute): Uint8Array {
  if (accounts.length > 255) throw new RangeError('a route names 255 accounts at most');
  return concatBytes(
    address(program),
    u8(accounts.length),
    ...accounts.map((a) => concatBytes(address(a.address), u8(flagOf(a)))),
    data,
  );
}

export function decodeRoute(bytes: Uint8Array): SwapRoute {
  const from = new Reader(bytes);
  const program = from.address();
  const accounts = Array.from({ length: from.u8() }, () => {
    const at = from.address();
    return { address: at, ...flagsOf(from.u8()) };
  });
  return { program, accounts, data: from.rest() };
}

const flagOf = (a: Omit<RouteAccount, 'address'>) => (a.writable ? 1 : 0) | (a.signer ? 2 : 0);
const flagsOf = (flag: number) => ({ writable: (flag & 1) !== 0, signer: (flag & 2) !== 0 });

export function encodePayload(p: Payload): Uint8Array {
  if (p.proof.length !== PROOF_BYTES) throw new RangeError('a compressed proof has 192 bytes');
  if (p.ciphertexts.some((c) => c.length !== CIPHERTEXT_BYTES)) {
    throw new RangeError('a ciphertext has another length');
  }
  const body = concatBytes(
    p.proof,
    word(p.root),
    ...p.nullifiers.map(word),
    ...p.commitments.map(word),
    word(p.assocRoot),
    address(p.recipient),
    address(p.mint),
    u8(p.kind | (p.bound ? BOUND : 0)),
    u64(p.amount),
    u64(p.relayerFee),
    u64(p.refund),
    u64(p.moorFee),
    u64(p.deadline),
    u64(p.feeFromAmount),
    ...p.ciphertexts,
  );
  if (body.length !== PAYLOAD_BYTES) throw new RangeError('the payload has another length');
  if ((p.kind === KIND.swap) !== (p.swap !== undefined)) {
    throw new Error('only a swap carries a route');
  }
  if (!p.swap) return body;
  const { mintOut, minOut, surplusP, surplusCiphertext, route } = p.swap;
  return concatBytes(
    body,
    address(mintOut),
    u64(minOut),
    word(surplusP),
    surplusCiphertext,
    address(route.program),
    u8(route.accounts.length),
    Uint8Array.from(route.accounts, flagOf),
    route.data,
  );
}

/** A payload read back. A swap's route accounts are not in it: they travel as accounts of the transaction. */
export type DecodedPayload = Omit<Payload, 'swap' | 'bound'> & {
  bound: boolean;
  swap?: Omit<SwapPayload, 'route'> & {
    route: {
      program: SolanaAddress;
      flags: { writable: boolean; signer: boolean }[];
      data: Uint8Array;
    };
  };
};

export function decodePayload(bytes: Uint8Array): DecodedPayload {
  const from = new Reader(bytes);
  const words = (n: number) => Array.from({ length: n }, () => from.word());
  const payload = {
    proof: from.take(PROOF_BYTES),
    root: from.word(),
    nullifiers: words(3),
    commitments: words(5),
    assocRoot: from.word(),
    recipient: from.address(),
    mint: from.address(),
    ...kindOf(from.u8()),
    amount: from.u64(),
    relayerFee: from.u64(),
    refund: from.u64(),
    moorFee: from.u64(),
    deadline: from.u64(),
    feeFromAmount: from.u64(),
    ciphertexts: Array.from({ length: 5 }, () => from.take(CIPHERTEXT_BYTES)),
  };
  if (payload.kind !== KIND.swap) {
    if (from.rest().length > 0) throw new RangeError('the payload is longer than its layout');
    return payload;
  }
  const mintOut = from.address();
  const minOut = from.u64();
  const surplusP = from.word();
  const surplusCiphertext = from.take(CIPHERTEXT_BYTES);
  const program = from.address();
  const flags = Array.from(from.take(from.u8()), flagsOf);
  return {
    ...payload,
    swap: {
      mintOut,
      minOut,
      surplusP,
      surplusCiphertext,
      route: { program, flags, data: from.rest() },
    },
  };
}

function kindOf(value: number): { kind: Kind; bound: boolean } {
  const kind = value & ~BOUND;
  if (kind > KIND.swap) throw new RangeError(`no transaction is of kind ${kind}`);
  return { kind: kind as Kind, bound: kind !== value };
}

/** The mint that stands for an asset where only tokens go, as in a route: wrapped SOL for the coin itself. */
export const tradedMint = (mint: SolanaAddress) =>
  solanaAddress(mint) === solanaAddress(SYSTEM_PROGRAM) ? WRAPPED_SOL : mint;
