import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore, deriveShieldedKeys, encodeAddress, newPaymentAddress } from '@moor/shielded';
import { publicSignalsOf } from '@moor/circuits';
import type * as Shielded from '@moor/shielded';
import { hexToBytes, type Hex } from 'viem';
import { fromBase58, toBase58, type SolanaAddress } from '@moor/shielded/solana';
import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import type * as OnSolana from '@moor/shielded/solana';

import {
  DEPOSITOR,
  FakeSolana,
  LOCAL,
  POOL,
  PROGRAM,
  USDC_MINT,
  pool as accounts,
  solanaDomain,
  solanaPool,
} from '@moor/shielded/solana/fake-node';
import { settle } from './solanaWallets';
import type { SolanaChain } from '../src/lib/solanaChain';
import type * as SolanaWalletModule from '../src/lib/solanaWallet';
import type * as OwnSend from '../src/private/solanaOwnSend';
import { openSolanaPool } from '../src/private/solanaPool';

/** Three points of the curve; the stand-in node checks no proof. */
const PROOF = {
  ...{ pi_a: ['1', '2'], pi_c: ['7', '8'], protocol: 'groth16', curve: 'bls12381' },
  pi_b: [
    ['3', '4'],
    ['5', '6'],
  ],
};
const at = vi.hoisted(() => ({
  store: undefined as InstanceType<typeof MemoryStore> | undefined,
  /** The Solana wallet connected now. */
  wallet: '',
  paidBy: [] as string[],
  submit: undefined as ((payload: Uint8Array) => void) | undefined,
  /** The deposit a relayer has written down. */
  envelope: null as { address: SolanaAddress; writer: SolanaAddress } | null,
  /** Whose private balance opens: the same number, the same account. */
  account: 1,
  /** What the browser keeps of swaps that still owe someone. */
  unpaid: [] as Shielded.UnpaidSwap[],
}));

vi.mock('@moor/shielded', async (original) => {
  const real = await original<typeof Shielded>();
  return {
    ...real,
    IndexedDbStore: {
      open: () => Promise.resolve(Object.assign(at.store!, { close: () => undefined })),
      delete: () => Promise.resolve(void (at.store = new real.MemoryStore())),
    },
    PaidNames: { open: () => Promise.resolve({ close: () => undefined }) },
    UnpaidSwaps: {
      open: () =>
        Promise.resolve({
          all: () => Promise.resolve(at.unpaid),
          save: (swap: Shielded.UnpaidSwap) => {
            at.unpaid = [...at.unpaid.filter((s) => s.commitment !== swap.commitment), swap];
            return Promise.resolve();
          },
          remove: (commitment: bigint) => {
            at.unpaid = at.unpaid.filter((s) => s.commitment !== commitment);
            return Promise.resolve();
          },
          close: () => undefined,
        }),
    },
    workerProver: () => ({
      prove: (input: Parameters<typeof publicSignalsOf>[0]) =>
        Promise.resolve({ proof: PROOF, publicSignals: publicSignalsOf(input) }),
      load: () => undefined,
      terminate: () => undefined,
    }),
  };
});
vi.mock('@moor/shielded/solana', async (original) => ({
  ...(await original<typeof OnSolana>()),
  loadPool: () =>
    Promise.resolve({
      ref: accounts.ref,
      state: { domain: solanaDomain, feeAsset: solanaPool.feeAsset },
    }),
}));
/** One SOL is 100 USDC here, whatever the amount. */
vi.mock('../src/private/solanaMarket', async (original) => ({
  ...(await original<object>()),
  raydiumMarket: () => ({
    look: () => Promise.resolve(),
    joins: () => true,
    best: (_from: unknown, _to: unknown, amountIn: bigint) => ({
      ...{ out: amountIn / 10n, atRest: amountIn / 10n, via: [] },
      call: { program: '0x' + '11'.repeat(32), accounts: [], data: new Uint8Array(1) },
    }),
  }),
}));
vi.mock('../src/private/scanKernel', () => ({ scanKernel: () => Promise.reject(new Error('no')) }));
vi.mock('../src/private/keyRootSession', () => ({
  loadKeyRoot: () => Promise.resolve(new Uint8Array(64).fill(at.account)),
  saveKeyRoot: () => Promise.resolve(),
}));
vi.mock('../src/lib/solanaRelayers', () => ({
  solanaRelayers: () => [],
  solanaMiddles: () => new Map(),
  writtenByRelayer: (payload: Hex) => {
    if (at.envelope)
      node.envelopes.set(toBase58(at.envelope.address), {
        writer: at.envelope.writer,
        payload: hexToBytes(payload),
      });
    return Promise.resolve(at.envelope);
  },
}));
vi.mock('../src/lib/solanaWallet', async (original) => ({
  ...(await original<typeof SolanaWalletModule>()),
  solanaWallet: () => (at.wallet ? { address: at.wallet, sign: vi.fn() } : null),
}));
vi.mock('../src/private/solanaOwnSend', async (original) => ({
  ...(await original<typeof OwnSend>()),
  sendFromWallet: ({ payer, payload }: { payer: string; payload: Uint8Array }) => {
    at.paidBy.push(payer);
    at.submit?.(payload);
    return Promise.resolve({ signature: 'landed' });
  },
}));

// Every note is hashed for real here, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const RPC = 'https://solana.test';
const chain: SolanaChain = {
  rpcs: [RPC],
  chainId: 104,
  program: PROGRAM,
  pool: POOL,
  relayerUrl: '',
  tokens: [{ ...LISTED_TOKENS[0]!, mint: USDC_MINT, pools: [] }],
  table: null,
  exchange: null,
  archive: null,
  crossings: null,
  proving: { wasm: '', zkey: '' },
};
const [OWNER, PAYER] = [
  'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs',
  'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR',
];
const owner = {
  kind: 'solana' as const,
  address: OWNER,
  signsAlike: true,
  signMessage: () => Promise.reject(new Error('asked for no reason')),
};

let node: FakeSolana;
/** The node answers once this is over. */
let silence: Promise<void> | undefined;
let asked: string[];
const open = (told: Parameters<typeof openSolanaPool>[2] = {}) =>
  openSolanaPool(chain, owner, told);

beforeEach(() => {
  node = new FakeSolana();
  asked = [];
  Object.assign(at, {
    store: new MemoryStore(),
    wallet: PAYER,
    paidBy: [],
    account: 1,
    envelope: null,
    unpaid: [],
  });
  at.submit = (payload) => node.include(payload, DEPOSITOR);
  vi.stubGlobal(
    'Worker',
    class {
      terminate() {}
      postMessage() {}
    },
  );
  silence = undefined;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    asked.push(url);
    await silence;
    return node.fetch(url, init);
  });
});

/** Pays `amount` SOL in, and has the network finish with it. */
async function payIn(pool: Awaited<ReturnType<typeof open>>, amount: string) {
  const done = await pool.deposits.deposit('SOL', amount, () => undefined);
  node.advance();
  return done;
}

describe('the private balance on Solana', () => {
  it('is read from the chain alone: no list and no save of it is asked of a server', async () => {
    const pool = await open();
    expect(pool.balances()).toEqual({ SOL: 0, USDC: 0 });
    expect(await payIn(pool, '10')).toMatchObject({ txHash: 'landed', sender: PAYER });
    expect(at.paidBy).toEqual([fromBase58(PAYER)]);
    expect(await pool.watch()).toBe(true);
    expect(pool.balances()).toEqual({ SOL: 9.985, USDC: 0 });
    expect(pool.readingOlder()).toBe(false);
    expect(pool.transfers()).toMatchObject([{ kind: 'Deposit', amount: 9.985, moorFee: 0.015 }]);
    expect(new Set(asked)).toEqual(new Set([RPC]));
    pool.close();
  });

  it('shows the figures of the last visit while the node is asked, then those of the chain', async () => {
    const before = await open();
    await payIn(before, '10');
    await before.watch();
    before.close();
    // Another device pays in meanwhile.
    const kept = at.store;
    at.store = new MemoryStore();
    const elsewhere = await open();
    await payIn(elsewhere, '1');
    elsewhere.close();
    at.store = kept;

    let go = () => {};
    silence = new Promise((done) => (go = done));
    const onSeen = vi.fn();
    const opening = open({ onSeen });
    await vi.waitFor(() => expect(onSeen).toHaveBeenCalledTimes(1), 10_000);
    expect(onSeen).toHaveBeenCalledWith({ SOL: 9.985, USDC: 0 });
    go();
    const pool = await opening;
    expect(pool.balances()).toEqual({ SOL: 10.9835, USDC: 0 });
    await settle();
    expect(onSeen).toHaveBeenCalledTimes(1);
    pool.close();
  });

  it('pays a Moor address and a wallet, and lists both', async () => {
    const pool = await open();
    await payIn(pool, '10');
    await pool.watch();
    const friend = newPaymentAddress(deriveShieldedKeys(new Uint8Array(64).fill(2), LOCAL));
    const paid = [
      () => pool.send(encodeAddress(friend), 'SOL', '1', () => undefined, null),
      () => pool.withdraw(OWNER, 'SOL', '2', () => undefined, null),
    ];
    for (const pay of paid) {
      expect(await pay()).toMatchObject({ sender: PAYER, relayer: null });
      node.advance();
      expect(await pool.watch()).toBe(true);
    }
    expect(pool.balances()).toEqual({ SOL: 6.985, USDC: 0 });
    expect(pool.sent()).toMatchObject([{ to: encodeAddress(friend), amount: 1, token: 'SOL' }]);
    expect(pool.transfers().find((t) => t.kind !== 'Deposit')).toMatchObject({
      kind: 'Withdraw',
      wallet: OWNER,
    });
    pool.close();
  });

  it('pays the rest of a swap after the page that made it is gone', async () => {
    const pool = await open();
    await payIn(pool, '10');
    await pool.watch();
    const friends = [2, 3, 4, 5, 6, 7, 8].map((n) =>
      encodeAddress(newPaymentAddress(deriveShieldedKeys(new Uint8Array(64).fill(n), LOCAL))),
    );
    const paid = (of: typeof pool) => of.sent().map((p) => friends.indexOf(p.to));
    // The swap and the first send land. Then nothing takes another one.
    let left = 2;
    at.submit = (payload) => {
      if (left-- === 0) throw new Error('the wallet went away');
      node.include(payload, DEPOSITOR, 100_000_000n);
      node.advance();
    };
    const swap = {
      ...{ from: 'SOL', to: 'USDC', amount: '1', minOut: 90_000_000n },
      recipients: friends.map((to) => ({ to, amount: '10' })),
    };
    const error = await pool.swap(swap, () => undefined, null).catch((e: unknown) => e);
    expect(error).toMatchObject({ pending: false });
    const { unpaid } = error as { unpaid: number };
    expect(unpaid).toBe(2);
    expect(paid(pool)).toHaveLength(5);
    pool.close();

    left = -1;
    const later = await open();
    const [row] = await later.unpaidSwaps();
    expect(row).toMatchObject({ token: 'USDC', pending: false });
    expect(row!.owed).toEqual(friends.slice(-unpaid).map((to) => ({ to, amount: 10 })));
    expect(await later.payUnpaid(row!.id, () => undefined, null)).toBe(unpaid);
    expect(paid(later).toSorted()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(await later.unpaidSwaps()).toEqual([]);
    later.close();
  });

  it.each([
    ['cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
    [
      'has had enough of this visitor',
      () => Promise.resolve(new Response('Too many requests', { status: 429 })),
    ],
  ])('waits for a node that %s, and opens by itself', async (_, turnAway) => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(turnAway);
    const onStep = vi.fn();
    const opening = open({ onStep });
    await vi.waitFor(() => expect(onStep).toHaveBeenCalledWith('silent'), 10_000);
    fetch.mockRestore();
    await settle();
    window.dispatchEvent(new Event('online'));
    const pool = await opening;
    expect(pool.balances()).toEqual({ SOL: 0, USDC: 0 });
    pool.close();
  });

  it('keeps what it has read when only a spare node answers, and that one is behind', async () => {
    const before = await open();
    await payIn(before, '10');
    await before.watch();
    before.close();
    const kept = at.store;

    const behind = new FakeSolana();
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url === RPC ? Promise.reject(new TypeError('Failed to fetch')) : behind.fetch(url, init),
    );
    let wanted = true;
    const onStep = vi.fn();
    const opening = openSolanaPool({ ...chain, rpcs: [RPC, 'https://spare.test'] }, owner, {
      onStep,
      wanted: () => wanted,
    });
    const ended = expect(opening).rejects.toThrow('No node answered.');
    await vi.waitFor(() => expect(onStep).toHaveBeenCalledWith('silent'), 10_000);
    expect(at.store).toBe(kept);
    wanted = false;
    await settle();
    window.dispatchEvent(new Event('online'));
    await ended;
  });

  describe('the history', () => {
    const relayerUrl = 'https://relayer.test';
    const archive = 'https://archive.test';
    /** A pool with one payment in it, and which servers a new device then asks. */
    async function openedAnew(target: SolanaChain, isForgetful = false) {
      const pool = await open();
      await payIn(pool, '10');
      await pool.watch();
      pool.close();
      at.store = new MemoryStore();
      const hosts = new Set<string>();
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        hosts.add(new URL(url).host);
        if (!init?.body) return Response.json({ error: { code: 'none' } }, { status: 503 });
        const { method } = JSON.parse(init.body as string) as { method: string };
        if (isForgetful && !url.startsWith(archive) && method === 'getSignaturesForAddress')
          return Response.json({ result: [] });
        return node.fetch(url, init);
      });
      const again = await openSolanaPool(target, owner);
      const { SOL } = again.balances();
      again.close();
      return { SOL, hosts };
    }

    it('comes from the node when that has it, and is asked of the relayer when not', async () => {
      const { SOL, hosts } = await openedAnew({ ...chain, relayerUrl });
      expect(SOL).toBeGreaterThan(9);
      expect(hosts).toEqual(new Set(['solana.test']));
      expect((await openedAnew({ ...chain, relayerUrl, archive }, true)).hosts).toContain(
        'relayer.test',
      );
    });

    it('comes from the node alone when the user chose it', async () => {
      const { SOL, hosts } = await openedAnew({ ...chain, relayerUrl, isOwnNode: true });
      expect(SOL).toBeGreaterThan(9);
      expect(hosts).toEqual(new Set(['solana.test']));
    });

    it('comes from the archive once the node has thrown it away', async () => {
      const { SOL, hosts } = await openedAnew({ ...chain, relayerUrl, archive }, true);
      expect(SOL).toBeGreaterThan(9);
      expect(hosts).toContain('archive.test');
    });
  });

  it('stays shut when the node leaves a transaction out', async () => {
    const pool = await open();
    await payIn(pool, '10');
    await pool.watch();
    await payIn(pool, '1');
    pool.close();
    node.sent.splice(0, 1);
    at.store = new MemoryStore();
    await expect(open()).rejects.toThrow();
  });

  it('says what the wallet lacks before it is asked to sign', async () => {
    const pool = await open();
    at.envelope = { address: accounts.scratch, writer: fromBase58(PAYER) };
    node.wallet = 2_000_000_000;
    for (const amount of ['2', '1.997'])
      await expect(pool.deposits.deposit('SOL', amount, () => undefined)).rejects.toThrow(
        'Your Solana wallet needs about 0.0036 SOL besides what you deposit.',
      );
    pool.close();
  });

  describe('where a withdrawal can go', () => {
    const SYSTEM = '11111111111111111111111111111111';
    const TOKENS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
    const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
    /** An address nobody has the key of, such as the vault of a wallet with several owners. */
    const VAULT = toBase58(accounts.scratch);
    it.each([
      ['a wallet that holds something', OWNER, SYSTEM, null],
      ['a new wallet', OWNER, null, null],
      ['the vault of a wallet with several owners', VAULT, SYSTEM, null],
      ['an address without a key and with nothing on it', VAULT, null, /No wallet has this/],
      ['a token', OWNER, TOKENS, /a token or a program/],
      ['a token account', VAULT, TOKENS, /a token or a program/],
      ['a program', OWNER, LOADER, /a token or a program/],
      ['nonsense', 'my wallet', null, /32 to 44/],
    ])('%s', async (_, to, owner, problem) => {
      const pool = await open();
      if (owner) node.owners.set(to, owner);
      const said = await pool.readRecipient(to, 'SOL');
      if (problem) expect(said).toMatch(problem);
      else expect(said).toBeNull();
      pool.close();
    });
  });

  describe('while a transaction waits for its root', () => {
    const friend = encodeAddress(
      newPaymentAddress(deriveShieldedKeys(new Uint8Array(64).fill(2), LOCAL)),
    );
    const SETTLING = /still settling\. Try again in a few seconds/;
    /** Opens on another device, which knows nothing of what this one has sent. */
    const openElsewhere = (account = 1) => {
      Object.assign(at, { store: new MemoryStore(), account });
      return open();
    };

    it('counts it at once, and only once when the root is there', async () => {
      const pool = await open();
      const steps: [() => Promise<unknown>, number][] = [
        [() => pool.deposits.deposit('SOL', '10', () => undefined), 9.985],
        [() => pool.send(friend, 'SOL', '1', () => undefined, null), 8.985],
        [() => pool.withdraw(OWNER, 'SOL', '2', () => undefined, null), 6.985],
      ];
      for (const [act, left] of steps) {
        await act();
        expect(await pool.watch()).toBe(true);
        expect(pool.balances()).toEqual({ SOL: left, USDC: 0 });
        expect([pool.isCounted(node.slot), pool.hasScanned(node.slot)]).toEqual([true, false]);
        expect(await pool.watch()).toBe(false);
        node.advance();
        await pool.watch();
        expect(pool.balances()).toEqual({ SOL: left, USDC: 0 });
        expect(pool.hasScanned(node.slot)).toBe(true);
      }
      expect(pool.isCounted(node.slot + 1)).toBe(false);
      pool.close();
    });

    it('asks to wait a moment before the new money is spent', async () => {
      const pool = await open();
      await pool.deposits.deposit('SOL', '10', () => undefined);
      await pool.watch();
      for (const amount of ['1', '9.985'])
        await expect(pool.send(friend, 'SOL', amount, () => undefined, null)).rejects.toThrow(
          SETTLING,
        );
      await expect(pool.send(friend, 'SOL', '10', () => undefined, null)).rejects.toThrow();
      node.advance();
      await pool.watch();
      await expect(pool.send(friend, 'SOL', '1', () => undefined, null)).resolves.toBeTruthy();
      pool.close();
    });

    it('does not take spent money again on another device', async () => {
      const here = await open();
      await payIn(here, '10');
      await here.watch();
      await here.send(friend, 'SOL', '1', () => undefined, null);
      here.close();
      const there = await openElsewhere();
      expect(there.balances()).toEqual({ SOL: 8.985, USDC: 0 });
      const sent = node.sent.length;
      await expect(there.send(friend, 'SOL', '1', () => undefined, null)).rejects.toThrow(SETTLING);
      expect(node.sent).toHaveLength(sent);
      there.close();
    });

    it('shows what someone else has paid as received', async () => {
      const mine = await open();
      const kept = at.store;
      const theirs = await openElsewhere(2);
      await payIn(theirs, '10');
      await theirs.watch();
      await theirs.send(mine.mainAddress, 'SOL', '3', () => undefined, null);
      theirs.close();
      at.store = kept;
      for (const settle of [() => undefined, () => node.advance()]) {
        settle();
        await mine.watch();
        expect(mine.balances()).toEqual({ SOL: 3, USDC: 0 });
        expect(mine.received()).toMatchObject([{ amount: 3, token: 'SOL', pending: false }]);
      }
      mine.close();
    });
  });
});
