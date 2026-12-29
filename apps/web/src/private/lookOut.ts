import type { IncomingPayment, Scanner } from '@moor/shielded';

type Scan = Pick<Scanner, 'sync' | 'incoming' | 'changes'>;

/**
 * Looks at the chain nobody asked for: each scans, then reads ahead of the scan for payments that are not settled yet.
 * What a look found is reported by the next one when it fails halfway, so the figures on screen never stay behind.
 */
export function lookOut(
  scanner: Scan,
  {
    readsAhead,
    onChange,
  }: {
    readsAhead: boolean;
    /** Something of this account's changed, and is about to be shown. */
    onChange: () => Promise<unknown>;
  },
) {
  let incoming: IncomingPayment[] = [];
  let reported = scanner.changes;
  return {
    /** Payments seen ahead of the scan by the last look. */
    incoming: (): readonly IncomingPayment[] => incoming,
    /** True when something of this account's changed since the last look that got to say so. */
    look: async (): Promise<boolean> => {
      await scanner.sync();
      const { changes } = scanner;
      if (changes !== reported) await onChange();
      const ahead = readsAhead ? await scanner.incoming().catch(() => incoming) : [];
      const known = new Set(incoming.map((p) => p.position));
      const moved =
        changes !== reported ||
        ahead.length !== known.size ||
        ahead.some((p) => !known.has(p.position));
      incoming = ahead;
      reported = changes;
      return moved;
    },
  };
}
