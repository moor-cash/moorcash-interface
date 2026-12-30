import { bytesToHex, getAddress, hexToBytes, size } from 'viem';
import type { Address, Hex } from 'viem';

import { concatBytes } from './bytes';
import { CIPHERTEXT_BYTES } from './encryption';
import { FIELD_BYTES, fieldAt, fieldBytes, writeField } from './field-bytes';
import type { PoolEvent } from './scanner';

/** An output as the kernel takes it: its commitment, then its ciphertext. */
export const OUTPUT_BYTES = FIELD_BYTES + CIPHERTEXT_BYTES;

/** An output opens for its recipient, or for its sender. */
export const RECEIVED = 1;
export const SENT = 2;

type OutputEvent = Extract<PoolEvent, { type: 'commitment' | 'surplus' }>;
export const isOutput = (e: PoolEvent): e is OutputEvent =>
  e.type === 'commitment' || e.type === 'surplus';

const FORMAT = 1;
/** On Solana addresses and transaction hashes have other lengths, and each says its own. */
const SIZED_FORMAT = 2;
const ADDRESS_BYTES = 20;
const HASH_BYTES = 32;
const KINDS = ['nullifier', 'commitment', 'swap', 'surplus', 'settled', 'reserve'] as const;
const MOVES = ['deposited', 'paid', 'fee'] as const;
/** Set on a kind when the event is in another transaction, or block, than the one before it. */
const ELSEWHERE = 8;
const HEADER_BYTES = 9;

/** Numbers of any size, seven bits a byte, and plain bytes. */
class Writer {
  #bytes = new Uint8Array(1_024);
  #at = 0;

  bytes(bytes: Uint8Array): void {
    if (this.#at + bytes.length > this.#bytes.length) {
      const larger = new Uint8Array(2 * (this.#at + bytes.length));
      larger.set(this.#bytes);
      this.#bytes = larger;
    }
    this.#bytes.set(bytes, this.#at);
    this.#at += bytes.length;
  }

  number(value: bigint | number): void {
    let left = BigInt(value);
    if (left < 0n) throw new RangeError('a packed number cannot be negative');
    const digits: number[] = [];
    do {
      digits.push(Number(left & 127n) | (left > 127n ? 128 : 0));
      left >>= 7n;
    } while (left > 0n);
    this.bytes(Uint8Array.from(digits));
  }

  sized(hex: Hex): void {
    const bytes = hexToBytes(hex);
    this.number(bytes.length);
    this.bytes(bytes);
  }

  /** A number that may be negative. */
  step(value: bigint): void {
    this.number(value < 0n ? -2n * value - 1n : 2n * value);
  }

  done(): Uint8Array {
    return this.#bytes.slice(0, this.#at);
  }
}

class Reader {
  #at = 0;
  constructor(
    readonly source: Uint8Array,
    private readonly isSized: boolean,
  ) {}

  get ended(): boolean {
    return this.#at === this.source.length;
  }

  bytes(length: number): Uint8Array {
    const end = this.#at + length;
    if (end > this.source.length) throw new RangeError('a packed page ends too early');
    return this.source.subarray(this.#at, (this.#at = end));
  }

  number(): bigint {
    let value = 0n;
    for (let shift = 0n; ; shift += 7n) {
      const [digit] = this.bytes(1);
      value |= BigInt(digit! & 127) << shift;
      if (digit! < 128) return value;
    }
  }

  step(): bigint {
    const value = this.number();
    return value % 2n === 0n ? value / 2n : -(value + 1n) / 2n;
  }

  address(): Address {
    return this.isSized ? this.sized() : getAddress(bytesToHex(this.bytes(ADDRESS_BYTES)));
  }

  hash(): Hex {
    return this.isSized ? this.sized() : bytesToHex(this.bytes(HASH_BYTES));
  }

  private sized(): Hex {
    return bytesToHex(this.bytes(Number(this.number())));
  }
}

const addressesOf = (event: PoolEvent): Address[] => {
  switch (event.type) {
    case 'swap':
      return [event.tokenIn, event.tokenOut];
    case 'settled':
      return [event.account];
    case 'reserve':
      return event.move === 'fee' ? [event.token] : [event.token, event.account];
    default:
      return [];
  }
};

const needsSizes = (event: PoolEvent): boolean =>
  (event.transactionHash !== undefined && size(event.transactionHash) !== HASH_BYTES) ||
  addressesOf(event).some((address) => size(address) !== ADDRESS_BYTES);

/**
 * Events of a pool as bytes, in the order given. All of them are public and the same for every wallet. Nothing is lost but
 * a ciphertext of another length than the app makes: no key opens that, and it comes back as zeros.
 */
export function packEvents(events: readonly PoolEvent[]): Uint8Array {
  const log = new Writer();
  const isSized = events.some(needsSizes);
  const put = (hex: Hex) => (isSized ? log.sized(hex) : log.bytes(hexToBytes(hex)));
  const outputs: Uint8Array[] = [];
  const nullifiers: bigint[] = [];
  let [block, time] = [0n, 0n];
  let place: PoolEvent | undefined;
  let leaf = 0;

  for (const event of events) {
    const { blockNumber, blockTimestamp, transactionHash } = event;
    const elsewhere =
      place?.blockNumber !== blockNumber ||
      place.blockTimestamp !== blockTimestamp ||
      place.transactionHash !== transactionHash;
    log.number(KINDS.indexOf(event.type) | (elsewhere ? ELSEWHERE : 0));
    if (elsewhere) {
      log.number(blockNumber - block);
      log.number(blockTimestamp === undefined ? 0 : 1);
      if (blockTimestamp !== undefined) log.step(blockTimestamp - time);
      log.number(transactionHash === undefined ? 0 : 1);
      if (transactionHash !== undefined) put(transactionHash);
      block = blockNumber;
      time = blockTimestamp ?? time;
      place = event;
    }
    log.number(event.logIndex);

    switch (event.type) {
      case 'nullifier':
        nullifiers.push(event.nullifier);
        break;
      case 'commitment':
      case 'surplus': {
        // Leaves follow one another. One that does not is kept as it is, for the scan to refuse.
        const next = event.leafIndex === leaf;
        log.number(next ? 0 : event.leafIndex + 1);
        leaf = event.leafIndex + 1;
        const output = new Uint8Array(OUTPUT_BYTES);
        writeField(output, 0, event.commitment);
        if (event.ciphertext.length === CIPHERTEXT_BYTES) output.set(event.ciphertext, FIELD_BYTES);
        outputs.push(output);
        if (event.type === 'surplus') {
          log.number(event.value);
          log.number(event.assetId);
        }
        break;
      }
      case 'swap':
        put(event.tokenIn);
        put(event.tokenOut);
        for (const amount of [event.amountIn, event.amountOut, event.minOut, event.swapFee])
          log.number(amount);
        break;
      case 'settled':
        put(event.account);
        break;
      case 'reserve':
        log.number(MOVES.indexOf(event.move));
        put(event.token);
        log.number(event.amount);
        if (event.move !== 'fee') put(event.account);
    }
  }

  const header = new DataView(new ArrayBuffer(HEADER_BYTES));
  header.setUint8(0, isSized ? SIZED_FORMAT : FORMAT);
  header.setUint32(1, outputs.length, true);
  header.setUint32(5, nullifiers.length, true);
  return concatBytes(new Uint8Array(header.buffer), ...outputs, fieldBytes(nullifiers), log.done());
}

export interface UnpackedPage {
  /** Their ciphertexts are views of `outputs`. */
  events: PoolEvent[];
  /** Every output of the page, OUTPUT_BYTES each, in the order of the events. */
  outputs: Uint8Array;
}

export function unpackEvents(page: Uint8Array): UnpackedPage {
  const isSized = page[0] === SIZED_FORMAT;
  if (page.length < HEADER_BYTES || (page[0] !== FORMAT && !isSized)) {
    throw new Error('these bytes are not a page of a pool');
  }
  const header = new DataView(page.buffer, page.byteOffset, HEADER_BYTES);
  const [outputCount, nullifierCount] = [header.getUint32(1, true), header.getUint32(5, true)];
  const body = new Reader(page.subarray(HEADER_BYTES), isSized);
  const outputs = body.bytes(outputCount * OUTPUT_BYTES);
  const nullifiers = body.bytes(nullifierCount * FIELD_BYTES);

  const events: PoolEvent[] = [];
  let [block, time] = [0n, 0n];
  let place: { blockNumber: bigint; blockTimestamp?: bigint; transactionHash?: Hex } = {
    blockNumber: 0n,
  };
  let [output, nullifier, leaf] = [0, 0, 0];
  while (!body.ended) {
    const tag = Number(body.number());
    if (tag & ELSEWHERE) {
      block += body.number();
      const timed = body.number() === 1n;
      if (timed) time += body.step();
      const hashed = body.number() === 1n;
      place = {
        blockNumber: block,
        ...(timed && { blockTimestamp: time }),
        ...(hashed && { transactionHash: body.hash() }),
      };
    }
    const at = { ...place, logIndex: Number(body.number()) };
    const type = KINDS[tag & ~ELSEWHERE];
    switch (type) {
      case 'nullifier':
        events.push({ type, ...at, nullifier: fieldAt(nullifiers, nullifier++) });
        break;
      case 'commitment':
      case 'surplus': {
        const given = Number(body.number());
        const leafIndex = given === 0 ? leaf : given - 1;
        leaf = leafIndex + 1;
        const bytes = outputs.subarray(output * OUTPUT_BYTES, ++output * OUTPUT_BYTES);
        const note = {
          ...at,
          leafIndex,
          commitment: fieldAt(bytes, 0),
          ciphertext: bytes.subarray(FIELD_BYTES),
        };
        events.push(
          type === 'commitment'
            ? { type, ...note }
            : { type, ...note, value: body.number(), assetId: body.number() },
        );
        break;
      }
      case 'swap':
        events.push({
          type,
          ...at,
          tokenIn: body.address(),
          tokenOut: body.address(),
          amountIn: body.number(),
          amountOut: body.number(),
          minOut: body.number(),
          swapFee: body.number(),
        });
        break;
      case 'settled':
        events.push({ type, ...at, account: body.address() });
        break;
      case 'reserve': {
        const move = MOVES[Number(body.number())];
        const [token, amount] = [body.address(), body.number()];
        if (move === undefined) throw new Error('a packed page names an unknown move');
        events.push(
          move === 'fee'
            ? { type, ...at, move, token, amount }
            : { type, ...at, move, token, amount, account: body.address() },
        );
        break;
      }
      default:
        throw new Error('a packed page names an unknown event');
    }
  }
  if (output !== outputCount || nullifier !== nullifierCount) {
    throw new Error('a packed page holds more than its events');
  }
  return { events, outputs };
}
