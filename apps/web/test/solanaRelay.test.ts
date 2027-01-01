import { fromBase58, SYSTEM_PROGRAM } from '@moor/shielded/solana';
import { bytesToHex, zeroAddress } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { refusalText } from '../src/private/solanaErrors';
import { parseTerms, solanaRelay, SolanaRelayError } from '../src/private/solanaRelay';

const POOL = '7xDFzvdtEFAxepHToWKJjTaXwk2kZYFh4sjUsVkaQisS';
const RELAYER = 'B7b7k3RZHtMWHUj3jDD87srQD7ae8HnnhZa4DkYBUTUt';
const USDC = 'A5wEEs5abyGcnpiwL43y1VVKG8GsoitgNjSrKeAxMP2s';
const pool = fromBase58(POOL);
const said = {
  version: 1,
  chainId: 104,
  pool: POOL,
  relayer: RELAYER,
  fees: {
    '11111111111111111111111111111111': {
      ...{ transaction: '2500464', tokenAccount: '1786128' },
      vault: '3483648',
    },
    [USDC]: { transaction: '375070', tokenAccount: '267920', vault: '522547' },
  },
};

describe('what a relayer on Solana asks', () => {
  it('names SOL as the rest of the app does', () => {
    const { relayer, fees } = parseTerms(said, pool, 104);
    expect(relayer).toBe(fromBase58(RELAYER));
    expect(fees.get(zeroAddress)).toEqual({
      transaction: 2_500_464n,
      tokenAccount: 1_786_128n,
      vault: 3_483_648n,
    });
    expect(fees.has(SYSTEM_PROGRAM)).toBe(false);
    expect(fees.get(fromBase58(USDC))?.transaction).toBe(375_070n);
  });

  it('names its price for the transactions of one-time keys, and is used without one', () => {
    const sponsor = { perSol: { [USDC]: '72270000' }, priorityFee: '14000' };
    const terms = parseTerms({ ...said, sponsor }, pool, 104).sponsor!;
    expect(terms.perSol.get(fromBase58(USDC))).toBe(72_270_000n);
    expect(terms.priorityFee).toBe(14_000n);
    expect(parseTerms(said, pool, 104).sponsor).toBeNull();
    const strange = { perSol: { [USDC]: 'free' }, priorityFee: '14000' };
    expect(parseTerms({ ...said, sponsor: strange }, pool, 104).sponsor).toBeNull();
  });

  it.each([
    ['another network', { ...said, chainId: 101 }],
    ['another pool', { ...said, pool: RELAYER }],
    ['no fees', { ...said, fees: undefined }],
    ['a fee that is no amount', { ...said, fees: { [USDC]: { transaction: '-1' } } }],
    [
      'no word on what a token new to the pool costs',
      { ...said, fees: { [USDC]: { transaction: '1', tokenAccount: '1' } } },
    ],
    ['a page of another site', '<html>'],
  ])('is not used with %s', (_, answer) => {
    expect(() => parseTerms(answer, pool, 104)).toThrow();
  });
});

describe('talking to a relayer on Solana', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answers = (body: unknown, status = 200) => {
    const asked = vi.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(new Response(JSON.stringify(body), { status })),
    );
    vi.stubGlobal('fetch', asked);
    return asked;
  };
  const relay = solanaRelay('https://relay.example', pool, 104);

  it('passes on why it refused', async () => {
    answers({ error: { code: 'simulation_failed', message: 'refused', reason: '54' } }, 422);
    const refused = await relay.send('0x01').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(SolanaRelayError);
    expect(refused).toMatchObject({ code: 'simulation_failed', reason: '54' });
  });

  it('knows a payment nobody can say the end of from one that was refused', async () => {
    const id = 'a'.repeat(32);
    answers({ id, status: 'unknown', error: { code: 'unavailable', message: 'no node' } });
    expect(await relay.send('0x01')).toEqual({ id, status: 'unknown' });
  });

  it.each([
    ['token_account', 'account for this token'],
    ['rent', 'larger amount'],
    ['balance', 'Solana wallet'],
    ['fee_token', 'Try again'],
  ])('says what the matter is when that is %j', async (reason, words) => {
    answers({ error: { code: 'simulation_failed', message: '…', reason } }, 422);
    const refused = await relay.send('0x01').catch((e: unknown) => e as SolanaRelayError);
    expect(refused).toMatchObject({ reason });
    expect(refusalText(reason)).toContain(words);
  });

  it.each(['constructor', '__proto__', 'something_new', '54.5', '<b>'])(
    'has nothing of its own to say about %j',
    (reason) => expect(refusalText(reason)).toBeUndefined(),
  );

  it('has a one-time key’s transaction paid, and hears what fee it would have taken', async () => {
    const id = 'b'.repeat(32);
    const asked = answers({ id, status: 'sending' });
    expect(await relay.sponsor(Uint8Array.of(1, 2, 255))).toEqual({ id, status: 'sending' });
    const [url, init] = asked.mock.calls[0]!;
    expect(url).toBe('https://relay.example/v1/solana/sponsor');
    expect(JSON.parse(init!.body as string)).toEqual({ transaction: 'AQL/' });

    answers({ error: { code: 'fee_too_low', message: 'more', requiredFee: '1750' } }, 422);
    const refused = await relay.sponsor(Uint8Array.of(1)).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'fee_too_low', requiredFee: 1_750n });
  });

  it('borrows a nonce for a swap and leaves a transaction that waits for its money', async () => {
    const [nonce, job] = ['9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin', '5f0c'];
    let asked = answers({ nonce, value: USDC });
    const lent = await relay.lend({ from: 8453, job });
    expect(asked.mock.calls[0]![0]).toBe('https://relay.example/v1/solana/nonce');
    expect(JSON.parse(asked.mock.calls[0]![1]!.body as string)).toEqual({ from: 8453, job });
    expect(lent.nonce).toBe(fromBase58(nonce));
    expect(bytesToHex(lent.value)).toBe(fromBase58(USDC));

    const id = 'c'.repeat(32);
    asked = answers({ id, status: 'waiting' });
    const waitsFor = { account: fromBase58(RELAYER), amount: 50n };
    expect(await relay.keep(Uint8Array.of(1, 2, 255), lent.nonce, waitsFor)).toBe(id);
    expect(JSON.parse(asked.mock.calls[0]![1]!.body as string)).toEqual({
      ...{ transaction: 'AQL/', nonce, waitsFor: { account: RELAYER, amount: '50' } },
    });
    expect(await relay.job(id)).toEqual({ id, status: 'waiting' });

    answers({ nonce: 'nothing' });
    await expect(relay.lend({ job })).rejects.toThrow();
  });

  it('says nothing about who asks', async () => {
    const asked = answers(said);
    await relay.terms();
    expect(asked).toHaveBeenCalledWith(
      'https://relay.example/v1/solana',
      expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }),
    );
  });

  it('takes no answer that is not about a transaction', async () => {
    answers({ id: '../x', status: 'landed' });
    await expect(relay.send('0x01')).rejects.toThrow();
  });
});

describe('the history a relayer has ready', () => {
  const SIGNATURE = '5'.repeat(88);
  const entry = (leaf: number) => ({
    ...{ leaf, slot: 100 + leaf, signature: SIGNATURE, time: 1_700_000_000 },
    data: btoa(String.fromCharCode(leaf % 256, 7)),
  });
  /** A pool of `leaves` notes, five to a transaction, told ten transactions at a time. */
  const serve = (leaves: number, change: (page: unknown) => unknown = (page) => page) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url.split('/v1/solana')[1]!);
      const from = Number(new URL(url).searchParams.get('from'));
      const all = Array.from({ length: leaves / 5 }, (_, i) => entry(5 * i));
      const records = all.filter((r) => r.leaf >= from).slice(0, 10);
      const next = (records.at(-1)?.leaf ?? leaves) + 5;
      return Promise.resolve(Response.json(change({ records, next: next < leaves ? next : null })));
    });
    return asked;
  };
  const relay = solanaRelay('http://relayer.test', pool, 104);

  it('is not asked for the little a node tells as fast', async () => {
    const asked = serve(120);
    expect(await relay.history(75, 120)).toEqual([]);
    expect(asked).toEqual([]);
    expect(await relay.history(75, 120, true)).toHaveLength(9);
  });

  it('is read page by page', async () => {
    const asked = serve(120);
    const records = await relay.history(0, 120);
    expect(asked).toEqual(['/history?from=0', '/history?from=50', '/history?from=100']);
    expect(records).toHaveLength(24);
    expect(records[1]).toEqual({
      ...{ slot: 105, signature: SIGNATURE, time: 1_700_000_000 },
      data: Uint8Array.of(5, 7),
    });
  });

  it('is asked for from a round place, which does not say how far this visitor had read', async () => {
    const asked = serve(1_200);
    const records = await relay.history(1_105, 1_200);
    expect(asked[0]).toBe('/history?from=1000');
    expect(records.map((r) => r.slot)).toEqual(Array.from({ length: 19 }, (_, i) => 1_205 + 5 * i));
  });

  it('ends where the pool does, however much a relayer goes on telling', async () => {
    const asked = serve(100_000);
    expect(await relay.history(0, 60)).toHaveLength(12);
    expect(asked).toHaveLength(2);
    const stuck = serve(120, (page) => ({ ...(page as object), next: 0 }));
    expect(await relay.history(0, 120)).toHaveLength(10);
    expect(stuck).toHaveLength(1);
  });

  it('is of use as far as it came when a later page fails', async () => {
    let pages = 0;
    serve(120, (page) => (++pages < 3 ? page : { error: { code: 'rate_limited' } }));
    expect(await relay.history(0, 120)).toHaveLength(20);
  });

  it.each([
    ['no list', () => ({ next: null })],
    ['no data', () => ({ records: [{ ...entry(0), data: 7 }], next: null })],
    ['data that is no base64', () => ({ records: [{ ...entry(0), data: '%%' }], next: null })],
    ['a slot that is no number', () => ({ records: [{ ...entry(0), slot: '1' }], next: null })],
    [
      'a signature that is none',
      () => ({ records: [{ ...entry(0), signature: 'x' }], next: null }),
    ],
  ])('is not used when it has %s', async (_, page) => {
    serve(60, page);
    await expect(relay.history(0, 60)).rejects.toThrow();
  });
});
