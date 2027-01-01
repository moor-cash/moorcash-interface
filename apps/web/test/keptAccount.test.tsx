import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const now = vi.hoisted(() => ({
  session: {},
  read: vi.fn<(me: string) => Promise<object>>(),
}));
vi.mock('../src/lib/session', () => ({ useSession: () => now.session }));
vi.mock('../src/lib/onchain', async (original) => ({
  ...(await original<object>()),
  rpcFor: () => Promise.resolve('https://node.test'),
}));
vi.mock('../src/lib/relayers', async (original) => ({
  ...(await original<object>()),
  RELAYER_REGISTRY: { chain: 'robinhood' },
  readRegistry: () => Promise.resolve({}),
  readRelayerAccount: (_: unknown, __: string, me: string) => now.read(me),
}));
vi.mock('../src/lib/governance', async (original) => ({
  ...(await original<object>()),
  GOVERNANCE: { chain: 'robinhood' },
  govRpc: () => Promise.resolve('https://node.test'),
  readGovernance: () => Promise.resolve({ kind: 'live', proposals: [] }),
  readAccount: (_: unknown, __: string, me: string) => now.read(me),
}));

import { useRelayers } from '../src/relayers/useRelayers';
import { useGovernance } from '../src/vote/useGovernance';

const first = '0x00000000000000000000000000000000000000A1';
const second = '0x00000000000000000000000000000000000000A2';
const noNode = () => Promise.reject(new Error('No node answered.'));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  now.session = { evmAddress: first, walletProvider: null, settings: { rpc: '' } };
  now.read.mockReset().mockImplementation((me) => Promise.resolve({ of: me }));
});
afterEach(() => vi.useRealTimers());

// Both pages have a form over them that goes away with the account, in the middle of typing or of a transaction.
describe.each([
  ['a relayer', useRelayers],
  ['a voter', useGovernance],
])('the figures of %s', (_, useFigures) => {
  it('stay on screen when a later read fails', async () => {
    const { result } = renderHook(() => useFigures());
    await wait(0);
    expect(result.current.account).toEqual({ of: first });
    now.read.mockImplementation(noNode);
    await wait(31_000);
    expect(result.current.account).toEqual({ of: first });
  });

  it('come within seconds when the first read fails', async () => {
    now.read.mockImplementationOnce(noNode);
    const { result } = renderHook(() => useFigures());
    await wait(0);
    await wait(3_000);
    expect(result.current.account).toEqual({ of: first });
  });

  it('are never those of the wallet before', async () => {
    const { result, rerender } = renderHook(() => useFigures());
    await wait(0);
    now.read.mockImplementation(noNode);
    now.session = { ...now.session, evmAddress: second };
    rerender();
    expect(result.current.account).toBeNull();
    await wait(5_000);
    expect(result.current.account).toBeNull();
  });
});
