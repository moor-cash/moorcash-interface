/** Waits between tries; the last one repeats for as long as the answer is wanted. */
const WAITS = [1_500, 3_000, 5_000, 8_000];
/** How long the first node has to itself before the next one is asked too. */
const PATIENCE_MS = 2_500;

/**
 * Waits `ms`, or less when the connection or the tab comes back, which is when an answer is most likely. Behind a
 * hidden tab nothing is asked until someone looks at it again.
 */
function pause(ms: number) {
  return new Promise<void>((resolve) => {
    const go = () => {
      clearTimeout(timer);
      window.removeEventListener('online', go);
      document.removeEventListener('visibilitychange', goIfSeen);
      resolve();
    };
    const goIfSeen = () => {
      if (!document.hidden) go();
    };
    const timer = setTimeout(goIfSeen, ms);
    window.addEventListener('online', go);
    document.addEventListener('visibilitychange', goIfSeen);
  });
}

/**
 * Asks until there is an answer, however long the connection is gone. After a try that failed it resolves to null once
 * `wanted` says no, such as for an account or a node the user has left since. `onMiss` hears of every such try.
 */
export async function keepAsking<T>(
  ask: () => Promise<T>,
  {
    wanted,
    onMiss,
    waits = WAITS,
  }: { wanted: () => boolean; onMiss?: () => void; waits?: readonly number[] },
): Promise<T | null> {
  for (let tries = 0; ; tries++) {
    try {
      return await ask();
    } catch {
      onMiss?.();
    }
    if (!wanted()) return null;
    await pause(waits[Math.min(tries, waits.length - 1)]!);
    if (!wanted()) return null;
  }
}

/**
 * The first answer to the same question from several nodes. The next one is asked as soon as one refuses, or when the
 * ones asked so far stay silent; it fails only when all of them did.
 */
export function firstAnswer<T>(asks: (() => Promise<T>)[], patience = PATIENCE_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    let asked = 0;
    let failed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const askNext = () => {
      clearTimeout(timer);
      const ask = asks[asked];
      if (!ask) return;
      asked++;
      if (asked < asks.length) timer = setTimeout(askNext, patience);
      ask().then(
        (answer) => {
          clearTimeout(timer);
          resolve(answer);
        },
        (error: unknown) => {
          failed++;
          if (failed === asks.length)
            reject(error instanceof Error ? error : new Error(String(error)));
          else askNext();
        },
      );
    };
    askNext();
  });
}

/** What the app says while it asks and nobody answers. */
export const silentLine = (network: string) =>
  `Can’t reach ${network} right now. Moor keeps trying.`;
export const isSilentLine = (text: string) => /^Can’t reach .+ right now\. /.test(text);

/** The app stopped waiting before any node answered. */
export class NoAnswerError extends Error {}

/** Named as viem and @moor/shielded name them, so that telling them apart pulls neither into the first page load. */
const SILENCE = new Set([
  'HttpRequestError',
  'TimeoutError',
  'LimitExceededRpcError',
  'HistoryError',
  'SolanaNodeError',
]);

/** Some nodes put a call that reverted or ran out of gas under the code or the status for their own failures. */
const REFUSED = /revert|out of gas/i;
const TOO_MANY = /rate limit|too many requests|request limit/i;

/** HTTP statuses of a node that turned the caller away or broke down, whatever error it wrote in the reply. */
const notServed = (status = 200) =>
  status === 403 || status === 408 || status === 429 || status >= 500;

/** A node that serves nobody or not this caller says so in a reply, which viem hands on as if the chain had spoken. */
const turnedAway = ({ message, code, status }: Error & { code?: number; status?: number }) =>
  code === 429 || notServed(status) || TOO_MANY.test(message);

/**
 * Whether a call failed for want of an answer: no connection, no reply in time, or a node too busy to serve it. A
 * refusal by the chain, such as a revert, is an answer, and asking again would only repeat it.
 */
export function unanswered(e: unknown): boolean {
  for (let error = e; error instanceof Error; error = error.cause) {
    if (error instanceof NoAnswerError || SILENCE.has(error.name)) return true;
    if (REFUSED.test(error.message)) continue;
    if (error.name === 'InternalRpcError') return true;
    if (error.name === 'RpcRequestError' && turnedAway(error)) return true;
  }
  return false;
}

/** What a call that ran on the chain and was stopped there is said to have died of, under whatever code. */
const STOPPED = /revert|out of gas|invalid opcode|invalid jump|stack (limit|overflow|underflow)/i;

/** A question no node can answer, because it is not put right. */
const isMalformed = (code = 0) => code <= -32600 && code >= -32602;

/**
 * Null for a call about the present that the chain refused. One that was never answered is thrown on, and so is one a
 * node failed at itself, whatever it calls that: it says nothing about the chain, and must not be shown as if it did.
 */
export function unlessUnanswered(e: unknown): null {
  if (unanswered(e)) throw e;
  let isNodeError = false;
  for (let error = e; error instanceof Error; error = error.cause) {
    if (STOPPED.test(error.message)) return null;
    if (error.name === 'RpcRequestError')
      isNodeError = !isMalformed((error as Error & { code?: number }).code);
  }
  if (isNodeError) throw new NoAnswerError('The node failed at the question.', { cause: e });
  return null;
}

/** Whether a node said nothing in the time it had, as against one that turned the request down. */
export function isSilence(e: unknown): boolean {
  for (let error = e; error instanceof Error; error = error.cause)
    if (error.name === 'TimeoutError') return true;
  return false;
}

/** `ask` with a refusal by the chain handed over as its answer, so that only silence counts as a miss. */
export const orRefusal =
  <T>(ask: () => Promise<T>) =>
  () =>
    ask().then(
      (value) => () => value,
      (error: unknown) => {
        if (unanswered(error)) throw error;
        return () => {
          throw error;
        };
      },
    );

/** Asks until the chain answers, through any loss of connection; what it refuses is thrown on at once. */
export async function untilAnswered<T>(
  ask: () => Promise<T>,
  options: { wanted: () => boolean; onMiss?: () => void },
): Promise<T> {
  const settle = await keepAsking(orRefusal(ask), options);
  if (!settle) throw new NoAnswerError('No node answered.');
  return settle();
}
