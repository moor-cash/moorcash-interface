// The compiled arithmetic (../prover) and the workers that run parts of it.
import { COEFFICIENT_BYTES, G1_BYTES, G2_BYTES, SCALAR_BYTES } from './groth16-key';

/** What prover/src/lib.rs exports. Every argument is an address or a count. */
interface Exports {
  memory: WebAssembly.Memory;
  allocate(size: number): number;
  release(at: number, size: number): void;
  sum_g1(points: number, scalars: number, count: number, out: number): void;
  sum_g2(points: number, scalars: number, count: number, out: number): void;
  quotient(
    ...args: [coefficients: number, count: number, witness: number, size: number, out: number]
  ): void;
  blinding(random: number, out: number): void;
  scale(scalars: number, count: number, by: number): void;
  finish(
    ...args: [
      sums: number,
      parts: number,
      key: number,
      values: number,
      count: number,
      blinding: number,
      out: number,
    ]
  ): number;
}

export type Group = 1 | 2;
export const pointBytes = (group: Group) => (group === 1 ? G1_BYTES : G2_BYTES);

/** One instance of the compiled arithmetic, with memory of its own. */
export class Kernel {
  readonly #wasm: Exports;

  constructor(module: WebAssembly.Module) {
    this.#wasm = new WebAssembly.Instance(module).exports as unknown as Exports;
  }

  /** The points, each times its scalar, added up. */
  sum(group: Group, points: Uint8Array, scalars: Uint8Array): Uint8Array<ArrayBuffer> {
    const sum = group === 1 ? 'sum_g1' : 'sum_g2';
    const count = scalars.length / SCALAR_BYTES;
    return this.#run(pointBytes(group), [points, scalars], (out, [of, by]) =>
      this.#wasm[sum](of!, by!, count, out),
    ).out;
  }

  /** The scalars of the H points. */
  quotient(coefficients: Uint8Array, witness: Uint8Array, domain: number): Uint8Array<ArrayBuffer> {
    const count = coefficients.length / COEFFICIENT_BYTES;
    return this.#run(domain * SCALAR_BYTES, [coefficients, witness], (out, [rows, values]) =>
      this.#wasm.quotient(rows!, count, values!, domain, out),
    ).out;
  }

  /** The two random scalars that hide the witness in a proof. */
  blinding(): Uint8Array<ArrayBuffer> {
    const random = crypto.getRandomValues(new Uint8Array(128));
    return this.#run(2 * SCALAR_BYTES, [random], (out, [from]) => this.#wasm.blinding(from!, out))
      .out;
  }

  scale(scalars: Uint8Array, by: Uint8Array): Uint8Array<ArrayBuffer> {
    return this.#run(scalars.length, [by], (out, [factor]) => {
      new Uint8Array(this.#wasm.memory.buffer, out, scalars.length).set(scalars);
      this.#wasm.scale(out, scalars.length / SCALAR_BYTES, factor!);
    }).out;
  }

  /** The proof as plain numbers, and whether it holds. `values` are the constant 1 and the public signals. */
  finish(job: {
    sums: Uint8Array;
    /** How many of the sums are of A points, of B points in G2 and of the rest. */
    parts: readonly [number, number, number];
    key: Uint8Array;
    values: Uint8Array;
    blinding: Uint8Array;
  }) {
    const parts = new Uint8Array(Uint32Array.from(job.parts).buffer);
    const { out, result } = this.#run(
      2 * G1_BYTES + G2_BYTES,
      [job.sums, parts, job.key, job.values, job.blinding],
      (out, [sums, parts, key, values, blinding]) =>
        this.#wasm.finish(
          ...[sums!, parts!, key!, values!, job.values.length / SCALAR_BYTES, blinding!, out],
        ),
    );
    return { proof: out, holds: result === 1 };
  }

  #run<T>(size: number, inputs: Uint8Array[], use: (out: number, at: number[]) => T) {
    const held: [at: number, size: number][] = [];
    const hold = (size: number) => {
      const at = this.#wasm.allocate(size);
      if (at === 0) throw new WebAssembly.RuntimeError('out of memory');
      held.push([at, size]);
      return at;
    };
    const place = hold(size);
    const at = inputs.map((bytes) => {
      const at = hold(bytes.length);
      new Uint8Array(this.#wasm.memory.buffer, at, bytes.length).set(bytes);
      return at;
    });
    const result = use(place, at);
    const out = new Uint8Array(this.#wasm.memory.buffer, place, size).slice();
    for (const [at, size] of held) {
      // Some of it is the witness, or the randomness that hides it.
      new Uint8Array(this.#wasm.memory.buffer, at, size).fill(0);
      this.#wasm.release(at, size);
    }
    return { out, result };
  }
}

export type Job =
  | { type: 'sum'; group: Group; points: Uint8Array; scalars: Uint8Array }
  | { type: 'quotient'; coefficients: Uint8Array; witness: Uint8Array; domain: number };

/** The first message brings the compiled kernel, every other one a job. */
export type JobRequest = { kernel: WebAssembly.Module } | { id: number; job: Job };
export type JobReply =
  { id: number; result: Uint8Array<ArrayBuffer> } | { id: number; error: string };

export interface JobScope {
  addEventListener(type: 'message', listener: (event: { data: JobRequest }) => void): void;
  postMessage(message: JobReply, options?: { transfer: Transferable[] }): void;
}

/** The worker's side: import this in a worker entry and call serveJobs(self). */
export function serveJobs(scope: JobScope): void {
  let kernel: Kernel | undefined;
  const run = (job: Job) => {
    if (!kernel) throw new Error('a job came before the kernel');
    return job.type === 'sum'
      ? kernel.sum(job.group, job.points, job.scalars)
      : kernel.quotient(job.coefficients, job.witness, job.domain);
  };
  scope.addEventListener('message', ({ data }) => {
    if ('kernel' in data) {
      kernel = new Kernel(data.kernel);
      return;
    }
    try {
      const result = run(data.job);
      scope.postMessage({ id: data.id, result }, { transfer: [result.buffer] });
    } catch (error) {
      scope.postMessage({ id: data.id, error: String(error) });
    }
  });
}
