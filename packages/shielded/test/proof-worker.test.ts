import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CircuitInput } from '@moor/circuits';

import { serveProver } from '../src/proof-worker';
import type { ProveFn } from '../src/proof-worker';
import { workerProver } from '../src/index';
import type {
  CancelRequest,
  LoadRequest,
  ProveStage,
  ProverRequest,
  ProverResponse,
  ProverWorker,
  SplitFile,
} from '../src/index';

/** A worker and its scope wired together in one thread, with structured-clone hops and transfer lists recorded. */
function pair(prove: ProveFn, fetchFile: typeof fetch) {
  const toWorker: ((e: { data: ProverRequest | LoadRequest | CancelRequest }) => void)[] = [];
  const toPage: ((e: { data: ProverResponse }) => void)[] = [];
  const transfers: Transferable[][] = [];
  let terminated = false;
  serveProver(
    {
      addEventListener: (_type, listener) => toWorker.push(listener),
      postMessage: (message) => {
        const data = structuredClone(message);
        setTimeout(() => toPage.forEach((l) => l({ data })));
      },
    },
    { prove, fetch: fetchFile },
  );
  const worker: ProverWorker = {
    postMessage(message, transfer) {
      transfers.push(transfer);
      const data = structuredClone(message, { transfer });
      setTimeout(() => toWorker.forEach((l) => l({ data })));
    },
    addEventListener(type: 'message' | 'error', listener: never) {
      if (type === 'message') toPage.push(listener);
    },
    terminate: () => (terminated = true),
  };
  return { worker, transfers, terminated: () => terminated };
}

const input = { root: 5n, extDataHash: 9n } as unknown as CircuitInput;
const proof = { pi_a: ['1'], pi_b: [['2']], pi_c: ['3'], protocol: 'groth16', curve: 'bls12381' };

describe('workerProver', () => {
  it('proves in the worker with progress, fetching each file once for every later proof', async () => {
    const fetched: string[] = [];
    const seen: { input: Record<string, unknown>; wasm: number; zkey: number }[] = [];
    const prove: ProveFn = (given, wasm, zkey, { stage }) => {
      seen.push({ input: given, wasm: wasm.length, zkey: zkey.length });
      stage('witness');
      stage('proving');
      return Promise.resolve({ proof, publicSignals: ['11', '12'] });
    };
    const fetchFile = ((url: string) => {
      fetched.push(url);
      return Promise.resolve(new Response(new Uint8Array(url.endsWith('.zkey') ? 7 : 3)));
    }) as typeof fetch;
    const { worker } = pair(prove, fetchFile);
    const stages: ProveStage[] = [];
    const prover = workerProver({
      worker,
      wasm: '/c.wasm',
      zkey: '/c.zkey',
      onProgress: (s) => stages.push(s),
    });

    const [first, second] = await Promise.all([prover.prove(input), prover.prove(input)]);
    expect(first).toEqual({ proof, publicSignals: [11n, 12n] });
    expect(second.publicSignals).toEqual([11n, 12n]);
    expect(fetched).toEqual(['/c.wasm', '/c.zkey']);
    expect(seen).toEqual([
      { input: { root: '5', extDataHash: '9' }, wasm: 3, zkey: 7 },
      { input: { root: '5', extDataHash: '9' }, wasm: 3, zkey: 7 },
    ]);
    expect(stages).toEqual(['loading', 'witness', 'proving', 'loading', 'witness', 'proving']);
  });

  it('stops a proof nobody waits for, so the next one starts', async () => {
    const begun: string[] = [];
    const prove: ProveFn = async ({ root }, _wasm, _zkey, { checkWanted }) => {
      begun.push(String(root));
      // Only a cancelled proof ends here: the test would time out if the worker finished it first.
      while (root === '1') {
        await new Promise((resolve) => setTimeout(resolve, 5));
        checkWanted();
      }
      return { proof, publicSignals: [String(root)] };
    };
    const { worker } = pair(prove, () => Promise.resolve(new Response(new Uint8Array(1))));
    const stages: ProveStage[] = [];
    const prover = workerProver({
      worker,
      wasm: '/c.wasm',
      zkey: '/c.zkey',
      onProgress: (s) => stages.push(s),
    });
    const of = (root: bigint) => ({ root }) as unknown as CircuitInput;
    const [running, queued] = [new AbortController(), new AbortController()];
    const first = prover.prove(of(1n), running);
    const second = prover.prove(of(2n), queued);
    const third = prover.prove(of(3n));
    await vi.waitFor(() => expect(begun).toEqual(['1']));
    queued.abort();
    running.abort();
    await expect(first).rejects.toThrow(/abort/i);
    await expect(second).rejects.toThrow(/abort/i);
    expect((await third).publicSignals).toEqual([3n]);
    expect(begun).toEqual(['1', '3']);
    await expect(prover.prove(of(4n), running)).rejects.toThrow(/abort/i);
  });

  it('fetches the files ahead of a proof when asked, once, and again after a failure', async () => {
    const fetched: string[] = [];
    let offline = true;
    const fetchFile = ((url: string) => {
      fetched.push(url);
      return offline
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(new Response(new Uint8Array(3)));
    }) as typeof fetch;
    const { worker } = pair(() => Promise.resolve({ proof, publicSignals: [] }), fetchFile);
    const prover = workerProver({ worker, wasm: '/c.wasm', zkey: '/c.zkey' });
    const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

    prover.load();
    prover.load();
    await settled();
    expect(fetched).toEqual(['/c.wasm', '/c.zkey']);

    offline = false;
    await prover.prove(input);
    expect(fetched).toEqual(['/c.wasm', '/c.zkey', '/c.wasm', '/c.zkey']);
    await prover.prove(input);
    expect(fetched).toHaveLength(4);
  });

  it('proves without fetching again once the files were loaded ahead', async () => {
    const fetched: string[] = [];
    const fetchFile = ((url: string) => {
      fetched.push(url);
      return Promise.resolve(new Response(new Uint8Array(3)));
    }) as typeof fetch;
    const { worker } = pair(() => Promise.resolve({ proof, publicSignals: [] }), fetchFile);
    const prover = workerProver({ worker, wasm: '/c.wasm', zkey: '/c.zkey' });
    prover.load();
    await prover.prove(input);
    expect(fetched).toEqual(['/c.wasm', '/c.zkey']);
  });

  it('transfers bytes once and names them by key afterwards, leaving the caller its copy', async () => {
    const sizes: number[] = [];
    const prove: ProveFn = (_input, wasm, zkey) => {
      sizes.push(wasm.length + zkey.length);
      return Promise.resolve({ proof, publicSignals: [] });
    };
    const { worker, transfers } = pair(prove, () => Promise.reject(new Error('no fetch')));
    const wasm = new Uint8Array(4);
    const zkey = new Uint8Array(6);
    const prover = workerProver({ worker, wasm, zkey });
    await prover.prove(input);
    await prover.prove(input);
    expect(sizes).toEqual([10, 10]);
    expect(transfers.map((t) => t.length)).toEqual([2, 0]);
    expect(wasm.byteLength).toBe(4);
  });

  describe('with files served in parts', () => {
    const file = new Uint8Array([1, 2, 3, 4, 5]);
    const split = {
      parts: ['/z.0', '/z.1'],
      partSize: 3,
      size: 5,
      sha256: createHash('sha256').update(file).digest('hex'),
    };
    const good: Record<string, Uint8Array<ArrayBuffer>> = {
      '/z.0': file.slice(0, 3),
      '/z.1': file.slice(3),
    };

    /** Proves once with the split file as both circuit files, `serve` answering each request. */
    const run = (
      serve: (url: string, reload: boolean) => BodyInit | Promise<BodyInit>,
      file: SplitFile = split,
    ) => {
      const got: number[][] = [];
      const asked: string[] = [];
      const { worker } = pair(
        (_input, wasm) => {
          got.push([...wasm]);
          return Promise.resolve({ proof, publicSignals: [] });
        },
        (async (url: string, init?: RequestInit) => {
          const reload = init?.cache === 'reload';
          asked.push(reload ? `${url} reload` : url);
          return new Response(await serve(url, reload));
        }) as typeof fetch,
      );
      const prover = workerProver({ worker, wasm: file, zkey: file });
      return { prover, got, asked };
    };

    it('joins them in order and fetches them once', async () => {
      const { prover, got, asked } = run((url) => good[url]!);
      await prover.prove(input);
      await prover.prove(input);
      expect(got).toEqual([
        [1, 2, 3, 4, 5],
        [1, 2, 3, 4, 5],
      ]);
      expect(asked).toEqual(['/z.0', '/z.1']);
    });

    it('fetches all the parts at the same time', async () => {
      let answerFirst = () => {};
      const first = new Promise<void>((resolve) => (answerFirst = resolve));
      const { prover, got, asked } = run(async (url) => {
        if (url === '/z.0') await first;
        else answerFirst();
        return good[url]!;
      });
      await prover.prove(input);
      expect(got).toEqual([[1, 2, 3, 4, 5]]);
      expect(asked).toEqual(['/z.0', '/z.1']);
    });

    it('fetches every part past the cache when together they are another file', async () => {
      const { prover, got, asked } = run((url, reload) =>
        url === '/z.1' && !reload ? new Uint8Array([4, 6]) : good[url]!,
      );
      await prover.prove(input);
      expect(got).toEqual([[1, 2, 3, 4, 5]]);
      expect(asked).toEqual(['/z.0', '/z.1', '/z.0 reload', '/z.1 reload']);
    });

    it('fetches only a broken part again, past the cache', async () => {
      const { prover, got, asked } = run((url, reload) =>
        url === '/z.1' && !reload ? new Uint8Array([9]) : good[url]!,
      );
      await prover.prove(input);
      expect(got).toEqual([[1, 2, 3, 4, 5]]);
      expect(asked).toEqual(['/z.0', '/z.1', '/z.1 reload']);
    });

    it('never proves with a file that is not the expected one', async () => {
      for (const bad of [new Uint8Array([4, 6]), new Uint8Array(1), new Uint8Array(9), '<html>']) {
        const { prover, got } = run((url) => (url === '/z.1' ? bad : good[url]!));
        await expect(prover.prove(input)).rejects.toThrow(/did not download correctly/);
        expect(got).toEqual([]);
      }
    });

    describe('that are also there gzipped', () => {
      const both = { ...split, gzipped: ['/z.gz.0', '/z.gz.1'] };
      const zip = (bytes: Uint8Array) => new Uint8Array(gzipSync(bytes));
      const served: Record<string, Uint8Array<ArrayBuffer>> = {
        ...good,
        '/z.gz.0': zip(good['/z.0']!),
        '/z.gz.1': zip(good['/z.1']!),
      };
      afterEach(() => vi.unstubAllGlobals());

      it('fetches only the gzipped parts and unpacks them', async () => {
        const { prover, got, asked } = run((url) => served[url]!, both);
        await prover.prove(input);
        expect(got).toEqual([[1, 2, 3, 4, 5]]);
        expect(asked).toEqual(['/z.gz.0', '/z.gz.1']);
      });

      it('fetches past the cache when a cached part does not unpack', async () => {
        const { prover, got, asked } = run(
          (url, reload) => (url === '/z.gz.0' && !reload ? '<html>' : served[url]!),
          both,
        );
        await prover.prove(input);
        expect(got).toEqual([[1, 2, 3, 4, 5]]);
        expect(asked).toEqual(['/z.gz.0', '/z.gz.1', '/z.gz.0 reload']);
      });

      it('never proves with parts that unpack to another file', async () => {
        for (const bad of [zip(new Uint8Array([4, 6])), zip(new Uint8Array(9)), '<html>']) {
          const { prover, got } = run((url) => (url === '/z.gz.1' ? bad : served[url]!), both);
          await expect(prover.prove(input)).rejects.toThrow(/did not download correctly/);
          expect(got).toEqual([]);
        }
      });

      it('takes the plain parts where the browser cannot unpack', async () => {
        vi.stubGlobal('DecompressionStream', undefined);
        const { prover, got, asked } = run((url) => served[url]!, both);
        await prover.prove(input);
        expect(got).toEqual([[1, 2, 3, 4, 5]]);
        expect(asked).toEqual(['/z.0', '/z.1']);
      });
    });
  });

  it('reports a failed proof as an error and a failed fetch is retried on the next proof', async () => {
    let calls = 0;
    const fetchFile = (() => {
      calls++;
      return Promise.resolve(
        calls <= 2 ? new Response('', { status: 404 }) : new Response(new Uint8Array(1)),
      );
    }) as typeof fetch;
    const prove: ProveFn = (given) =>
      given.root === '13'
        ? Promise.reject(new Error('constraint failed'))
        : Promise.resolve({ proof, publicSignals: [] });
    const { worker, terminated } = pair(prove, fetchFile);
    const prover = workerProver({ worker, wasm: '/w', zkey: '/z' });
    await expect(prover.prove(input)).rejects.toThrow(/could not fetch/);
    await expect(prover.prove({ ...input, root: 13n })).rejects.toThrow('constraint failed');
    prover.terminate();
    expect(terminated()).toBe(true);
    await expect(prover.prove(input)).rejects.toThrow(/stopped/);
  });
});
