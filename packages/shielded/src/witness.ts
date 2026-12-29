import { bytesToHex, getAddress, parseEventLogs } from 'viem';
import type { AbiEvent, Address, Hex, PublicClient } from 'viem';

import { rpcEventSource } from './rpc';
import type { PoolEvent, PoolEventSource } from './scanner';

type FullSource = Required<PoolEventSource>;

/** What another node knows of some transactions: every event of the pool in them. It fails when it lacks one. */
export type Witness = (transactions: Hex[]) => Promise<PoolEvent[]>;

/** Transactions a witness is asked for at once: some 12 kB each. */
const ASKED_AT_ONCE = 50;

/** Two nodes tell different things about a transaction, and no third one sides with the node that was read. */
export class NodesDisagreeError extends Error {
  override name = 'NodesDisagreeError';
}

/** A node that is asked for the receipts of transactions, which nodes keep where they do not search old logs. */
export const receiptWitness =
  (client: PublicClient, pool: Address, forwarder?: Address): Witness =>
  async (transactions) => {
    const receipts = await Promise.all(
      transactions.map((hash) => client.getTransactionReceipt({ hash })),
    );
    // Read by the same code as the logs of a scan, so the two can only differ in what the nodes said.
    const logs = receipts.flatMap((r) => r.logs.map((log) => ({ ...log, blockTimestamp: 1n })));
    const getLogs = ({
      address,
      events,
    }: {
      address: Address | Address[];
      events?: AbiEvent[];
    }) => {
      const from = [address].flat().map((a) => getAddress(a));
      const theirs = logs.filter((log) => from.includes(getAddress(log.address)));
      return Promise.resolve(events ? parseEventLogs({ abi: events, logs: theirs }) : theirs);
    };
    const told = { readContract: client.readContract, getLogs } as unknown as PublicClient;
    const blocks = receipts.map((r) => r.blockNumber).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return rpcEventSource(told, pool, forwarder).events(blocks[0]!, blocks.at(-1)!);
  };

/** Everything an event says but its time, which nodes may leave out. */
const wording = ({ blockTimestamp: _, ...event }: PoolEvent) =>
  JSON.stringify(
    Object.entries(event).sort(([a], [b]) => (a < b ? -1 : 1)),
    (_key, value: unknown) =>
      typeof value === 'bigint'
        ? value.toString()
        : value instanceof Uint8Array
          ? bytesToHex(value)
          : value,
  );

const sameStory = (a: readonly PoolEvent[], b: readonly PoolEvent[]) =>
  a.length === b.length && a.map(wording).sort().join('\n') === b.map(wording).sort().join('\n');

/**
 * A source whose events count only once another node tells the same. The pool can confirm how many payments there were
 * and which, but not what their ciphertexts say, and a wrong one would leave a payment out of a balance without a
 * word. Every transaction is asked for, whoever is scanning, so the other node learns nothing about the account.
 *
 * One node siding with the source is enough. While none answers the events pass, since nobody can wait for a node that
 * is down, and `onUnconfirmed` hears of them.
 */
export function witnessedSource(
  source: FullSource,
  witnesses: readonly Witness[],
  onUnconfirmed?: (events: PoolEvent[]) => void,
): FullSource {
  async function confirm(events: PoolEvent[], transactions: Hex[]) {
    let disagreed = false;
    for (const witness of witnesses) {
      const told = await witness(transactions).catch(() => null);
      if (told === null) continue;
      if (sameStory(events, told)) return;
      disagreed = true;
    }
    if (disagreed) throw new NodesDisagreeError('Two nodes tell different things about the pool.');
    onUnconfirmed?.(events);
  }

  return {
    latestBlock: (from) => source.latestBlock(from),
    async events(fromBlock, toBlock) {
      const events = await source.events(fromBlock, toBlock);
      const byTransaction = new Map<Hex, PoolEvent[]>();
      for (const event of events) {
        const of = byTransaction.get(event.transactionHash!);
        if (of) of.push(event);
        else byTransaction.set(event.transactionHash!, [event]);
      }
      const all = [...byTransaction];
      for (let i = 0; i < all.length; i += ASKED_AT_ONCE) {
        const some = all.slice(i, i + ASKED_AT_ONCE);
        await confirm(
          some.flatMap(([, own]) => own),
          some.map(([hash]) => hash),
        );
      }
      return events;
    },
    isKnownRoot: (root) => source.isKnownRoot(root),
    leafCount: (block) => source.leafCount(block),
    get pageSize() {
      return source.pageSize;
    },
  };
}
