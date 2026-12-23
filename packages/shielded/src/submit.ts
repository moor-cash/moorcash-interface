import { moorPoolAbi, moorReserveFactoryAbi } from '@moor/contracts';
import { erc20Abi, zeroAddress } from 'viem';
import type { Account, Address, Chain, Hex, PublicClient, Transport, WalletClient } from 'viem';

import type { PreparedTransaction, TransactionSubmitter } from './tx';

export class TransactionRevertedError extends Error {
  override name = 'TransactionRevertedError';
}

/** A reserve the Pool creates on first use takes deposits up to the circuit's u128 limit (ADR-0047). */
const FIRST_USE_CAP = (1n << 128n) - 1n;

/**
 * The address a token deposit must approve: the token's reserve, or, when it has none yet, the address the pool's
 * ReserveFactory will create it at in the same transaction (ADR-0047).
 */
export async function depositReserve(
  client: PublicClient,
  pool: Address,
  token: Address,
): Promise<Address> {
  const reserve = await client.readContract({
    address: pool,
    abi: moorPoolAbi,
    functionName: 'reserveOf',
    args: [token],
  });
  if (reserve !== zeroAddress) return reserve;
  const [factory, router, weth] = await Promise.all([
    client.readContract({ address: pool, abi: moorPoolAbi, functionName: 'reserveFactory' }),
    client.readContract({ address: pool, abi: moorPoolAbi, functionName: 'swapRouter' }),
    client.readContract({ address: pool, abi: moorPoolAbi, functionName: 'wrappedNative' }),
  ]);
  return client.readContract({
    address: factory,
    abi: moorReserveFactoryAbi,
    functionName: 'reserveAddress',
    args: [pool, token, FIRST_USE_CAP, router, weth],
  });
}

/**
 * Self-submission: the user's own 0x account sends Pool.transact or Pool.swap and pays the gas, so the fee lane carries dummies.
 * For a token deposit it first sets the reserve's allowance to exactly the deposit. It waits for each receipt and
 * throws if a transaction reverted. The sender is public: a self-submitted send or withdrawal links that account to
 * the transaction, which only a relayer avoids.
 */
export function walletSubmitter(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  client: PublicClient,
): TransactionSubmitter {
  const confirm = async (hash: Hex) => {
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success')
      throw new TransactionRevertedError(`transaction ${hash} reverted`);
    return hash;
  };
  return {
    async submit(tx: PreparedTransaction) {
      if (tx.approval) {
        const reserve = await depositReserve(client, tx.to, tx.approval.token);
        await confirm(
          await wallet.writeContract({
            address: tx.approval.token,
            abi: erc20Abi,
            functionName: 'approve',
            args: [reserve, tx.approval.amount],
            chain: wallet.chain,
          }),
        );
      }
      return confirm(
        await wallet.sendTransaction({
          to: tx.to,
          data: tx.data,
          value: tx.value,
          chain: wallet.chain,
        }),
      );
    },
  };
}
