import type { Address, Hex } from 'viem';

import { bytesEqual, concatBytes, fromHex } from './bytes';
import { FIELD_BYTES } from './field-bytes';
import { ListError } from './list-reader';
import type { ListHead, ListSource } from './list-reader';
import { isStatedBy } from './list-statement';
import { listDigest } from './pool-list';
import { decodePoolList, decodeTransactions } from './transaction-list';
import type { ListedTransaction } from './transaction-list';

export interface ListServer {
  chain: number;
  pool: Address;
  /** The wallets of builders other than the server; one of them has to have made the same list. */
  signers: readonly Address[];
  fetch?: typeof fetch;
  /** Before a part that did not come is asked for again; twice as long the second time. */
  pauseMs?: number;
  /** How long the server gets for a file. */
  patienceMs?: number;
  /** The same for what comes first. Without it the chain is read, which can start at once. */
  headPatienceMs?: number;
}

/** Roots come in files of so many, from a multiple of it on. */
const FILE_ROOTS = 4_096;
const DIGEST_BYTES = 32;
/** Without one of its files the list is of no use, and in a large pool the chain takes far longer. */
const TRIES = 5;
const HEAD_TRIES = 2;
/** Pauses for a server that has too many to serve: it counts by the minute. */
const BUSY_PAUSES = 15;
/** Some five megabytes come at once, on a slow line too. */
const PATIENCE_MS = 60_000;
const HEAD_PATIENCE_MS = 4_000;

const wrong = (message: string) => new ListError(message, true);

/** The short list a server keeps (ADR-0071), which counts only as far as another builder has signed for it. */
export function listServer(url: string, options: ListServer): ListSource {
  const { chain, pool, signers, fetch: send = fetch, pauseMs = 1_000 } = options;
  const { patienceMs = PATIENCE_MS, headPatienceMs = HEAD_PATIENCE_MS } = options;
  let edition = 0;

  /** The whole answer, as a line can break in the middle of one; undefined for what is not there. */
  const ask = async (
    path: string,
    patience: number,
    tries: number,
    pause: number,
    busyPause = pause,
  ): Promise<Uint8Array | undefined> => {
    let isBusy = false;
    try {
      const response = await send(`${url}/v1/${chain}/${path}`, {
        credentials: 'omit',
        signal: AbortSignal.timeout(patience),
      });
      if (response.status === 404) return undefined;
      isBusy = response.status === 429;
      if (!response.ok) throw new Error(`the list's server answered ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (tries <= 1) throw error;
      const wait = isBusy ? busyPause : pause;
      await new Promise((resolve) => setTimeout(resolve, wait));
      return ask(path, patience, tries - 1, pause * 2, busyPause);
    }
  };
  const file = async (path: string): Promise<Uint8Array> => {
    const bytes = await ask(
      `${edition}/${path}`,
      patienceMs,
      TRIES,
      pauseMs,
      BUSY_PAUSES * pauseMs,
    );
    if (bytes === undefined) throw new Error('a part of the list is not there');
    return bytes;
  };

  return {
    async head(): Promise<ListHead | undefined> {
      const answer = await ask('head', headPatienceMs, HEAD_TRIES, pauseMs / 4);
      if (answer === undefined) return undefined;
      const said = headOf(JSON.parse(new TextDecoder().decode(answer)));
      if (said === undefined) throw wrong('its head cannot be read');
      const { groups, digest, signature } = said;
      edition = said.edition;
      const signed = await Promise.all(
        signers.map((signer) => isStatedBy({ chain, pool, groups, digest }, signature, signer)),
      );
      if (!signed.includes(true)) throw wrong('no other builder has signed for it');
      const bytes = await file(`pieces/${groups}`);
      const pieces = Array.from({ length: Math.ceil(bytes.length / DIGEST_BYTES) }, (_, i) =>
        bytes.slice(i * DIGEST_BYTES, (i + 1) * DIGEST_BYTES),
      );
      if (!bytesEqual(await listDigest(pieces), digest))
        throw wrong('its pieces are not the ones that were signed for');
      return { groups, pieces, digest };
    },

    async groups(first, count) {
      const bytes = await file(`groups/${first}/${count}`);
      const groups = splitGroups(bytes, count);
      if (groups === undefined) throw wrong('a file of it cannot be read');
      return groups;
    },

    async names(first, count) {
      const bytes = await file(`names/${first}/${count}`);
      try {
        return withoutRepeats(decodeTransactions(bytes));
      } catch (cause) {
        throw new ListError('a file of it cannot be read', true, { cause });
      }
    },

    async newest() {
      const answer = await ask('newest', headPatienceMs, HEAD_TRIES, pauseMs / 4);
      if (answer === undefined) return undefined;
      const { to, transactions } = decodePoolList(answer);
      return { to, transactions: withoutRepeats(transactions) };
    },

    async roots(first, count) {
      if (count === 0) return new Uint8Array();
      const end = first + count;
      const from = Math.floor(first / FILE_ROOTS);
      const files = await Promise.all(
        Array.from({ length: Math.ceil(end / FILE_ROOTS) - from }, async (_, i) => {
          const start = (from + i) * FILE_ROOTS;
          const size = Math.min(FILE_ROOTS, end - start);
          const roots = await file(`roots/${start}/${size}`);
          if (roots.length !== size * FIELD_BYTES) throw wrong('a file of it cannot be read');
          return roots;
        }),
      );
      return concatBytes(...files).subarray((first - from * FILE_ROOTS) * FIELD_BYTES);
    },
  };
}

/** Two groups that share a transaction both name it. */
const withoutRepeats = (transactions: readonly ListedTransaction[]) =>
  transactions.filter(({ hash }, i) => hash !== transactions[i - 1]?.hash);

/** The length of each group, 4 bytes little-endian, and then the groups. */
function splitGroups(bytes: Uint8Array, count: number): Uint8Array[] | undefined {
  if (bytes.length < 4 * count) return undefined;
  const lengths = new DataView(bytes.buffer, bytes.byteOffset);
  let at = 4 * count;
  const groups = Array.from({ length: count }, (_, i) => {
    const start = at;
    at += lengths.getUint32(4 * i, true);
    return bytes.slice(start, at);
  });
  return at === bytes.length ? groups : undefined;
}

function headOf(said: unknown) {
  if (typeof said !== 'object' || said === null) return undefined;
  const { edition, groups, digest, signature } = said as Record<string, unknown>;
  const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
  const isHex = (v: unknown): v is Hex => typeof v === 'string' && /^0x([0-9a-f]{2})+$/.test(v);
  if (!isCount(edition) || !isCount(groups) || !isHex(digest) || !isHex(signature))
    return undefined;
  return { edition, groups, digest: fromHex(digest), signature };
}
