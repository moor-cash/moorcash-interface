// The proving side of workerProver (proof.ts): import this in a worker entry and call serveProver(self).
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./snarkjs.d.ts" />
import * as snarkjs from 'snarkjs';

import { Groth16Team } from './groth16';
import type { Groth16Result, JobWorker } from './groth16';
import { readWitness } from './groth16-key';
import type {
  ArtifactRef,
  CancelRequest,
  LoadRequest,
  ProveStage,
  ProverRequest,
  ProverResponse,
  SplitFile,
} from './proof';

/** The part of a worker's global scope this uses; a test passes a stand-in. */
export interface ProverScope {
  addEventListener(
    type: 'message',
    listener: (event: { data: ProverRequest | LoadRequest | CancelRequest }) => void,
  ): void;
  postMessage(message: ProverResponse): void;
}

/** One proof from the circuit's bytes; the default runs snarkjs in two steps so progress can name each. */
export type ProveFn = (
  input: Record<string, unknown>,
  wasm: Uint8Array,
  zkey: Uint8Array,
  options: ProveOptions,
) => Promise<Groth16Result>;

interface ProveOptions {
  singleThread?: boolean;
  stage: (stage: ProveStage) => void;
  /** Throws once nobody waits for this proof. */
  checkWanted: () => void;
}

async function witnessFile(
  input: Record<string, unknown>,
  wasm: Uint8Array,
  { stage, checkWanted }: ProveOptions,
): Promise<Uint8Array> {
  const witness: { type: 'mem'; data?: Uint8Array } = { type: 'mem' };
  stage('witness');
  await snarkjs.wtns.calculate(input, { type: 'mem', data: wasm }, witness);
  if (!witness.data) throw new Error('the witness calculator returned nothing');
  checkWanted();
  stage('proving');
  return witness.data;
}

function proveWithSnarkjs(
  witness: Uint8Array,
  zkey: Uint8Array,
  { singleThread, checkWanted }: ProveOptions,
): Promise<Groth16Result> {
  // snarkjs has no way to stop a proof, but it logs between its steps and lets what the logger throws end it.
  const logger = { debug: checkWanted, info: checkWanted, warn: checkWanted, error: checkWanted };
  return snarkjs.groth16.prove(
    { type: 'mem', data: zkey },
    { type: 'mem', data: witness },
    logger,
    { singleThread: singleThread ?? false },
  );
}

const snarkjsProve: ProveFn = async (input, wasm, zkey, options) =>
  proveWithSnarkjs(await witnessFile(input, wasm, options), zkey, options);

export interface ThreadedProve {
  prove: ProveFn;
  /** Starts the threads ahead of the first proof. */
  prepare: () => void;
}

/** How often in a row the kernel may fail before snarkjs takes over for good. */
const KERNEL_TRIES = 2;

/**
 * Proves with Moor's own kernel (groth16.ts), several times faster than snarkjs. It starts afresh after a failure, such as a
 * thread whose script did not arrive. Where it fails twice in a row, because the browser has no vector instructions or stops
 * the threads, or because the proof it made does not hold, snarkjs makes that proof and all later ones.
 */
export function threadedProve(options: {
  kernel: () => Promise<WebAssembly.Module>;
  startWorker: () => JobWorker;
  threads: number;
}): ThreadedProve {
  let team: Promise<Groth16Team> | undefined;
  let tries = KERNEL_TRIES;
  const start = () =>
    (team ??= options
      .kernel()
      .then((kernel) => new Groth16Team(kernel, options.startWorker, options.threads)));
  const drop = () => {
    team?.then((team) => team.dismiss()).catch(() => undefined);
    team = undefined;
  };
  return {
    prepare() {
      // A failure is the proof's to deal with.
      if (tries > 0) start().catch(() => undefined);
    },
    async prove(input, wasm, zkey, given) {
      const witness = await witnessFile(input, wasm, given);
      while (tries > 0) {
        try {
          const made = await (await start()).prove(readWitness(witness), zkey, given.checkWanted);
          tries = KERNEL_TRIES;
          return made;
        } catch {
          given.checkWanted();
          tries -= 1;
          drop();
        }
      }
      return proveWithSnarkjs(witness, zkey, given);
    },
  };
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function ask(fetchFile: typeof fetch, url: string, init?: RequestInit) {
  const res = await fetchFile(url, init);
  if (!res.ok) throw new Error(`could not fetch ${url} (${res.status})`);
  return res;
}

/** Puts a part in its place while it arrives. False when it broke off or is not the part that belongs there. */
async function fill(body: ReadableStream<Uint8Array>, place: Uint8Array): Promise<boolean> {
  const reader = body.getReader();
  let at = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return at === place.length;
      // Longer than its place: set() refuses it.
      place.set(value, at);
      at += value.length;
    }
  } catch {
    reader.cancel().catch(() => undefined);
    return false;
  }
}

const PAST_CACHE: RequestInit = { cache: 'reload' };
const BROKEN = 'a proving file did not download correctly';

/**
 * The joined file, or null when its parts make another one. All parts come at once, each straight into its place. One
 * that came broken is asked for once more by itself.
 */
async function join(fetchFile: typeof fetch, file: SplitFile, init?: RequestInit) {
  const gzipped = typeof DecompressionStream === 'undefined' ? undefined : file.gzipped;
  const bytes = new Uint8Array(file.size);
  const get = async (url: string, i: number, init?: RequestInit) => {
    const { body } = await ask(fetchFile, url, init);
    const place = bytes.subarray(i * file.partSize, (i + 1) * file.partSize);
    if (!body) return false;
    return fill(gzipped ? body.pipeThrough(new DecompressionStream('gzip')) : body, place);
  };
  const came = await Promise.all(
    (gzipped ?? file.parts).map(
      async (url, i) => (await get(url, i, init)) || get(url, i, PAST_CACHE),
    ),
  );
  if (!came.every(Boolean)) throw new Error(BROKEN);
  return (await sha256(bytes)) === file.sha256 ? bytes : null;
}

/** A wrong file may be made of bad copies in the browser's cache, so it is fetched once more past the cache. */
async function fetchSplit(fetchFile: typeof fetch, file: SplitFile): Promise<Uint8Array> {
  const bytes = (await join(fetchFile, file)) ?? (await join(fetchFile, file, PAST_CACHE));
  if (!bytes) throw new Error(BROKEN);
  return bytes;
}

/**
 * Answers ProverRequests one at a time. Circuit files are kept for the worker's lifetime, by URL or by the key the
 * page sent bytes under, so only the first proof pays for fetching the proving key, and not even that one when a
 * LoadRequest came well before it. A failed fetch is not kept, so the next request tries again. A cancelled proof ends at
 * its next step, or never starts.
 */
export function serveProver(
  scope: ProverScope,
  options: { prove?: ProveFn; prepare?: () => void; fetch?: typeof fetch } = {},
): void {
  const prove = options.prove ?? snarkjsProve;
  const fetchFile = options.fetch ?? globalThis.fetch.bind(globalThis);
  const files = new Map<string, Promise<Uint8Array>>();
  let queue: Promise<void> = Promise.resolve();
  /** The proofs asked for and not done; one taken out again is no longer wanted. */
  const wanted = new Set<number>();

  const load = (ref: ArtifactRef): Promise<Uint8Array> => {
    const sent = typeof ref !== 'string' && 'key' in ref ? ref : null;
    const key =
      typeof ref === 'string'
        ? `url:${ref}`
        : 'key' in ref
          ? `key:${ref.key}`
          : `sha256:${ref.sha256}`;
    if (sent?.bytes) files.set(key, Promise.resolve(new Uint8Array(sent.bytes)));
    let file = files.get(key);
    if (!file) {
      if (typeof ref === 'string')
        file = ask(fetchFile, ref).then(async (res) => new Uint8Array(await res.arrayBuffer()));
      else if ('key' in ref) return Promise.reject(new Error(`no bytes were sent for ${ref.key}`));
      else file = fetchSplit(fetchFile, ref);
      file.catch(() => files.delete(key));
      files.set(key, file);
    }
    return file;
  };

  const handle = async (request: ProverRequest) => {
    const { id } = request;
    const post = (message: ProverResponse) => scope.postMessage(message);
    const checkWanted = () => {
      if (!wanted.has(id)) throw new Error('nobody waits for this proof');
    };
    if (!wanted.has(id)) return;
    try {
      post({ type: 'progress', id, stage: 'loading' });
      const [wasm, zkey] = await Promise.all([load(request.wasm), load(request.zkey)]);
      const { proof, publicSignals } = await prove(request.input, wasm, zkey, {
        ...(request.singleThread === undefined ? {} : { singleThread: request.singleThread }),
        stage: (stage) => post({ type: 'progress', id, stage }),
        checkWanted,
      });
      post({ type: 'result', id, proof, publicSignals });
    } catch (error) {
      post({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
    } finally {
      wanted.delete(id);
    }
  };

  scope.addEventListener('message', ({ data }) => {
    if (data?.type === 'load') {
      options.prepare?.();
      // A failure is the proof's to report.
      for (const file of [data.wasm, data.zkey]) load(file).catch(() => undefined);
      return;
    }
    if (data?.type === 'cancel') wanted.delete(data.id);
    if (data?.type !== 'prove') return;
    wanted.add(data.id);
    // One proof at a time: it already uses every core, and the files load once.
    queue = queue.then(() => handle(data));
  });
}
