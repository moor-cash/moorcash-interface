// Groth16 on several workers at once. Nearly all of a proof is adding up points of the proving key, each times a scalar, and
// such a sum can be cut anywhere. So every worker takes a part, comes back for the next, and gets smaller ones towards the
// end: a phone has fast and slow cores, and none should be left with a large part when the others are done.
import type { Groth16Proof } from 'snarkjs';

import { concat, decimals, readProvingKey, G1_BYTES, SCALAR_BYTES } from './groth16-key';
import type { ProvingKey } from './groth16-key';
import { Kernel, pointBytes } from './groth16-kernel';
import type { Group, Job, JobReply, JobRequest } from './groth16-kernel';

/** The part of a Worker this uses. Its entry calls serveJobs(self) from groth16-kernel.ts. */
export interface JobWorker {
  postMessage(message: JobRequest, transfer: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: { data: JobReply }) => void): void;
  addEventListener(type: 'error', listener: (event: { message?: string }) => void): void;
  terminate(): void;
}

/** Points still to be added up, with what one of them costs next to the others. */
interface Sum {
  into: 'a' | 'b' | 'c';
  group: Group;
  cost: number;
  points: Uint8Array;
  scalars: Uint8Array;
}
/** As timed. Many of the B points are at infinity and cost nothing, which their average reflects. */
const COST = { a: 14, b1: 8, b2: 26, c: 12, h: 13 };

export interface Groth16Result {
  proof: Groth16Proof;
  publicSignals: string[];
}

export class Groth16Team {
  readonly #kernel: Kernel;
  readonly #members: readonly Member[];
  readonly #keys = new WeakMap<Uint8Array, ProvingKey>();

  constructor(kernel: WebAssembly.Module, startWorker: () => JobWorker, workers: number) {
    this.#kernel = new Kernel(kernel);
    this.#members = Array.from({ length: workers }, () => new Member(startWorker(), kernel));
  }

  /** `checkWanted` throws once nobody waits for the proof, which ends it. */
  async prove(
    witness: Uint8Array,
    zkey: Uint8Array,
    checkWanted: () => void = () => undefined,
  ): Promise<Groth16Result> {
    const key = this.#keys.get(zkey) ?? readProvingKey(zkey);
    this.#keys.set(zkey, key);
    if (witness.length !== key.signals * SCALAR_BYTES) {
      throw new Error('the witness does not fit the proving key');
    }
    const kernel = this.#kernel;
    const blinding = kernel.blinding();
    const values = witness.subarray(0, (key.publicSignals + 1) * SCALAR_BYTES);

    const queue = new Queue(this.#members.length, key.domain * COST.h + key.signals * COST.b1, [
      { into: 'b', group: 2, cost: COST.b2, points: key.b2, scalars: witness },
      { into: 'a', group: 1, cost: COST.a, points: key.a, scalars: witness },
      {
        into: 'c',
        group: 1,
        cost: COST.c,
        points: key.c,
        scalars: witness.subarray(values.length),
      },
    ]);
    const sums: Record<Sum['into'], Uint8Array[]> = { a: [], b: [], c: [] };
    let ended = false;
    const work = async (member: Member) => {
      while (!ended) {
        checkWanted();
        const next = queue.next() ?? (await quotient, queue.next());
        if (!next) return;
        const { into, ...sum } = next;
        const job = { ...sum, points: sum.points.slice(), scalars: sum.scalars.slice() };
        sums[into].push(await member.run({ type: 'sum', ...job }, [job.points, job.scalars]));
      }
    };
    const [planner, ...others] = this.#members as [Member, ...Member[]];
    const whole = { coefficients: key.coefficients.slice(), witness: witness.slice() };
    const quotient = planner
      .run({ type: 'quotient', domain: key.domain, ...whole }, Object.values(whole))
      .then((scalars) => {
        queue.add({ into: 'c', group: 1, cost: COST.h, points: key.h, scalars });
      });
    // The B points in G1 only serve the third part of the proof, times one of the random scalars. Done last, when the
    // workers have something to do.
    const blind = () => {
      const scalars = kernel.scale(witness, blinding.subarray(0, SCALAR_BYTES));
      queue.add({ into: 'c', group: 1, cost: COST.b1, points: key.b1, scalars });
    };
    try {
      const working = [...others.map(work), quotient.then(() => work(planner))];
      blind();
      await Promise.all(working);
    } finally {
      ended = true;
    }
    checkWanted();

    const { proof, holds } = kernel.finish({
      sums: concat([...sums.a, ...sums.b, ...sums.c]),
      parts: [sums.a.length, sums.b.length, sums.c.length],
      key: key.points,
      values,
      blinding,
    });
    if (!holds) throw new Error('the proof does not hold');
    const [ax, ay, bx0, bx1, by0, by1, cx, cy] = decimals(proof, G1_BYTES / 2);
    return {
      proof: {
        pi_a: [ax!, ay!, '1'],
        pi_b: [
          [bx0!, bx1!],
          [by0!, by1!],
          ['1', '0'],
        ],
        pi_c: [cx!, cy!, '1'],
        protocol: 'groth16',
        curve: 'bls12381',
      },
      publicSignals: decimals(values.subarray(SCALAR_BYTES), SCALAR_BYTES),
    };
  }

  dismiss(): void {
    for (const member of this.#members) member.dismiss();
  }
}

/** Hands out the sums in parts: an even share of half of what is left, down to a sixteenth of an even share of it all. */
class Queue {
  readonly #sums: Sum[];
  #left: number;
  readonly #least: number;

  /** `later` is the cost of what is added afterwards. */
  constructor(
    private readonly workers: number,
    later: number,
    sums: Sum[],
  ) {
    this.#sums = sums;
    this.#left = later + sums.reduce((all, sum) => all + costOf(sum), 0);
    this.#least = this.#left / workers / 16;
  }

  add(sum: Sum): void {
    this.#sums.push(sum);
  }

  next(): Sum | undefined {
    const sum = this.#sums[0];
    if (!sum) return undefined;
    const share = Math.max(this.#left / this.workers / 2, this.#least);
    // What would be left of this sum has to be worth a part of its own.
    const whole = costOf(sum) < share + this.#least;
    const count = whole ? countOf(sum) : Math.ceil(share / sum.cost);
    const [points, scalars] = [count * pointBytes(sum.group), count * SCALAR_BYTES];
    const part = {
      ...sum,
      points: sum.points.subarray(0, points),
      scalars: sum.scalars.subarray(0, scalars),
    };
    if (whole) this.#sums.shift();
    else {
      this.#sums[0] = {
        ...sum,
        points: sum.points.subarray(points),
        scalars: sum.scalars.subarray(scalars),
      };
    }
    this.#left -= costOf(part);
    return part;
  }
}

const countOf = (sum: Sum) => sum.scalars.length / SCALAR_BYTES;
const costOf = (sum: Sum) => countOf(sum) * sum.cost;

/** A worker, and what it was asked and has not answered. */
class Member {
  readonly #open = new Map<
    number,
    { resolve: (result: Uint8Array<ArrayBuffer>) => void; reject: (error: Error) => void }
  >();
  #failure: Error | undefined;
  #asked = 0;

  constructor(
    private readonly worker: JobWorker,
    kernel: WebAssembly.Module,
  ) {
    worker.addEventListener('message', ({ data }) => {
      const answer = this.#open.get(data.id);
      this.#open.delete(data.id);
      if ('error' in data) answer?.reject(new Error(data.error));
      else answer?.resolve(data.result);
    });
    worker.addEventListener('error', (event) => {
      this.#fail(new Error(`a proving thread failed: ${event.message ?? 'unknown error'}`));
    });
    worker.postMessage({ kernel }, []);
  }

  /** `handed` are the bytes of the job that nobody else needs, which go over without a copy. */
  run(job: Job, handed: Uint8Array<ArrayBuffer>[]): Promise<Uint8Array<ArrayBuffer>> {
    if (this.#failure) return Promise.reject(this.#failure);
    const id = this.#asked++;
    return new Promise((resolve, reject) => {
      this.#open.set(id, { resolve, reject });
      this.worker.postMessage(
        { id, job },
        handed.map((bytes) => bytes.buffer),
      );
    });
  }

  dismiss(): void {
    this.#fail(new Error('the proving threads were stopped'));
    this.worker.terminate();
  }

  #fail(error: Error): void {
    this.#failure ??= error;
    for (const { reject } of this.#open.values()) reject(error);
    this.#open.clear();
  }
}
