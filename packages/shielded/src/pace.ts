/** Milliseconds from a monotonic clock where one exists. */
const now = (): number => (globalThis.performance ? globalThis.performance.now() : Date.now());

/** How long a loop may hold the thread. */
const SLICE_MS = 8;

/** Lets the host run other work (paint, input). A message, because a tab in the background holds timers for a second. */
const yieldToHost = (): Promise<void> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

/** For a long loop to await between its steps: every few milliseconds it hands the thread back to the page. */
export function breather(): () => Promise<void> {
  let since = now();
  return async () => {
    if (now() - since <= SLICE_MS) return;
    await yieldToHost();
    since = now();
  };
}

/** Runs at most `n` of the tasks it is given at the same time, in the order they came. */
export function inTurns(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running < n) running++;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
