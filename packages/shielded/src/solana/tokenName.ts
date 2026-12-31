import { fromBase58, keyBytes, programAddress } from './address';
import type { SolanaAddress } from './address';
import { Reader } from './layout';
import type { HeldAccount } from './venues/venue';

/** What a coin calls itself. Whoever made it wrote that, so it proves nothing about which coin it is. */
export interface TokenName {
  symbol: string;
  name: string;
}

/** The program that keeps names beside the mints of the older token program. */
const METADATA_PROGRAM = fromBase58('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const METADATA = 4;
/** Token-2022's extensions follow the bytes of a token account and one more; this one holds the name. */
const EXTENSIONS_AT = 166;
const NAME_EXTENSION = 19;

/** Where the name of a mint is kept that does not carry its own. */
export const nameAddress = (mint: SolanaAddress): SolanaAddress =>
  programAddress(METADATA_PROGRAM, ['metadata', keyBytes(METADATA_PROGRAM), keyBytes(mint)])
    .address;

/** A coin's name from its mint or, failing that, from the account at `nameAddress`; null when neither has one. */
export function readTokenName(
  mint: SolanaAddress,
  mintAccount: HeldAccount,
  beside: HeldAccount | null,
): TokenName | null {
  try {
    const own = extension(mintAccount.data);
    if (own) return nameIn(new Reader(own).skip(32), mint);
    if (beside?.owner !== METADATA_PROGRAM) return null;
    const from = new Reader(beside.data);
    return from.u8() === METADATA ? nameIn(from.skip(32), mint) : null;
  } catch {
    // Cut short, or no name at all.
    return null;
  }
}

function extension(data: Uint8Array): Uint8Array | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let at = EXTENSIONS_AT; at + 4 <= data.length;) {
    const [type, length] = [view.getUint16(at, true), view.getUint16(at + 2, true)];
    if (type === NAME_EXTENSION) return data.subarray(at + 4, at + 4 + length);
    if (type === 0) return null;
    at += 4 + length;
  }
  return null;
}

/** Both programs write the mint, the name and then the symbol, padded with zeros by the older one. */
function nameIn(from: Reader, mint: SolanaAddress): TokenName | null {
  if (from.address() !== mint) return null;
  const text = () => new TextDecoder().decode(from.take(from.u32())).replace(/\0+$/, '').trim();
  const name = text();
  return { name, symbol: text() };
}
