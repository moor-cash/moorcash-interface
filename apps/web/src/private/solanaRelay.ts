import {
  fromBase58,
  isSignature,
  solanaAddress,
  toBase58,
  type KeptRecord,
  type ListedPool,
  type Nonce,
  type RouteAccount,
  type SolanaAddress,
  type TokenPrograms,
} from '@moor/shielded/solana';
import { hexToBytes, type Hex } from 'viem';

/** What a relayer asks, in the units of the token it is paid in. */
export type SolanaFee = {
  transaction: bigint;
  /** On top, when the recipient's account for the token has to be made first. */
  tokenAccount: bigint;
  /** On top, for the first swap that buys a token the pool has never had. */
  vault: bigint;
};

/** What it knows of a coin Moor does not list. */
export type SolanaCoin = {
  /** Where it trades. Only the addresses are the relayer's word: what is in them is read from the chain. */
  pools: readonly ListedPool[];
  /** Null when it takes no fee in it. */
  fees: SolanaFee | null;
};

export type SolanaTerms = {
  relayer: SolanaAddress;
  /** By token; the zero address is SOL. */
  fees: ReadonlyMap<SolanaAddress, SolanaFee>;
  /** Accounts it keeps for swaps that go through a third token, by that token. */
  middles: ReadonlyMap<SolanaAddress, readonly SolanaAddress[]>;
  /** For transactions of one-time keys; null when it pays for none. */
  sponsor: SolanaSponsor | null;
};

/** What it asks to pay the network for somebody else's transaction. */
export type SolanaSponsor = {
  /** For each whole SOL the transaction costs it, by the token the fee is in. */
  perSol: ReadonlyMap<SolanaAddress, bigint>;
  /** What it pays for a place in a block, in lamports. */
  priorityFee: bigint;
};

/** What a payment names besides its payload: the accounts of a swap's route, and the programs of its tokens. */
type Around = { route?: readonly RouteAccount[]; programs?: TokenPrograms };
/** More than these are not looked at. */
const MAX_MIDDLES = 4;

export type SolanaJob = {
  id: string;
  /** `unknown`: it may be on chain, and no node can tell. `waiting`: in line, or its money is not there yet. */
  status: 'waiting' | 'sending' | 'landed' | 'failed' | 'unknown';
  signature?: string;
  /** The program's own error number when the pool refused it, or a word of the relayer's. */
  reason?: string;
};

/** A swap whose first transaction the relayer sent, or the same operator's relayer on the chain it came `from`. */
export type SentSwap = { from?: number; job: string };
/** The account the money of a kept transaction comes to, and how much of it has to be there. */
export type WaitsFor = { account: SolanaAddress; amount: bigint };

export type SolanaEnvelope = { address: SolanaAddress; writer: SolanaAddress };

/** The relayer turned a transaction down before it sent anything. What it writes besides is never shown. */
export class SolanaRelayError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** The program's own error number when the pool refused, or a word of the relayer's. */
    readonly reason?: string,
    /** What it would have taken, when the fee was too low. */
    readonly requiredFee?: bigint,
  ) {
    super(message);
  }
}

const CODE = /^[a-z_]{1,40}$/;
const REASON = /^(\d{1,10}|[a-z_]{1,40})$/;
const STATUS: readonly unknown[] = ['waiting', 'sending', 'landed', 'failed', 'unknown'];

const TIMEOUT_MS = 10_000;
/** The history is asked for from a round place, so nobody learns how far this visitor had read the last time. */
const HISTORY_STEP = 1_000;
/** Below this many notes the node tells it just as fast. */
const WORTH_ASKING = 50;
const MAX_PAGES = 4_000;

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const VENUES: readonly unknown[] = ['amm4', 'clmm', 'cpmm'] satisfies ListedPool['venue'][];
/** Each pool takes a good part of what one question to a node can hold. */
const MAX_POOLS = 6;

const amount = (v: unknown): bigint => {
  if (typeof v !== 'string' || !/^\d{1,20}$/.test(v)) throw new Error('not an amount');
  return BigInt(v);
};

/** The accounts it keeps for swaps through a third token. One that keeps none, or answers nonsense here, still pays. */
function parseMiddles(answer: unknown): SolanaTerms['middles'] {
  const middles = new Map<SolanaAddress, SolanaAddress[]>();
  for (const [mint, listed] of Object.entries(isObject(answer) ? answer : {})) {
    try {
      const addresses = (Array.isArray(listed) ? listed : []).slice(0, MAX_MIDDLES);
      middles.set(
        fromBase58(mint),
        addresses.map((a) => fromBase58(String(a))),
      );
    } catch {
      // Not an address: then there is no such account.
    }
  }
  return middles;
}

function parseFee(fee: unknown): SolanaFee {
  if (!isObject(fee)) throw new Error('not a fee');
  return {
    transaction: amount(fee.transaction),
    tokenAccount: amount(fee.tokenAccount),
    vault: amount(fee.vault),
  };
}

/** A relayer from before swaps between chains says nothing of it, and one that talks nonsense here still pays. */
function parseSponsor(answer: unknown): SolanaSponsor | null {
  if (!isObject(answer) || !isObject(answer.perSol)) return null;
  try {
    const perSol = Object.entries(answer.perSol).map(
      ([mint, asked]) => [solanaAddress(fromBase58(mint)), amount(asked)] as const,
    );
    return { perSol: new Map(perSol), priorityFee: amount(answer.priorityFee) };
  } catch {
    return null;
  }
}

export function parseCoin(answer: unknown, mint: SolanaAddress): SolanaCoin {
  if (!isObject(answer) || !Array.isArray(answer.pools) || fromBase58(String(answer.mint)) !== mint)
    throw new Error('The relayer says nothing of this coin.');
  const pools = answer.pools.slice(0, MAX_POOLS).map((pool: unknown): ListedPool => {
    if (!isObject(pool) || !VENUES.includes(pool.venue)) throw new Error('not a pool');
    return {
      venue: pool.venue as ListedPool['venue'],
      address: fromBase58(String(pool.address)),
    };
  });
  return { pools, fees: answer.fees === undefined ? null : parseFee(answer.fees) };
}

/** Strict: a relayer that answers with anything else is not used. */
export function parseTerms(answer: unknown, pool: SolanaAddress, chainId: number): SolanaTerms {
  if (!isObject(answer) || answer.version !== 1 || answer.chainId !== chainId)
    throw new Error('The relayer serves another network.');
  if (fromBase58(String(answer.pool)) !== pool) throw new Error('The relayer serves another pool.');
  if (!isObject(answer.fees)) throw new Error('The relayer names no fees.');
  const fees = new Map(
    Object.entries(answer.fees).map(
      ([mint, fee]) => [solanaAddress(fromBase58(mint)), parseFee(fee)] as const,
    ),
  );
  return {
    relayer: fromBase58(String(answer.relayer)),
    fees,
    middles: parseMiddles(answer.middles),
    sponsor: parseSponsor(answer.sponsor),
  };
}

type HistoryPage = { records: (KeptRecord & { leaf: number })[]; next: number | null };
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** Only the form is checked here. Whether it is the pool's history shows against the pool itself (solana/source.ts). */
function parseHistory(answer: unknown): HistoryPage {
  if (!isObject(answer) || !Array.isArray(answer.records)) throw new Error('not a history');
  const { next } = answer;
  if (next !== null && !isCount(next)) throw new Error('not a history');
  const records = answer.records.map((r: unknown) => {
    if (!isObject(r) || !isCount(r.leaf) || !isCount(r.slot) || !isSignature(r.signature))
      throw new Error('not a record');
    if (typeof r.data !== 'string' || (r.time !== null && !isCount(r.time)))
      throw new Error('not a record');
    const data = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
    return { leaf: r.leaf, slot: r.slot, signature: r.signature, time: r.time, data };
  });
  return { records, next };
}

/** Talks to one relayer of the pool on Solana. It is told nothing but the transaction itself. */
export function solanaRelay(url: string, pool: SolanaAddress, chainId: number) {
  async function ask(path: string, body?: unknown): Promise<unknown> {
    const answer = await fetch(`${url}/v1/solana${path}`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    const said: unknown = await answer.json().catch(() => null);
    if (answer.ok) return said;
    const { code, reason, requiredFee } = isObject(said) && isObject(said.error) ? said.error : {};
    // Something in between can answer for a relayer that took the transaction and is still sending it.
    if (typeof code !== 'string' || !CODE.test(code))
      throw new Error(`the relayer gave no answer (${answer.status})`);
    throw new SolanaRelayError(
      code,
      `the relayer refused: ${code}`,
      typeof reason === 'string' && REASON.test(reason) ? reason : undefined,
      typeof requiredFee === 'string' ? amount(requiredFee) : undefined,
    );
  }

  const job = (answer: unknown): SolanaJob => {
    if (!isObject(answer) || typeof answer.id !== 'string' || !/^[0-9a-f]{32}$/.test(answer.id))
      throw new Error('the relayer gave no job');
    const { id, signature, error } = answer;
    if (!STATUS.includes(answer.status)) throw new Error('the relayer says nothing of the job');
    const status = answer.status as SolanaJob['status'];
    const { reason } = isObject(error) ? error : {};
    return {
      ...{ id, status },
      ...(isSignature(signature) && { signature }),
      ...(typeof reason === 'string' && REASON.test(reason) && { reason }),
    };
  };

  return {
    terms: async () => parseTerms(await ask(''), pool, chainId),
    /** A coin by its address: where it trades, and what a payment in it costs. */
    coin: async (mint: SolanaAddress) => parseCoin(await ask(`/tokens/${toBase58(mint)}`), mint),
    /** Writes a deposit where the wallet's own small transaction can point at it. */
    prepareDeposit: async (payload: Hex, program: SolanaAddress): Promise<SolanaEnvelope> => {
      const answer = await ask('/deposit', { payload, tokenProgram: toBase58(program) });
      if (!isObject(answer)) throw new SolanaRelayError('unavailable', 'no envelope');
      return {
        address: fromBase58(String(answer.envelope)),
        writer: fromBase58(String(answer.writer)),
      };
    },
    /** While the relayer is busy the job is `waiting`, for as long as the payment is good. */
    send: async (payload: Hex, { route = [], programs = {} }: Around = {}) =>
      job(
        await ask('/relay?queue=1', {
          payload,
          accounts: route.map(({ address, writable }) => ({
            address: toBase58(address),
            writable,
          })),
          ...(programs.in && { tokenProgram: toBase58(programs.in) }),
          ...(programs.out && { tokenProgramOut: toBase58(programs.out) }),
        }),
      ),
    /** A one-time key's own transaction, which names this relayer as who pays. Posted again it has the same job. */
    sponsor: async (transaction: Uint8Array) =>
      job(await ask('/sponsor', { transaction: base64(transaction) })),
    /** A nonce for what a key signs before its money is there. */
    lend: async (swap: SentSwap): Promise<Nonce> => {
      const answer = await ask('/nonce', swap);
      if (!isObject(answer)) throw new SolanaRelayError('unavailable', 'no nonce');
      const [nonce, value] = [answer.nonce, answer.value].map((v) => fromBase58(String(v)));
      return { nonce: nonce!, value: hexToBytes(value!) };
    },
    /** Leaves such a transaction with the relayer, which sends it once the money is there. Returns its job. */
    keep: async (transaction: Uint8Array, nonce: SolanaAddress, { account, amount }: WaitsFor) => {
      const kept = job(
        await ask('/sponsor', {
          ...{ transaction: base64(transaction), nonce: toBase58(nonce) },
          waitsFor: { account: toBase58(account), amount: String(amount) },
        }),
      );
      return kept.id;
    },
    job: async (id: string) => job(await ask(`/jobs/${id}`)),
    /** The pool's records between two leaves, where it saves asking a node for each of them or no node has them. */
    history: async (fromLeaf: number, toLeaf: number, isNeeded = false): Promise<KeptRecord[]> => {
      const found: KeptRecord[] = [];
      if (!isNeeded && toLeaf - fromLeaf < WORTH_ASKING) return found;
      let from = fromLeaf - (fromLeaf % HISTORY_STEP);
      for (let page = 0; from < toLeaf && page < MAX_PAGES; page++) {
        const answer = await ask(`/history?from=${from}`)
          .then(parseHistory)
          .catch((error: unknown) => {
            // The node goes on from what is there.
            if (found.length > 0) return { records: [], next: null };
            throw error;
          });
        for (const { leaf, ...record } of answer.records)
          if (leaf >= fromLeaf && leaf < toLeaf) found.push(record);
        if (answer.next === null || answer.next <= from) break;
        from = answer.next;
      }
      return found;
    },
  };
}

export type SolanaRelay = ReturnType<typeof solanaRelay>;
