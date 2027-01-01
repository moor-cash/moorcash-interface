import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LEGACY_TRANSACTION_BYTES,
  PoolAccounts,
  SolanaRpcError,
  advance,
  closeEnvelope,
  firstSignature,
  messageOf,
  signatureText,
  signedTransaction,
  transactEnvelope,
  type SolanaAddress,
  type SolanaRpc,
} from '@moor/shielded/solana';
import { bytesToHex } from 'viem';
import { sendFromWallet } from '../src/private/solanaOwnSend';
import { NotPossibleError } from '../src/private/refusals';

const key = (byte: number): SolanaAddress => `0x${byte.toString(16).padStart(2, '0').repeat(32)}`;
const PAYER = key(0x21);
const pool = new PoolAccounts({
  program: key(0x11),
  pool: key(0x12),
  tree: key(0x17),
  feeRecipient: key(0x18),
});
/** The SOL an envelope holds. */
const HELD = 17_880_240n;
const payload = Uint8Array.from({ length: 2_365 }, (_, i) => i % 251);

/** What a transaction does, told by the program data it carries: the tag of the instruction and what follows. */
type Kind = 'write' | 'pay' | 'close' | 'advance';
const TAGS: Record<number, Kind> = { 3: 'pay', 6: 'advance', 7: 'write', 8: 'close' };

/** A node with a wallet's money on it and the program's envelope rules; it hashes nothing and checks no signature. */
class Node {
  balance = 1_000_000_000n;
  /** By their number, the newest last. */
  envelopes = new Map<bigint, Uint8Array>();
  paid = false;
  landed: Kind[] = [];
  refusePay = false;
  /** Answers to the payment that get lost on the way back. */
  losePay = false;
  /** What no answer comes to, as on a page that is closed by then. */
  silentTo: Kind | null = null;
  /** What does not reach the node. */
  cutOff: readonly Kind[] = [];
  /** The block the asked transactions name is too old, until another one is asked for. */
  stale = false;
  private readonly done = new Map<string, unknown>();

  kindOf(tx: Uint8Array): { kind: Kind; data: Uint8Array } {
    const message = messageOf(tx);
    for (const [tag, kind] of Object.entries(TAGS)) {
      const data = lastInstruction(message);
      if (data[0] === Number(tag)) return { kind, data };
    }
    throw new Error('not an instruction of the program');
  }

  private land(tx: Uint8Array) {
    const { kind, data } = this.kindOf(tx);
    const missing = new Error('Simulation failed');
    const view = new DataView(data.buffer, data.byteOffset);
    if (kind === 'write') {
      const nonce = view.getBigUint64(1, true);
      if (!this.envelopes.has(nonce))
        this.envelopes.set(nonce, new Uint8Array(view.getUint16(9, true)));
      this.envelopes.get(nonce)!.set(data.slice(13), view.getUint16(11, true));
    } else if (kind === 'pay') {
      const newest = [...this.envelopes].at(-1);
      if (this.refusePay || !newest) throw missing;
      expect(newest[1]).toEqual(payload);
      this.envelopes.delete(newest[0]);
      this.paid = true;
    } else if (kind === 'close') {
      if (!this.envelopes.delete(view.getBigUint64(1, true))) throw missing;
    }
    this.landed.push(kind);
  }

  rpc = {
    blockhash: () => {
      this.stale = false;
      return Promise.resolve({ blockhash: new Uint8Array(32), lastValidBlockHeight: 250n });
    },
    blockHeight: () => Promise.resolve(100n),
    balance: () => Promise.resolve(this.balance),
    rent: (bytes: number) => Promise.resolve(BigInt(bytes + 128) * 6_960n),
    account: (address: SolanaAddress) => {
      const isThere =
        address === pool.ref.tree ||
        [...this.envelopes.keys()].some((nonce) => pool.envelope(PAYER, nonce) === address);
      return Promise.resolve(
        isThere ? { data: treeHead(4, 4), lamports: HELD, owner: key(0x11) } : null,
      );
    },
    send: (tx: Uint8Array) => {
      const { kind } = this.kindOf(tx);
      if (this.cutOff.includes(kind)) return Promise.reject(new Error('fetch failed'));
      if (this.silentTo === kind) return new Promise(() => undefined);
      const id = signatureText(bytesToHex(firstSignature(tx)));
      if (this.done.has(id)) return Promise.resolve(id);
      if (this.stale)
        return Promise.reject(
          new SolanaRpcError('Blockhash not found', -32002, { err: 'BlockhashNotFound' }),
        );
      try {
        this.land(tx);
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
      this.done.set(id, { slot: 5, err: null, confirmationStatus: 'confirmed' });
      if (this.kindOf(tx).kind === 'pay' && this.losePay)
        return Promise.reject(new Error('fetch failed'));
      return Promise.resolve(id);
    },
    statuses: ([id]: readonly string[]) => Promise.resolve([this.done.get(id!) ?? null]),
  } as unknown as SolanaRpc;
}

/** The data of a message's last instruction, which is the program's: those before it set limits or make accounts. */
function lastInstruction(message: Uint8Array): Uint8Array {
  let at = 3;
  const length = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = message[at++]!;
      value |= (byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
  };
  const keys = length();
  at += keys * 32 + 32;
  let data = new Uint8Array();
  for (let left = length(); left > 0; left--) {
    at += 1;
    const accounts = length();
    at += accounts;
    const bytes = length();
    data = message.slice(at, at + bytes);
    at += bytes;
  }
  return data;
}

function treeHead(rootLeaves: number, queued: number): Uint8Array {
  const data = new Uint8Array(112);
  data[0] = 2;
  const view = new DataView(data.buffer);
  view.setBigUint64(40, BigInt(rootLeaves), true);
  view.setBigUint64(48, BigInt(queued), true);
  view.setBigUint64(56, BigInt(rootLeaves), true);
  return data;
}

let node: Node;
const sign = vi.fn();
/** What the pool says the payment came in with. */
const LANDED = 'by-the-pools-own-record';
const said: string[] = [];

const send = (overrides = {}) =>
  sendFromWallet(
    {
      rpc: node.rpc,
      pool,
      payer: PAYER,
      sign,
      landed: () => Promise.resolve(node.paid ? LANDED : null),
      payload,
      before: [],
      beforeCost: 0n,
      pay: (envelope) =>
        transactEnvelope(pool, [{ address: PAYER, signer: true, writable: true }], envelope),
      ...overrides,
    },
    (text) => said.push(text),
  );

beforeEach(() => {
  node = new Node();
  said.length = 0;
  let signature = 0;
  sign.mockReset().mockImplementation((transactions: Uint8Array[]) =>
    Promise.resolve(
      transactions.map((tx) => {
        signature += 1;
        return signedTransaction(messageOf(tx), [new Uint8Array(64).fill(signature)]);
      }),
    ),
  );
});

describe('A private transaction sent by the wallet itself', () => {
  it('asks once for everything, in transactions every wallet can sign', async () => {
    const { signature, settled } = await send();
    await settled;
    expect(sign).toHaveBeenCalledOnce();
    const asked = sign.mock.calls[0]![0] as Uint8Array[];
    for (const tx of asked) expect(tx.length).toBeLessThanOrEqual(LEGACY_TRANSACTION_BYTES);
    expect(new Set(asked.map((tx) => messageOf(tx).join())).size).toBe(asked.length);
    expect(node.landed.slice(0, 4)).toEqual(['write', 'write', 'write', 'pay']);
    expect(node.landed.slice(4).every((kind) => kind === 'advance')).toBe(true);
    expect(node.landed.length).toBeGreaterThanOrEqual(10);
    expect(signature).not.toBe('');
    expect(said).toEqual(['Confirm in your wallet', 'Waiting for the network']);
  });

  it('takes its money back out of the envelope when the pool refuses', async () => {
    node.refusePay = true;
    await expect(send()).rejects.toThrow('Simulation failed');
    expect(node.landed).toEqual(['write', 'write', 'write', 'close']);
    expect(node.envelopes.size).toBe(0);
  });

  it('counts a payment whose answer got lost as made', async () => {
    node.losePay = true;
    const { signature } = await send();
    expect(signature).not.toBe('');
    expect(node.paid).toBe(true);
    expect(node.landed).not.toContain('close');
  });

  it('says how much SOL is missing before the wallet is asked', async () => {
    node.balance = 1_000_000n;
    const refused = send();
    await expect(refused).rejects.toBeInstanceOf(NotPossibleError);
    await expect(refused).rejects.toThrow(/needs about 0\.02\d* SOL/);
    expect(sign).not.toHaveBeenCalled();
  });

  it('counts the SOL of a deposit too, and does not say that it comes back', async () => {
    node.balance = 1_000_000_000n;
    await expect(send({ deposits: 990_000_000n })).rejects.toThrow(
      /needs about 0\.02\d* SOL besides what you deposit/,
    );
    expect(sign).not.toHaveBeenCalled();
  });

  it('asks again when the yes came too late for its block', async () => {
    sign.mockImplementationOnce((transactions: Uint8Array[]) => {
      node.stale = true;
      return Promise.resolve(
        transactions.map((tx) => signedTransaction(messageOf(tx), [new Uint8Array(64).fill(99)])),
      );
    });
    await send();
    expect(sign).toHaveBeenCalledTimes(2);
    expect(said).toContain('That took too long. Confirm once more in your wallet');
    expect(node.paid).toBe(true);
  });

  it('sends nothing when the wallet says no', async () => {
    sign.mockRejectedValue(new Error('User rejected the request.'));
    await expect(send()).rejects.toThrow('Rejected in the wallet.');
    expect(node.landed).toEqual([]);
  });
});

describe('SOL left in an envelope', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => vi.useRealTimers());

  /** A page that is closed once the envelope is written and before anything is paid. */
  const closedHalfway = async () => {
    node.silentTo = 'pay';
    void send();
    await vi.waitFor(() => expect(node.landed).toEqual(['write', 'write', 'write']));
    node.silentTo = null;
    node.landed = [];
  };
  const minutes = (n: number) => vi.setSystemTime(Date.now() + n * 60_000);

  it('comes back with the next transaction after a page that was closed halfway', async () => {
    await closedHalfway();
    minutes(4);
    await (
      await send()
    ).settled;
    expect(sign).toHaveBeenCalledTimes(2);
    expect(node.landed).toContain('close');
    expect(node.paid).toBe(true);
    expect(node.envelopes.size).toBe(0);
    node.landed = [];
    await (
      await send()
    ).settled;
    expect(node.landed).not.toContain('close');
  });

  it('comes back when no node answered the one that should have emptied it', async () => {
    node.cutOff = ['pay', 'close'];
    await expect(send()).rejects.toThrow('fetch failed');
    expect(node.envelopes.size).toBe(1);
    node.cutOff = [];
    await send();
    await vi.waitFor(() => expect(node.envelopes.size).toBe(0));
  });

  it('comes back first when the wallet has too little without it', async () => {
    await closedHalfway();
    minutes(4);
    node.balance = 10_000_000n;
    await send();
    expect(node.landed.indexOf('close')).toBe(0);
    expect(node.paid).toBe(true);
  });

  it('is left alone while another tab may still pay with it', async () => {
    await closedHalfway();
    await (
      await send()
    ).settled;
    expect(node.landed).not.toContain('close');
    expect(node.envelopes.size).toBe(1);
  });

  it('keeps nobody from paying when it does not come back', async () => {
    await closedHalfway();
    minutes(4);
    node.cutOff = ['close'];
    await send();
    expect(node.paid).toBe(true);
    node.cutOff = [];
    await send();
    await vi.waitFor(() => expect(node.envelopes.size).toBe(0));
  });
});

it('reads the program data these tests go by', () => {
  expect(advance(pool, 6).data[0]).toBe(6);
  expect(closeEnvelope(pool, PAYER, 1n).data[0]).toBe(8);
});
