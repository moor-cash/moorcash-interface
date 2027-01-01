import type { IncomingPayment, NotedCrossing, Scanner } from '@moor/shielded';
import { toBase58 } from '@moor/shielded/solana';
import { evmAddress, SOLANA_CHAIN } from '@moor/shielded/bridges';
import { pad, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';
import type { Move } from '../lib/portfolioHistory';
import { fromUnits } from '../lib/units';
import type { CrossingEngine } from './crossings';
import type { LocalReceived, LocalSent, LocalSwap, LocalToken, LocalTransfer } from './localPool';

/** What a scan found, in the words the app shows it in. The same on every kind of chain. */
export type HistoryOf = {
  scanner: Scanner;
  mainAddress: string;
  /** Every token the app can name here, by asset id. */
  assets: () => ReadonlyMap<bigint, LocalToken>;
  tokenOf: (address: Address) => LocalToken | null;
  decimalsOf: (token: LocalToken) => number;
  /** Payments seen ahead of the scan. */
  incoming: () => readonly IncomingPayment[];
  /** Whether the balance counts those already, so they are not on their way any more. */
  incomingCounts?: boolean;
  /** How a swap to Solana ended; null while its money is on the way. */
  orderEnd?: (account: Address) => 'arrived' | 'back' | null;
  /** What names the swaps to other chains, and knows how they ended. */
  crossing?: Pick<CrossingEngine, 'owner' | 'accountOf' | 'settled'> | null;
  /** How this chain writes a transaction's hash and a wallet's address; as they are by default. */
  write?: { hash: (hash: Hex) => string; address: (address: Address) => string };
};

const plain = { hash: (hash: Hex) => hash, address: (address: Address) => address };

/** Null where a swap to another chain ends in the private balance there. */
const receiverText = ({ receiver, toChain }: NotedCrossing) => {
  if (receiver === zeroHash) return null;
  return toChain === SOLANA_CHAIN ? toBase58(receiver) : evmAddress(receiver);
};

const seconds = (time: bigint | undefined) => (time === undefined ? null : Number(time));

export function accountHistory(of: HistoryOf) {
  const { scanner, mainAddress, tokenOf, decimalsOf, write = plain } = of;
  /** Leaves that had yet to be looked through when the balance opened. */
  let olderLeaves = 0;
  return {
    /** Payments sent to a Moor address, this account's own included, newest first. */
    sent: (): LocalSent[] => {
      const assets = of.assets();
      const swapped = new Set(scanner.swaps().map((s) => s.blockNumber));
      const toSelf = scanner.paidToSelf().map((n) => ({
        ...n,
        recipient: mainAddress,
        value: n.note.value,
        assetId: n.note.assetId,
        swap: swapped.has(n.blockNumber) ? n.position : undefined,
      }));
      return [...scanner.sent(), ...toSelf]
        .sort((a, b) => b.position - a.position)
        .flatMap((p) => {
          const token = assets.get(p.assetId);
          if (!token) return [];
          return [
            {
              id: `sent-${p.position}`,
              to: p.recipient,
              amount: fromUnits(p.value, decimalsOf(token)),
              token,
              time: seconds(p.time),
              block: Number(p.blockNumber),
              ...(p.transactionHash && { hash: write.hash(p.transactionHash) }),
              viaSwap: p.swap !== undefined,
            },
          ];
        });
    },
    /** Payments to this account's Moor address, newest first. */
    received: (): LocalReceived[] => {
      olderLeaves = Math.max(olderLeaves, scanner.unread);
      const assets = of.assets();
      const settled = [
        ...scanner.notes({ includeSpent: true }).filter((n) => n.received),
        ...scanner.paidToSelf(),
      ]
        .sort((a, b) => a.position - b.position)
        .map((n) => ({ ...n, value: n.note.value, assetId: n.note.assetId, pending: false }));
      const ahead = of
        .incoming()
        .filter((p) => p.blockNumber >= scanner.next)
        .map((p) => ({ ...p, pending: !of.incomingCounts }));
      return [...settled, ...ahead].reverse().flatMap((p) => {
        const token = assets.get(p.assetId);
        if (!token) return [];
        return [
          {
            id: `recv-${p.position}`,
            pending: p.pending,
            older: p.position < olderLeaves,
            amount: fromUnits(p.value, decimalsOf(token)),
            token,
            time: seconds(p.time),
            block: Number(p.blockNumber),
            ...(p.transactionHash && { hash: write.hash(p.transactionHash) }),
          },
        ];
      });
    },
    /** This account's Private Swaps, newest first. */
    swaps: (): LocalSwap[] =>
      scanner
        .swaps()
        .reverse()
        .flatMap((s) => {
          const from = tokenOf(s.tokenIn);
          const to = tokenOf(s.tokenOut);
          if (!from || !to) return [];
          return [
            {
              id: `swap-${s.position}`,
              from,
              to,
              entered: fromUnits(s.amountIn + s.swapFee, decimalsOf(from)),
              amountOut: fromUnits(s.amountOut, decimalsOf(to)),
              kept: fromUnits(s.kept, decimalsOf(to)),
              swapFee: fromUnits(s.swapFee, decimalsOf(from)),
              time: seconds(s.time),
              block: Number(s.blockNumber),
              ...(s.transactionHash && { hash: write.hash(s.transactionHash) }),
            },
          ];
        }),
    /** This account's deposits and withdrawals, newest first. */
    transfers: (): LocalTransfer[] => {
      const { crossing: across } = of;
      const waiting = new Set(scanner.openWithdrawals().map((w) => w.account));
      return scanner
        .transfers()
        .reverse()
        .flatMap((t) => {
          const token = tokenOf(t.token);
          if (!token) return [];
          const id = t.crossing && across?.accountOf(across.owner, t.crossing.salt, 'departure');
          return [
            {
              id: `move-${t.position}`,
              kind: t.kind === 'deposit' ? 'Deposit' : 'Withdraw',
              token,
              amount: fromUnits(t.amount, decimalsOf(token)),
              moorFee: fromUnits(t.fee, decimalsOf(token)),
              account: pad(t.account),
              wallet: t.order ? toBase58(t.order.receiver) : write.address(t.account),
              ...(t.order && {
                order: { account: t.account, end: of.orderEnd?.(t.account) ?? null },
              }),
              ...(t.crossing &&
                id && {
                  crossing: {
                    ...{ id, toChain: t.crossing.toChain, take: t.crossing.takeToken },
                    receiver: receiverText(t.crossing),
                    end: across!.settled.end(id),
                  },
                }),
              ...(t.via && waiting.has(t.via) && { waitingAt: t.via }),
              time: seconds(t.time),
              block: Number(t.blockNumber),
              ...(t.transactionHash && { hash: write.hash(t.transactionHash) }),
            },
          ];
        });
    },
    /**
     * What each of this account's transactions did to its private balance, oldest first: what it added less what it
     * spent, per token, so a payment and its change count once and a merge counts as nothing. Null while a note has
     * no block time, since the balance at a moment is then unknown.
     */
    moves: (): Move[] | null => {
      const assets = of.assets();
      const swapped = new Set(scanner.swaps().map((s) => s.time));
      const net = new Map<string, { time: bigint; token: LocalToken; units: bigint }>();
      const add = (time: bigint, token: LocalToken, units: bigint) => {
        const key = `${time}:${token}`;
        net.set(key, { time, token, units: (net.get(key)?.units ?? 0n) + units });
      };
      for (const n of scanner.notes({ includeSpent: true })) {
        const token = assets.get(n.note.assetId);
        if (!token || n.note.value === 0n) continue;
        if (n.time === undefined || (n.spent && n.spentTime === undefined)) return null;
        add(n.time, token, n.note.value);
        if (n.spentTime !== undefined) add(n.spentTime, token, -n.note.value);
      }
      return [...net.values()]
        .filter((m) => m.units !== 0n)
        .sort((a, b) => Number(a.time - b.time))
        .map((m) => ({
          t: Number(m.time) * 1000,
          symbol: m.token,
          amount: fromUnits(m.units, decimalsOf(m.token)),
          swap: swapped.has(m.time),
        }));
    },
  };
}
