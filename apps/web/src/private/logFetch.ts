import { ANSWER_TOO_LARGE } from '@moor/shielded';

/**
 * The most a request may bring in: some 600 transactions of a pool. viem stops at twice that, but fetches it four times
 * before it says so, and a phone has several of them in memory at once.
 */
const MAX_BYTES = 5_000_000;

/** Said the way a node turns down a range it finds too long, so that the reader asks for the two halves of it. */
const TOO_LARGE = JSON.stringify({
  jsonrpc: '2.0',
  id: null,
  error: { code: -32602, message: ANSWER_TOO_LARGE },
});

function joined(chunks: Uint8Array[], size: number) {
  const whole = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.byteLength;
  }
  return whole;
}

/**
 * `fetch` for a pool's history, which can be megabytes. It gives up on a node that sends nothing for `silenceMs`, not on
 * one whose answer takes a slow line a while, and turns down an answer too large to hold.
 */
export const logFetch =
  (silenceMs: number): typeof fetch =>
  async (input, init) => {
    const caller = init?.signal;
    const own = new AbortController();
    const stop = () => own.abort();
    let silent = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        silent = true;
        stop();
      }, silenceMs);
    };
    caller?.addEventListener('abort', stop, { once: true });
    try {
      heard();
      const response = await fetch(input, { ...init, signal: own.signal });
      const reader = response.body?.getReader();
      if (!reader) return response;
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        heard();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) {
          stop();
          return new Response(TOO_LARGE);
        }
        chunks.push(value);
      }
      const { status, statusText, headers } = response;
      return new Response(joined(chunks, size), { status, statusText, headers });
    } catch (e) {
      // Named as viem names it, which is how a silent node is told from one that turned the request down.
      if (silent)
        throw Object.assign(new Error('The node stopped answering.'), { name: 'TimeoutError' });
      throw e;
    } finally {
      clearTimeout(timer);
      caller?.removeEventListener('abort', stop);
    }
  };
