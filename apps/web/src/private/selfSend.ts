import { depositReserve, type PreparedTransaction } from '@moor/shielded';
import {
  BaseError,
  encodeFunctionData,
  erc20Abi,
  ExecutionRevertedError,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from 'viem';

import { unanswered } from '../lib/keepAsking';
import { landed } from '../lib/landed';
import type { Eip1193 } from '../lib/onchain';
import type { PoolChain } from '../lib/poolChains';
import { sendFrom } from '../lib/walletSender';
import { gasWithRoom } from './gasLimit';
import { needGasMoney } from './gasMoney';
import type { Progress } from './localPool';
import { sendTogether, sendsTogether } from './oneConfirmation';
import { POOL_ERRORS, poolError } from './poolErrors';
import { RejectedError, UnconfirmedError, isRejection } from './refusals';

/** The router's own revert string below minOut, which has no error name to look up. */
const isTooLittle = (e: unknown) => e instanceof Error && e.message.includes('Too little received');

/** The wallet that pays for one action: the one connected at the press. */
export interface PayingWallet {
  provider: Eip1193;
  account: Address;
  wallet: WalletClient<Transport, Chain, Account>;
  /** Before every wallet request: the user can change the wallet and its network at any time. */
  ready: () => Promise<void>;
}

export interface SelfSenderOptions {
  chain: Pick<PoolChain, 'id' | 'name' | 'native'>;
  client: PublicClient;
  /** Asks again for as long as the network does not answer. */
  patient: PublicClient;
  nameOf: (token: Address) => string | null;
  wanted: () => boolean;
  /** The pool turned it down, which can be over something this page has not read yet. */
  onRefused: () => Promise<unknown>;
}

/**
 * The approvals a deposit needs, in order: the exact amount, as a rule. Tether on Ethereum refuses that while an
 * earlier approval is left, which is what a deposit given up halfway leaves behind, so there the old one is used when it
 * is enough and cleared first when it is not.
 */
async function approvalsFor(
  patient: PublicClient,
  owner: Address,
  token: Address,
  spender: Address,
  amount: bigint,
): Promise<bigint[]> {
  const left = await patient
    .readContract({
      ...{ address: token, abi: erc20Abi, functionName: 'allowance', args: [owner, spender] },
    })
    .catch((e: unknown) => {
      if (unanswered(e)) throw e;
      return 0n;
    });
  if (left === 0n) return [amount];
  try {
    await patient.call({ account: owner, to: token, data: approveData(spender, amount) });
  } catch (e) {
    if (unanswered(e)) throw e;
    if (isRevert(e)) return left >= amount ? [] : [0n, amount];
  }
  return [amount];
}

const isRevert = (e: unknown) =>
  e instanceof BaseError && !!e.walk((x) => x instanceof ExecutionRevertedError);

const approveData = (spender: Address, amount: bigint) =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] });

/** Sends proved transactions from the user's own wallet, which is then their public sender. */
export function selfSender(options: SelfSenderOptions) {
  const { chain, client, patient, wanted } = options;

  const receiptOf = (hash: Hex, progress: Progress, onReplaced?: () => void) =>
    landed(client, hash, {
      wanted,
      onSlow: () => progress(`Still waiting for ${chain.name} to confirm it`),
      ...(onReplaced && {
        onReplaced: ({ reason }) => {
          if (reason !== 'repriced') onReplaced();
        },
      }),
    });

  const confirm = async (hash: Hex, what: string, progress: Progress) => {
    const receipt = await receiptOf(hash, progress).catch((e: unknown) => {
      throw new Error(
        `${what} hasn’t gone through yet. Check it in your wallet before you try again.`,
        { cause: e },
      );
    });
    if (receipt.status !== 'success') throw new Error(`${what} failed onchain.`);
  };

  /**
   * A token deposit goes out together with its approval where the wallet can do that, in one confirmation. Anywhere else
   * the approval comes first, then a dry run so a pool refusal shows before the wallet asks, then the send. A deposit
   * takes the sender's own money, so only the connected account may send one.
   */
  const submit = async (tx: PreparedTransaction, paying: PayingWallet, progress: Progress) => {
    const { provider, account, wallet, ready } = paying;
    const anyone = tx.extData.extAmount <= 0n;
    let sender = account;
    const fromWallet = (send: (from: Address) => Promise<Hex>) =>
      sendFrom(provider, account, anyone, (from) => {
        sender = from;
        return send(from);
      });
    try {
      const call = { to: tx.to, data: tx.data, value: tx.value };
      if (tx.approval) {
        const { token: address, amount } = tx.approval;
        const token = options.nameOf(address) ?? 'token';
        await ready();
        const [reserve, together] = await Promise.all([
          depositReserve(patient, tx.to, address),
          sendsTogether(provider, account, wallet.chain.id),
        ]);
        const approvals = await approvalsFor(patient, account, address, reserve, amount);
        if (together && approvals.length > 0) {
          const sent = await sendTogether({
            ...{ chain, client, patient, wanted, paying, progress },
            calls: [
              ...approvals.map((n) => ({ to: address, data: approveData(reserve, n), value: 0n })),
              call,
            ],
            ...{ pool: tx.to, nullifier: tx.nullifiers[0] },
            settled: async (hash) => {
              const receipt = await receiptOf(hash, progress).catch((e: unknown) => {
                throw new UnconfirmedError(e);
              });
              if (receipt.status !== 'success') throw new Error('The transaction failed onchain.');
            },
          });
          if (sent) return sent;
        }
        for (const approved of approvals) {
          progress(
            approved === 0n
              ? `Clear the old ${token} approval in your wallet`
              : `Approve ${token} in your wallet`,
          );
          await ready();
          const approval = await fromWallet((from) =>
            wallet.sendTransaction({
              ...{ account: from, to: address, data: approveData(reserve, approved) },
            }),
          );
          progress('Waiting for the approval');
          await confirm(approval, `The ${token} approval`, progress);
        }
      }
      await patient.call({ account, ...call });
      // A deposit spends the wallet's own coin, up to all of it, so its gas limit stays the wallet's to set.
      const gas = tx.value === 0n ? await gasWithRoom(client, account, call) : undefined;
      progress('Confirm in your wallet');
      await ready();
      const hash = await fromWallet(async (from) => {
        if (gas) await needGasMoney(client, chain, from, gas);
        return wallet.sendTransaction({ account: from, ...call, ...(gas && { gas }) });
      });
      progress('Waiting for the network');
      let replaced = false;
      let status: 'success' | 'reverted';
      try {
        const receipt = await receiptOf(hash, progress, () => (replaced = true));
        status = receipt.status;
      } catch (e) {
        throw new UnconfirmedError(e);
      }
      // Cancelled or replaced in the wallet: its nonce went to another transaction, so this one can never land.
      if (replaced)
        throw new Error('The transaction was replaced in your wallet. Nothing was sent.');
      if (status !== 'success') throw new Error('The transaction failed onchain.');
      return { txHash: hash, sender };
    } catch (e) {
      if (e instanceof UnconfirmedError) throw e;
      if (isRejection(e)) throw new RejectedError('Rejected in the wallet.');
      const refused = poolError(e) ?? (isTooLittle(e) ? POOL_ERRORS['Too little received'] : null);
      if (refused) {
        await options.onRefused().catch(() => undefined);
        throw new Error(refused, { cause: e });
      }
      throw e;
    }
  };

  return { submit, confirm };
}
