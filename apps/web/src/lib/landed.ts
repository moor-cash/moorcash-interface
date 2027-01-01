import {
  TransactionReceiptNotFoundError,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WaitForTransactionReceiptParameters,
} from 'viem';

import { keepAsking, untilAnswered } from './keepAsking';

/** How long to look for the receipt of something that is on chain already. */
const RECEIPT_MS = 10_000;
/** When a wait is long enough to say something about it. */
const SLOW_MS = 30_000;

/**
 * The receipt of a transaction the wallet has sent. A network that goes quiet meanwhile says nothing about whether it
 * landed, so the question is asked until there is an answer. It fails only when the network does answer and has not
 * seen the transaction in all that time. `onSlow` hears of a wait that is long.
 */
export async function landed(
  client: Pick<PublicClient, 'waitForTransactionReceipt' | 'getTransactionReceipt'>,
  hash: Hex,
  {
    wanted,
    onSlow,
    onReplaced,
  }: {
    wanted: () => boolean;
    onSlow?: () => void;
    onReplaced?: WaitForTransactionReceiptParameters['onReplaced'];
  },
): Promise<TransactionReceipt> {
  const slow = setTimeout(() => onSlow?.(), SLOW_MS);
  try {
    for (;;) {
      let silent = false;
      try {
        return await client.waitForTransactionReceipt({ hash, ...(onReplaced && { onReplaced }) });
      } catch (e) {
        const receipt = await untilAnswered(
          () =>
            client.getTransactionReceipt({ hash }).catch((missing: unknown) => {
              if (missing instanceof TransactionReceiptNotFoundError) return null;
              throw missing;
            }),
          { wanted, onMiss: () => (silent = true) },
        );
        if (receipt) return receipt;
        if (!silent) throw e;
      }
    }
  } finally {
    clearTimeout(slow);
  }
}

/**
 * The receipt of a transaction somebody else saw land. The node asked here can be a block behind or miss a question, so
 * it is asked for a while; null when it still cannot say.
 */
export function receiptOf(
  client: Pick<PublicClient, 'getTransactionReceipt'>,
  hash: Hex,
): Promise<TransactionReceipt | null> {
  const until = Date.now() + RECEIPT_MS;
  return keepAsking(() => client.getTransactionReceipt({ hash }), {
    wanted: () => Date.now() < until,
    waits: [500, 1_000, 2_000],
  });
}
