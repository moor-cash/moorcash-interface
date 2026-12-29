import { createTransport, http, type HttpTransportConfig, type Transport } from 'viem';

import { firstAnswer, orRefusal, untilAnswered } from './keepAsking';

/**
 * JSON-RPC over several nodes in order: the next one is asked when the one before refuses to serve or stays silent. For
 * questions that stand alone, such as a price or a receipt. A scan reads many blocks that have to agree, so it stays
 * with one node (scanSource.ts).
 */
export function nodes(
  urls: readonly string[],
  { retryCount, retryDelay, ...config }: HttpTransportConfig = {},
): Transport {
  return (client) => {
    // One round asks every node once; the rounds are what is repeated.
    const each = urls.map((url) => http(url, { ...config, retryCount: 0 })(client));
    return createTransport({
      key: 'nodes',
      name: 'Nodes',
      type: 'nodes',
      ...(retryCount !== undefined && { retryCount }),
      ...(retryDelay !== undefined && { retryDelay }),
      async request(args) {
        const settle = await firstAnswer(each.map((node) => orRefusal(() => node.request(args))));
        // Each node's answer is passed on as it came; viem types it by the method, which is not known here.
        return settle() as never;
      },
    });
  };
}

/**
 * The same transport, asked again until there is an answer, for the steps of an action that must not stop halfway.
 * `onAnswer` hears of an answer that came after a miss.
 */
export const patiently =
  (
    transport: Transport,
    options: { wanted: () => boolean; onMiss: () => void; onAnswer?: () => void },
  ): Transport =>
  (client) => {
    const { config, request } = transport(client);
    return createTransport({
      ...config,
      retryCount: 0,
      async request(args) {
        let missed = false;
        const onMiss = () => {
          missed = true;
          options.onMiss();
        };
        const answer = await untilAnswered<never>(() => request(args), { ...options, onMiss });
        if (missed) options.onAnswer?.();
        return answer;
      },
    });
  };
