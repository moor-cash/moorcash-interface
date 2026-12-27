import { readFileSync } from 'node:fs';

import * as snarkjs from 'snarkjs';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { Groth16Team } from '../src/groth16';
import type { JobWorker } from '../src/groth16';
import { serveJobs } from '../src/groth16-kernel';
import type { JobReply, JobRequest } from '../src/groth16-kernel';
import { readWitness } from '../src/groth16-key';
import { threadedProve } from '../src/proof-worker';
import verificationKey from './fixtures/small.vkey.json';

const file = (name: string) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const kernel = new WebAssembly.Module(file('../src/groth16-kernel.wasm'));
// Two chains of twenty squares: small.circom. Its key was made by one person for this test and protects nothing.
const [wasm, zkey] = [file('fixtures/small.wasm'), file('fixtures/small.zkey')];
const input = { start: ['3', '123456789012345678901234567890'], add: '5' };

/** A worker in this thread, whose answers come later, as from a real one. */
function worker(change: (reply: JobReply) => JobReply = (reply) => reply) {
  const toWorker: ((e: { data: JobRequest }) => void)[] = [];
  const toPlan: ((e: { data: JobReply }) => void)[] = [];
  const onError: ((e: { message?: string }) => void)[] = [];
  const jobs: string[] = [];
  serveJobs({
    addEventListener: (_type, listener) => toWorker.push(listener),
    postMessage: (reply) => {
      const data = structuredClone(change(reply));
      setTimeout(() => toPlan.forEach((l) => l({ data })));
    },
  });
  const terminate = vi.fn();
  const handle: JobWorker = {
    postMessage(message, transfer) {
      if ('job' in message) jobs.push(message.job.type);
      const data = 'job' in message ? structuredClone(message, { transfer }) : message;
      setTimeout(() => toWorker.forEach((l) => l({ data })));
    },
    addEventListener(type: 'message' | 'error', listener: never) {
      (type === 'message' ? toPlan : onError).push(listener);
    },
    terminate,
  };
  return { handle, jobs, terminate, fail: () => onError.forEach((l) => l({ message: 'gone' })) };
}

async function witness(of: Record<string, unknown> = input) {
  const file: { type: 'mem'; data?: Uint8Array } = { type: 'mem' };
  await snarkjs.wtns.calculate(of, { type: 'mem', data: wasm }, file);
  return readWitness(file.data!);
}

const verify = (of: { publicSignals: string[]; proof: snarkjs.Groth16Proof }) =>
  snarkjs.groth16.verify(verificationKey, of.publicSignals, of.proof);

afterAll(async () => {
  await (await snarkjs.curves.getCurveFromName('bls12381')).terminate();
});

describe('Groth16Team', () => {
  it('makes proofs that snarkjs accepts, with any number of workers', async () => {
    for (const count of [1, 2, 7]) {
      const team = new Groth16Team(kernel, () => worker().handle, count);
      const made = await team.prove(await witness(), zkey);
      expect(await verify(made)).toBe(true);
      expect(made.publicSignals.at(-1)).toBe('5');
      const [first, ...others] = made.publicSignals;
      const wrong = [(BigInt(first!) + 1n).toString(), ...others];
      expect(await verify({ ...made, publicSignals: wrong })).toBe(false);
    }
  });

  it('hides the witness anew in every proof', async () => {
    const team = new Groth16Team(kernel, () => worker().handle, 2);
    const [one, two] = [
      await team.prove(await witness(), zkey),
      await team.prove(await witness(), zkey),
    ];
    expect(one.publicSignals).toEqual(two.publicSignals);
    expect(one.proof.pi_a).not.toEqual(two.proof.pi_a);
    expect(one.proof.pi_b).not.toEqual(two.proof.pi_b);
    expect(one.proof.pi_c).not.toEqual(two.proof.pi_c);
  });

  it('gives every worker something to do', async () => {
    const workers = [worker(), worker(), worker()];
    const left = workers.slice();
    const team = new Groth16Team(kernel, () => left.shift()!.handle, 3);
    await team.prove(await witness(), zkey);
    for (const { jobs } of workers) expect(jobs).toContain('sum');
    expect(workers.flatMap(({ jobs }) => jobs).filter((job) => job === 'quotient')).toHaveLength(1);
  });

  it('does not return a proof that does not hold', async () => {
    const wrong = (await witness()).slice();
    wrong[32 * 10]! ^= 1;
    const team = new Groth16Team(kernel, () => worker().handle, 2);
    await expect(team.prove(wrong, zkey)).rejects.toThrow('does not hold');
  });

  it('refuses a witness of another circuit', async () => {
    const team = new Groth16Team(kernel, () => worker().handle, 1);
    await expect(team.prove(new Uint8Array(64), zkey)).rejects.toThrow('does not fit');
  });

  it('stops handing out work once nobody waits for the proof, and makes the next one', async () => {
    const one = worker();
    const team = new Groth16Team(kernel, () => one.handle, 1);
    let asked = 0;
    const checkWanted = () => {
      if (++asked === 2) throw new Error('nobody waits');
    };
    await expect(team.prove(await witness(), zkey, checkWanted)).rejects.toThrow('nobody waits');
    const before = one.jobs.length;
    expect(before).toBeLessThan(5);
    expect(await verify(await team.prove(await witness(), zkey))).toBe(true);
  });

  it('fails when a worker does', async () => {
    const [good, bad] = [worker(), worker()];
    const left = [good, bad];
    const team = new Groth16Team(kernel, () => left.shift()!.handle, 2);
    const proof = team.prove(await witness(), zkey);
    bad.fail();
    await expect(proof).rejects.toThrow('a proving thread failed: gone');
  });
});

describe('threadedProve', () => {
  const options = () => ({ singleThread: true, stage: vi.fn(), checkWanted: vi.fn() });
  const start = (given: Partial<Parameters<typeof threadedProve>[0]> = {}) => {
    const load = vi.fn(() => Promise.resolve(kernel));
    const startWorker = vi.fn(() => worker().handle);
    return {
      load,
      startWorker,
      ...threadedProve({ kernel: load, startWorker, threads: 2, ...given }),
    };
  };

  it('starts its threads ahead, once', async () => {
    const { prepare, prove, load, startWorker } = start();
    prepare();
    prepare();
    await vi.waitFor(() => expect(startWorker).toHaveBeenCalledTimes(2));
    const given = options();
    expect(await verify(await prove(input, wasm, zkey, given))).toBe(true);
    expect(given.stage.mock.calls.flat()).toEqual(['witness', 'proving']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(startWorker).toHaveBeenCalledTimes(2);
  });

  it('starts its threads again when one was lost before the proof', async () => {
    const lost = worker();
    const startWorker = vi.fn(() => worker().handle).mockReturnValueOnce(lost.handle);
    const { prepare, prove } = start({ startWorker });
    prepare();
    await vi.waitFor(() => expect(startWorker).toHaveBeenCalledTimes(2));
    lost.fail();
    expect(await verify(await prove(input, wasm, zkey, options()))).toBe(true);
    expect(startWorker).toHaveBeenCalledTimes(4);
    expect(lost.terminate).toHaveBeenCalled();
    await prove(input, wasm, zkey, options());
    expect(startWorker).toHaveBeenCalledTimes(4);
  });

  it('lets snarkjs prove where the kernel does not run, now and later', async () => {
    const load = vi.fn(() =>
      Promise.reject<WebAssembly.Module>(new WebAssembly.CompileError('no vector instructions')),
    );
    const { prove } = start({ kernel: load });
    expect(await verify(await prove(input, wasm, zkey, options()))).toBe(true);
    expect(await verify(await prove(input, wasm, zkey, options()))).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('lets snarkjs prove when a sum comes back wrong, and stops the threads', async () => {
    const broken = worker((reply) => {
      if ('result' in reply && reply.result.length === 96) reply.result.fill(0);
      return reply;
    });
    const { prove } = start({ startWorker: () => broken.handle, threads: 1 });
    expect(await verify(await prove(input, wasm, zkey, options()))).toBe(true);
    await vi.waitFor(() => expect(broken.terminate).toHaveBeenCalled());
  });

  it('ends a cancelled proof without starting another', async () => {
    const { prove, load } = start();
    const cancelled = {
      ...options(),
      checkWanted: () => {
        if (load.mock.calls.length > 0) throw new Error('nobody waits');
      },
    };
    await expect(prove(input, wasm, zkey, cancelled)).rejects.toThrow('nobody waits');
    expect(await verify(await prove(input, wasm, zkey, options()))).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
