import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeAggregate3, decodeAggregate3, hexWord } from '../src/lib/onchain';
import {
  decodeAddresses,
  decodeRelayerInfo,
  feeUrl,
  firstRelayer,
  offeredFees,
  fetchHealth,
  parseFees,
  parseHealth,
  setRelayerAside,
} from '../src/lib/registry';

const token = '0x' + 'a'.repeat(40);

describe('relayer fee documents', () => {
  it('reads a well-formed document', () => {
    const doc = parseFees(
      JSON.stringify({ version: 1, fees: { '4663': { [token]: '3000000000000000' } } }),
    );
    expect(doc).toEqual({ '4663': { [token]: 3_000_000_000_000_000n } });
  });

  it('refuses anything off: wrong version, bad numbers, mixed-case addresses', () => {
    expect(parseFees(JSON.stringify({ version: 2, fees: {} }))).toBeNull();
    expect(parseFees(JSON.stringify({ version: 1, fees: { '1': { [token]: '-1' } } }))).toBeNull();
    expect(parseFees(JSON.stringify({ version: 1, fees: { '1': { [token]: 5 } } }))).toBeNull();
    expect(
      parseFees(JSON.stringify({ version: 1, fees: { '1': { ['0x' + 'A'.repeat(40)]: '1' } } })),
    ).toBeNull();
    expect(parseFees(JSON.stringify({ version: 1, fees: { '01': {} } }))).toBeNull();
    expect(parseFees('not json')).toBeNull();
  });

  it('builds the fee URL over https only, without credentials or query', () => {
    expect(feeUrl('https://relay.example/api/?x=1#y')).toBe('https://relay.example/api/fees');
    expect(feeUrl('http://relay.example')).toBeNull();
    expect(feeUrl('https://user:pw@relay.example')).toBeNull();
    expect(feeUrl('http://127.0.0.1:9000', true)).toBe('http://127.0.0.1:9000/fees');
  });
});

describe("Moor's own relayer before the registry", () => {
  const url = 'https://relay.example';

  it('is offered while no registry is set, with no stake', () => {
    expect(firstRelayer(null, ` ${token} `, ` ${url} `)).toEqual({
      address: token,
      url,
      staked: 0n,
    });
  });

  it('gives way to the registry, which lists it with the others', () => {
    expect(firstRelayer(token, token, url)).toBeNull();
  });

  it('needs both an address and a URL', () => {
    expect(firstRelayer(null, token, '')).toBeNull();
    expect(firstRelayer(null, token, undefined)).toBeNull();
    expect(firstRelayer(null, 'relay', url)).toBeNull();
  });
});

describe('what a relayer says of itself', () => {
  const answer = (chain: object, more: object = {}) =>
    JSON.stringify({
      status: 'ok',
      chains: [{ chainId: 4663, fee: '58', ready: true, ...chain }],
      ...more,
    });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is ready only while the chain is and nobody has paused it', () => {
    expect(parseHealth(answer({}), 4663)).toMatchObject({ ready: true, fee: 58n });
    expect(parseHealth(answer({ ready: false }), 4663)).toMatchObject({ ready: false, fee: 58n });
    expect(parseHealth(answer({}, { paused: true }), 4663)).toMatchObject({ ready: false });
  });

  it('names the address it sends from, or none when it is no address', () => {
    const relayer = '0x1272bDa450aab2b9c333d90E190A21D63DCDb989';
    expect(parseHealth(answer({}, { relayer }), 4663)?.relayer).toBe(relayer.toLowerCase());
    expect(parseHealth(answer({}, { relayer: 'relay' }), 4663)?.relayer).toBeNull();
    expect(parseHealth(answer({}), 4663)?.relayer).toBeNull();
  });

  it('counts as no answer without the chain, or with a fee that is no amount', () => {
    expect(parseHealth(answer({}), 1)).toBeNull();
    expect(parseHealth(answer({ fee: '0.1' }), 4663)).toBeNull();
    expect(parseHealth(answer({ fee: 58 }), 4663)).toBeNull();
    expect(parseHealth('{"chains":null}', 4663)).toBeNull();
    expect(parseHealth('<html>', 4663)).toBeNull();
  });

  it('is asked at /health over https only, without cookies', async () => {
    const ask = vi.fn(() => Promise.resolve(new Response(answer({}))));
    vi.stubGlobal('fetch', ask);
    expect(await fetchHealth('https://relay.example', 4663)).toMatchObject({ ready: true });
    expect(ask).toHaveBeenCalledWith(
      'https://relay.example/health',
      expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }),
    );
    expect(await fetchHealth('http://relay.example', 4663)).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('a relayer that answers but cannot send', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is not offered for the time given, then is again', async () => {
    vi.useFakeTimers();
    const body = JSON.stringify({ version: 1, fees: { '4663': { [token]: '1' } } });
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(body)));
    const relayer = { address: `0x${'C'.repeat(40)}`, url: 'https://relay.example' };
    const other = { ...relayer, address: `0x${'d'.repeat(40)}` };
    expect(await offeredFees(relayer)).not.toBeNull();

    setRelayerAside(relayer.address.toLowerCase(), 60);
    expect(await offeredFees(relayer)).toBeNull();
    expect(await offeredFees(other)).not.toBeNull();

    vi.advanceTimersByTime(60_000);
    expect(await offeredFees(relayer)).not.toBeNull();
  });
});

describe('registry ABI decoding', () => {
  it('decodes an address array', () => {
    const a = '1'.repeat(40);
    const b = '2'.repeat(40);
    const hex = '0x' + hexWord(32) + hexWord(2) + hexWord(a) + hexWord(b);
    expect(decodeAddresses(hex)).toEqual([`0x${a}`, `0x${b}`]);
  });

  it('decodes relayer info and rejects a URL with spaces', () => {
    const encode = (url: string) => {
      const bytes = [...url].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
      return (
        '0x' +
        hexWord(32) +
        hexWord(5 * 32) +
        hexWord(500) +
        hexWord(0) +
        hexWord(0) +
        hexWord(1) +
        hexWord(url.length) +
        bytes.padEnd(Math.ceil(bytes.length / 64) * 64, '0')
      );
    };
    expect(decodeRelayerInfo(encode('https://relay.example'))).toEqual({
      url: 'https://relay.example',
      staked: 500n,
      pending: 0n,
      unlockAt: 0n,
      registered: true,
    });
    expect(() => decodeRelayerInfo(encode('https://bad url'))).toThrow();
  });
});

describe('Multicall3 aggregate3', () => {
  it('decodes results, with a failed call as null', () => {
    const calls = [{ target: token, data: '70a08231' + hexWord(token) }];
    expect(encodeAggregate3(calls).startsWith('0x82ad56cb')).toBe(true);
    // (bool, bytes)[] with one success returning 32 bytes and one failure.
    const ok = hexWord(1) + hexWord(64) + hexWord(32) + hexWord(7);
    const failed = hexWord(0) + hexWord(64) + hexWord(0);
    const body = hexWord(32) + hexWord(2) + hexWord(64) + hexWord(64 + ok.length / 2) + ok + failed;
    expect(decodeAggregate3('0x' + body)).toEqual(['0x' + hexWord(7), null]);
  });
});
