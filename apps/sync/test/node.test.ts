import { describe, expect, it } from 'vitest';

import { ask } from '../src/node';
import { TooMuch, Trouble } from '../src/trouble';

const answered = (body: unknown, status = 200) =>
  ask(() => Promise.resolve(Response.json(body, { status })), 'https://node.test/some/path', [
    ['eth_getBlockByNumber', ['latest', false]],
  ]);

describe('a node that fails is named, with what it said in numbers only', () => {
  it.each<[string, unknown, number, string, typeof Trouble]>([
    ['turned away', 'Blocked by <b>us</b>', 403, 'node.test does not answer (403)', Trouble],
    ['asked too much', {}, 413, 'node.test refuses (413)', TooMuch],
    [
      'an error of its own',
      { id: 0, error: { code: -32_005, message: 'limit <b>exceeded</b>' } },
      200,
      'node.test refuses (-32005)',
      TooMuch,
    ],
    ['an error without a code', { id: 0, error: 'no' }, 200, 'node.test refuses', TooMuch],
    ['no result', { id: 0 }, 200, 'node.test does not answer', Trouble],
  ])('%s', async (_, body, status, message, kind) => {
    const failed = await answered(body, status).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(kind);
    expect((failed as Trouble).message).toBe(message);
  });

  it('and its answer is let go, or it would hold up the next node’s', async () => {
    let left = 0;
    const body = () => new ReadableStream({ cancel: () => void left++ });
    for (const status of [403, 413])
      await ask(() => Promise.resolve(new Response(body(), { status })), 'https://node.test', [
        ['eth_getBlockByNumber', ['latest', false]],
      ]).catch(() => undefined);
    expect(left).toBe(2);
  });

  it('too late', async () => {
    const late = () => Promise.reject(new DOMException('late', 'TimeoutError'));
    await expect(
      ask(late, 'https://node.test', [['eth_getBlockByNumber', ['latest', false]]]),
    ).rejects.toThrow('node.test does not answer (in time)');
  });
});
