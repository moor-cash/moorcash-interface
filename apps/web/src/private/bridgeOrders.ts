import {
  CANCEL_LAMPORTS,
  bridgeOrderAccount,
  bridgeOrderState,
  cancelMessage,
  firstSignature,
  fromBase58,
  lookupTables,
  sendAndConfirm,
  signedTransaction,
  solanaRpc,
  tableAddresses,
  type SolanaRpc,
} from '@moor/shielded/solana';
import type { Address, Hex, PublicClient } from 'viem';

import { BRIDGE_NODES, cancelTransaction } from '../lib/bridge';
import type { SolanaWallet } from '../lib/solanaWallet';
import type { Progress } from './localPool';
import { NotPossibleError, solanaRefusal } from './refusals';

/**
 * What became of an order at the bridge (ADR-0058), read from the two chains it is on. The bridge's own server knows this
 * too, but it would then know which orders belong to whoever is asking.
 */
const SOURCE_ABI = [
  {
    type: 'function',
    name: 'giveOrders',
    stateMutability: 'view',
    inputs: [{ type: 'bytes32' }],
    outputs: [{ type: 'uint8', name: 'status' }],
  },
] as const;
/** The money has been given to whoever delivered, or back to the order's own address. */
const CLAIMED = 2;
const GIVEN_BACK = 3;

/** For the two signatures, and what an account may not be left without. */
const WALLET_KEEPS = 910_000n;

/** `cancelled` while the money is on its way back, `returned` once it is at the order's own address again. */
export type OrderState = 'open' | 'arrived' | 'cancelled' | 'returned';

export const bridgeNode = () => solanaRpc(BRIDGE_NODES);

export function bridgeOrders({
  read,
  dlnSource,
  solana,
}: {
  read: PublicClient;
  dlnSource: Address;
  solana: SolanaRpc;
}) {
  const stateOf = async (orderId: Hex): Promise<OrderState> => {
    const status = await read.readContract({
      address: dlnSource,
      abi: SOURCE_ABI,
      functionName: 'giveOrders',
      args: [orderId],
    });
    if (status === CLAIMED) return 'arrived';
    if (status === GIVEN_BACK) return 'returned';
    const there = bridgeOrderState(await solana.account(bridgeOrderAccount(orderId)));
    if (there === 'delivered') return 'arrived';
    return there ?? 'open';
  };

  return {
    stateOf,
    /** Ends an order nobody fills. `sign` is the order's own key; the wallet pays for it and signs as well. */
    cancel: async (
      order: {
        orderId: Hex;
        orderKey: Hex;
        refundTo: Address;
        sign: (message: Uint8Array) => Uint8Array;
      },
      wallet: SolanaWallet,
      progress: Progress,
    ): Promise<string> => {
      const { orderId, orderKey, refundTo } = order;
      const payer = fromBase58(wallet.address);
      if ((await solana.balance(payer)) < CANCEL_LAMPORTS + WALLET_KEEPS)
        throw new NotPossibleError(
          'Cancelling costs about 0.037 SOL, and your Solana wallet has less than that.',
        );
      const transaction = await cancelTransaction(orderId);
      const tables = await Promise.all(
        lookupTables(transaction).map(async (table) => {
          const account = await solana.account(table);
          return [table, tableAddresses(account?.data ?? new Uint8Array())] as const;
        }),
      );
      const { blockhash, lastValidBlockHeight } = await solana.blockhash();
      const message = cancelMessage({
        transaction,
        orderId,
        orderKey,
        refundTo,
        payer,
        blockhash,
        tables: new Map(tables),
      });
      const own = order.sign(message);
      progress('Confirm in your Solana wallet');
      const [signed] = await wallet
        .sign([signedTransaction(message, [new Uint8Array(64), own])])
        .catch((e: unknown) => {
          throw solanaRefusal(e);
        });
      progress('Cancelling the swap');
      try {
        const sent = signedTransaction(message, [firstSignature(signed!), own]);
        return (await sendAndConfirm(solana, sent, lastValidBlockHeight)).signature;
      } catch (e) {
        if ((await stateOf(orderId).catch(() => 'open')) === 'arrived')
          throw new NotPossibleError('This swap has just arrived, so there is nothing to cancel.', {
            cause: e,
          });
        throw e;
      }
    },
  };
}
