import {
  decodeFunctionData,
  encodeFunctionResult,
  pad,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { afterEach, expect, it, vi } from 'vitest';

const governance: Address = '0x00000000000000000000000000000000000000a1';
const pool: Address = '0x00000000000000000000000000000000000000b1';
const router: Address = '0x00000000000000000000000000000000000000b2';
const code: Address = '0x00000000000000000000000000000000000000C1';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('names the code a contract runs before voting opens, and only calls it unknown when it cannot be read', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_MOOR_PROVING_URL', '/proving');
  vi.stubEnv('VITE_MOOR_POOL_ROBINHOOD', pool);
  vi.stubEnv('VITE_MOOR_POOL_ROBINHOOD_BLOCK', '100');
  vi.stubEnv('VITE_MOOR_RELAY_ROUTER_ROBINHOOD', router);
  vi.stubEnv('VITE_MOOR_SWAP_ADAPTER_ROBINHOOD', '');
  vi.stubEnv('VITE_MOOR_RESERVE_BEACON_ROBINHOOD', '');
  vi.stubEnv('VITE_MOOR_REGISTRY', '');
  const { moorGovernanceAbi, readGovernance } = await import('../src/lib/governance');
  const { draftGov, pendingOf } = await import('../src/vote/pending');

  const call = (data: Hex): Hex => {
    const { functionName } = decodeFunctionData({ abi: moorGovernanceAbi, data });
    const answers: Record<string, unknown> = {
      token: zeroAddress,
      parameters: {
        proposalThresholdBps: 10,
        quorumBps: 1000,
        votingPeriod: 432_000,
        timelockDelay: 432_000,
      },
      proposalCount: 0n,
      EXECUTION_WINDOW: 604_800n,
      MAX_ACTIONS: 10n,
    };
    return encodeFunctionResult({
      abi: moorGovernanceAbi,
      functionName,
      result: answers[functionName] as never,
    });
  };
  type Question = { id: number; method: string; params: [{ data: Hex } & string] };
  const answer = ({ id, method, params: [first] }: Question) => {
    if (method === 'eth_call') return { id, jsonrpc: '2.0', result: call(first.data) };
    if (method === 'eth_getStorageAt' && first.toLowerCase() === pool)
      return { id, jsonrpc: '2.0', result: pad(code) };
    return { id, jsonrpc: '2.0', error: { code: -32601, message: 'not here' } };
  };
  vi.stubGlobal('fetch', (_: unknown, init: { body: string }) => {
    const asked = JSON.parse(init.body) as Question | Question[];
    return Promise.resolve(Response.json(Array.isArray(asked) ? asked.map(answer) : answer(asked)));
  });

  const status = await readGovernance(
    { chain: 'robinhood', address: governance, fromBlock: 0n, pageSize: 1n, multicall: false },
    'https://node.example',
  );
  if (status.kind !== 'noToken') throw new Error(status.kind);
  const targets = draftGov(pendingOf(status)).targets;
  expect(targets.map((t) => [t.kind, t.implementation])).toEqual([
    ['pool', code],
    ['router', null],
  ]);
});
