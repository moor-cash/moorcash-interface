// The proving side of workerProver (proof.ts): import this in a worker entry and call serveProver(self).
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./snarkjs.d.ts" />
import * as snarkjs from 'snarkjs';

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
  options: {
    singleThread?: boolean;
    stage: (stage: ProveStage) => void;
    /** Throws once nobody waits for this proof. */
    checkWanted: () => void;
  },
) => Promise<{ proof: snarkjs.Groth16Proof; publicSignals: string[] }>;

const snarkjsProve: ProveFn = async (input, wasm, zkey, { singleThread, stage, checkWanted }) => {
  // snarkjs has no way to stop a proof, but it logs between its steps and lets what the logger throws end it.
  const logger = { debug: checkWanted, info: checkWanted, warn: checkWanted, error: checkWanted };
  const witness: { type: 'mem'; data?: Uint8Array } = { type: 'mem' };
  stage('witness');
  await snarkjs.wtns.calculate(input, { type: 'mem', data: wasm }, witness);
  if (!witness.data) throw new Error('the witness calculator returned nothing');
  checkWanted();
  stage('proving');
  return snarkjs.groth16.prove(
    { type: 'mem', data: zkey },
    { type: 'mem', data: witness.data },
    logger,
    { singleThread: singleThread ?? false },
  );
};

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function fetchBytes(fetchFile: typeof fetch, url: string, init?: RequestInit) {
  const res = await fetchFile(url, init);
  if (!res.ok) throw new Error(`could not fetch ${url} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

/** The unpacked bytes, or null when they are not gzip. */
const gunzip = (bytes: Uint8Array<ArrayBuffer>) =>
  new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')))
    .arrayBuffer()
    .then(
      (b) => new Uint8Array(b),
      () => null,
    );

/** The joined file, or null when what came back is not it. Parts load one by one, to hold only one extra in memory. */
async function join(fetchFile: typeof fetch, file: SplitFile, init?: RequestInit) {
  const gzipped = typeof DecompressionStream === 'undefined' ? undefined : file.gzipped;
  const bytes = new Uint8Array(file.size);
  let at = 0;
  for (const url of gzipped ?? file.parts) {
    const body = await fetchBytes(fetchFile, url, init);
    const part = gzipped ? await gunzip(body) : body;
    if (!part || at + part.length > file.size) return null;
    bytes.set(part, at);
    at += part.length;
  }
  return at === file.size && (await sha256(bytes)) === file.sha256 ? bytes : null;
}

/** A wrong file may be a bad copy in the browser's cache, so it is fetched once more past the cache. */
async function fetchSplit(fetchFile: typeof fetch, file: SplitFile): Promise<Uint8Array> {
  const bytes = (await join(fetchFile, file)) ?? (await join(fetchFile, file, { cache: 'reload' }));
  if (!bytes) throw new Error('a proving file did not download correctly');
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
  options: { prove?: ProveFn; fetch?: typeof fetch } = {},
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
      if (typeof ref === 'string') file = fetchBytes(fetchFile, ref);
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
      // A failure is the proof's to report.
      for (const file of [data.wasm, data.zkey]) load(file).catch(() => undefined);
      return;
    }
    if (data?.type === 'cancel') wanted.delete(data.id);
    if (data?.type !== 'prove') return;
    wanted.add(data.id);
    // One proof at a time: snarkjs already uses every core for one, and the files load once.
    queue = queue.then(() => handle(data));
  });
}
