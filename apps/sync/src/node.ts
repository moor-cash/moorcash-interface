import { TooMuch, Trouble } from './trouble';

/** A run waits no longer for a node; the next is a minute away. */
const PATIENCE_MS = 10_000;
/** Longer than any answer worth reading in one run. */
const LONGEST_ANSWER = 4_000_000;

interface Answer {
  id: number;
  result?: unknown;
  error?: unknown;
}

export type Call = [method: string, params: unknown[]];

/** Asks a node over JSON-RPC, everything in one request. */
export async function ask(send: typeof fetch, url: string, calls: readonly Call[]) {
  const requests = calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }));
  const answers = (await read(send, url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(requests.length === 1 ? requests[0] : requests),
  })) as Answer[] | Omit<Answer, 'id'>;
  const all = Array.isArray(answers) ? answers : [{ id: 0, ...answers }];
  return calls.map((_, id) => {
    const answer = all.find((a) => a.id === id);
    if (answer?.error !== undefined) throw new TooMuch('a node refuses');
    // Null is an answer too: there is no such receipt.
    if (answer?.result === undefined) throw new Trouble('a node does not answer');
    return answer.result;
  });
}

export async function read(send: typeof fetch, url: string, init?: RequestInit): Promise<unknown> {
  let text: string;
  try {
    const response = await send(url, { ...init, signal: AbortSignal.timeout(PATIENCE_MS) });
    if (response.status === 413) throw new TooMuch('a node refuses');
    if (!response.ok) throw new Error(String(response.status));
    text = await response.text();
  } catch (e) {
    if (e instanceof Trouble) throw e;
    throw new Trouble('a node does not answer');
  }
  if (text.length > LONGEST_ANSWER) throw new TooMuch('a node answers too much at once');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Trouble('a node does not answer');
  }
}
