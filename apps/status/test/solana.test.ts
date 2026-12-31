import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkAll } from '../src/check';
import { CHECKED } from '../src/parts';
import { SOLANA, solanaParts } from '../src/solana';

const settings = {
  nodes: ['https://one.example', 'https://two.example'],
  relayer: 'https://relay.example',
  program: 'program',
  tree: 'tree',
  wallets: { relayer: 'relayer-wallet', keeper: 'keeper-wallet' },
};
const { seen, unseen } = solanaParts(settings);
const check = async (id: string) =>
  (await checkAll([[...seen, ...unseen].find((part) => part.id === id)!], 0))[0];

const CLOCK = 'SysvarC1ock11111111111111111111111111111111';
const account = (bytes: Buffer, owner = 'program', lamports = 1) => ({
  value: { data: [bytes.toString('base64'), 'base64'], owner, lamports },
});
function clock(secondsAgo: number) {
  const bytes = Buffer.alloc(40);
  bytes.writeBigInt64LE(BigInt(Math.floor(Date.now() / 1000) - secondsAgo), 32);
  return account(bytes, 'Sysvar1111111111111111111111111111111111111');
}
function tree(inserted: bigint, queued: bigint) {
  const bytes = Buffer.alloc(112);
  bytes[0] = 2;
  bytes.writeBigUInt64LE(inserted, 40);
  bytes.writeBigUInt64LE(queued, 48);
  return account(bytes);
}

type Account = ReturnType<typeof account> | { value: null };

/** Nodes that give `accounts` by address, and a relayer that says `health`. */
function net(accounts: Record<string, Account | undefined>, health: unknown = {}) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    asked.push(url);
    if (url.startsWith(settings.relayer)) return Promise.resolve(Response.json(health));
    const { params } = JSON.parse(init?.body as string) as { params: [string] };
    const result = accounts[params[0]];
    if (!result || url === accounts.silent?.value?.owner)
      return Promise.reject(new Error('silent'));
    return Promise.resolve(Response.json({ jsonrpc: '2.0', id: 1, result }));
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

describe('Solana on the status page', () => {
  it('is left out until there is a pool', () => {
    expect(solanaParts({ ...settings, tree: '' })).toEqual({ seen: [], unseen: [] });
    if (SOLANA.tree === '') expect(CHECKED.filter(({ id }) => id.startsWith('solana'))).toEqual([]);
  });

  it('is up on its first node while that follows the chain', async () => {
    const asked = net({ [CLOCK]: clock(20) });
    expect(await check('solana')).toBe('up');
    expect(asked).toEqual(['https://one.example']);
  });

  it('is down when the nodes stand still', async () => {
    net({ [CLOCK]: clock(400) });
    expect(await check('solana')).toBe('down');
  });

  it('is on backup when the first node is silent', async () => {
    net({ [CLOCK]: clock(20), silent: account(Buffer.alloc(0), 'https://one.example') });
    expect(await check('solana')).toBe('backup');
  });

  it('asks the nodes the app asks, in its order', () => {
    const app = readFileSync('../web/src/lib/solanaChain.ts', 'utf8');
    const order = SOLANA.nodes.map((node) => app.indexOf(node));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe('what only the owner hears of', () => {
  it('names more than half a queue of waiting notes, since swaps stop there', async () => {
    net({ tree: tree(100n, 612n) });
    expect(await check('solana-tree')).toBe('up');
    net({ tree: tree(100n, 613n) });
    expect(await check('solana-tree')).toBe('down');
  });

  it('makes no claim about the tree when no node has it', async () => {
    net({ tree: { value: null } });
    expect(await check('solana-tree')).toBeNull();
    net({ tree: account(Buffer.alloc(112), 'somebody') });
    expect(await check('solana-tree')).toBeNull();
    net({});
    expect(await check('solana-tree')).toBeNull();
  });

  it('is the relayer when it takes nothing on', async () => {
    net({}, { ready: true });
    expect(await check('solana-relayer')).toBe('up');
    net({}, { ready: false });
    expect(await check('solana-relayer')).toBe('down');
    net({}, { ready: true, paused: true });
    expect(await check('solana-relayer')).toBe('down');
  });

  it('is a wallet that runs low, while there is still time to fill it', async () => {
    const holds = (relayer: number, keeper: number) =>
      net({
        'relayer-wallet': account(Buffer.alloc(0), 'system', relayer),
        'keeper-wallet': account(Buffer.alloc(0), 'system', keeper),
      });
    holds(100_000_000, 10_000_000);
    expect(await check('solana-relayer-wallet')).toBe('up');
    expect(await check('solana-keeper-wallet')).toBe('up');
    holds(99_999_999, 9_999_999);
    expect(await check('solana-relayer-wallet')).toBe('down');
    expect(await check('solana-keeper-wallet')).toBe('down');
    net({ 'keeper-wallet': { value: null } });
    expect(await check('solana-keeper-wallet')).toBe('down');
    net({});
    expect(await check('solana-keeper-wallet')).toBeNull();
  });
});
