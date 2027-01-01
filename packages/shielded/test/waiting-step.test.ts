import { describe, expect, it } from 'vitest';

import { RelayError, leaveStep, stepState } from '../src';

const RELAYER = { url: 'https://relay.example/moor/' };
const HASH = `0x${'ab'.repeat(32)}`;
const step = {
  chainId: 8453,
  run: { contract: `0x${'ac'.repeat(20)}`, data: '0x1234' },
  waitsFor: { job: '5f0c', token: `0x${'dc'.repeat(20)}`, amount: 78_708_647n },
} as const;

const answering = (status: number, json: unknown) => {
  const asked: { url: string; body: unknown }[] = [];
  const fetch: typeof globalThis.fetch = (url, init) => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    asked.push({ url: url as string, body });
    return Promise.resolve(Response.json(json, { status }));
  };
  return { asked, options: { fetch } };
};

describe('a step that waits with a relayer for its money', () => {
  it('is handed over with what it waits for', async () => {
    const { asked, options } = answering(200, { id: '77aa', status: 'waiting' });
    expect(await leaveStep(RELAYER, step, options)).toBe('77aa');
    expect(asked).toEqual([
      {
        url: 'https://relay.example/moor/v1/relay',
        body: { ...step, waitsFor: { ...step.waitsFor, amount: '78708647' } },
      },
    ]);
  });

  it('is not with a relayer that says no, or that knows nothing of waiting', async () => {
    const no = answering(422, { error: { code: 'unsupported_transaction', message: 'no' } });
    await expect(leaveStep(RELAYER, step, no.options)).rejects.toBeInstanceOf(RelayError);
    const old = answering(200, { id: '77aa', txHash: HASH });
    await expect(leaveStep(RELAYER, step, old.options)).rejects.toBeInstanceOf(RelayError);
  });

  it('says what became of it', async () => {
    const waits = answering(200, { id: '77aa', status: 'waiting' });
    expect(await stepState(RELAYER, '77aa', waits.options)).toEqual({ status: 'waiting' });
    expect(waits.asked[0]!.url).toBe('https://relay.example/moor/v1/status/77aa');
    const ran = answering(200, { id: '77aa', status: 'confirmed', txHash: HASH });
    expect(await stepState(RELAYER, '77aa', ran.options)).toEqual({
      ...{ status: 'confirmed', txHash: HASH },
    });
  });
});
