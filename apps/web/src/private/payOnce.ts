import type { PreparedTransaction } from '@moor/shielded';
import { NotPossibleError } from './refusals';

/** A payment that was handed over and has not shown up. It may still arrive. */
export class UnsettledError extends Error {
  override name = 'UnsettledError';

  constructor(
    message: string,
    readonly tx: PreparedTransaction,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Sees the transaction that pays as soon as it is made. */
export type Own = (tx: PreparedTransaction) => PreparedTransaction;

type Try = {
  tx: PreparedTransaction;
  /** When the pool no longer takes it, in milliseconds. */
  until: number;
  /** Nobody knows what became of it. The others were turned down before they were sent. */
  mayArrive: boolean;
};

/**
 * Keeps a payment that is tried again from being paid twice. What became of the first try is not always known: an
 * answer gets lost, and a relayer can say what it likes. So each new try spends a note of the ones before, and the
 * network takes only one of them.
 */
export function payOnce({
  hasLanded,
  release,
  now = Date.now,
}: {
  /** The pool's own word on a transaction that was handed over. */
  hasLanded: (tx: PreparedTransaction) => Promise<boolean>;
  release: (tx: PreparedTransaction) => void;
  now?: () => number;
}) {
  const tries = new Map<string, Try[]>();
  const handedOver = new Map<PreparedTransaction, number>();

  const refuseIfPaid = async (payment: string, before: readonly Try[]) => {
    for (const { tx } of before) {
      if (!(await hasLanded(tx))) continue;
      tries.delete(payment);
      throw new NotPossibleError(
        'Your last try went through after all, so nothing more was sent. Look at your balance before you pay again.',
      );
    }
  };

  return {
    /** Somebody else can send it from now on, until the pool no longer takes it. */
    handOver: (tx: PreparedTransaction, until: number) => void handedOver.set(tx, until),

    /** Runs one payment. */
    run: async <T>(payment: string, pay: (own: Own) => Promise<T>): Promise<T> => {
      const before = (tries.get(payment) ?? []).filter((t) => t.until > now());
      await refuseIfPaid(payment, before);
      const made: PreparedTransaction[] = [];
      const own = (tx: PreparedTransaction) => {
        const notes = new Set(tx.spends.map((n) => n.nullifier));
        const apart = before.find(
          (t) => t.mayArrive && !t.tx.spends.some((n) => notes.has(n.nullifier)),
        );
        if (apart) {
          release(tx);
          const minutes = Math.ceil((apart.until - now()) / 60_000);
          throw new NotPossibleError(
            `Your last try may still arrive. To pay only once, wait ${minutes} min before you try again.`,
          );
        }
        made.push(tx);
        return tx;
      };
      try {
        const done = await pay(own);
        tries.delete(payment);
        return done;
      } catch (e) {
        const lost = e instanceof UnsettledError ? e.tx : undefined;
        // Free for the next try, which has to spend them again.
        if (lost) release(lost);
        const handed = made.flatMap((tx) => {
          const until = handedOver.get(tx);
          return until === undefined ? [] : [{ tx, until, mayArrive: tx === lost }];
        });
        tries.set(payment, [...before, ...handed]);
        await refuseIfPaid(payment, before);
        throw e;
      } finally {
        for (const tx of made) handedOver.delete(tx);
      }
    },
  };
}
