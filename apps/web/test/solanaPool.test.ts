import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore, deriveShieldedKeys, encodeAddress, newPaymentAddress } from '@moor/shielded';
import { publicSignalsOf } from '@moor/circuits';
import type * as Shielded from '@moor/shielded';
import { fromBase58 } from '@moor/shielded/solana';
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
vi.mock('../src/private/scanKernel', () => ({ scanKernel: () => Promise.reject(new Error('no')) }));
vi.mock('../src/private/keyRootSession', () => ({
  loadKeyRoot: () => Promise.resolve(new Uint8Array(64).fill(1)),
  saveKeyRoot: () => Promise.resolve(),
}));
vi.mock('../src/lib/solanaRelayers', () => ({
  solanaRelayers: () => [],
  writtenByRelayer: () => Promise.resolve(null),
}));
vi.mock('../src/lib/solanaWallet', async (original) => ({
  ...(await original<typeof SolanaWalletModule>()),
  solanaWallet: () => (at.wallet ? { address: at.wallet, sign: vi.fn() } : null),
}));
vi.mock('../src/private/solanaOwnSend', () => ({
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
  usdc: USDC_MINT,
  exchange: null,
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
  Object.assign(at, { store: new MemoryStore(), wallet: PAYER, paidBy: [] });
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
});
