import { moorPoolAbi } from '@moor/contracts';
import {
  BaseError,
  RawContractError,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';

import type { Eip1193 } from '../lib/onchain';
import { isUserRejection } from '../lib/onchain';
import { WrongSenderError, sendFrom } from '../lib/walletSender';
import type { PayingWallet, SelfSenderOptions } from './selfSend';
import { needGasMoney } from './gasMoney';
import type { Progress } from './localPool';
import { UnconfirmedError } from './refusals';
import { ONE_CONFIRMATION } from '../lib/features';

/** Time for a wallet to say what it can do. One that stays silent is asked in the ordinary way. */
const ANSWER_MS = 2_000;
/** When a wait is long enough to say something about it, and when nobody can tell any more. */
const SLOW_MS = 30_000;
const LANDING_MS = 180_000;
/** The wallet's account could be made ready for it, and its owner said no (EIP-5792). */
const UPGRADE_DECLINED = 5750;
const DECLINED_KEY = 'moor.oneConfirmation.declined';

export type Call = { to: Address; data: Hex; value: bigint };

const sleep = (ms: number) => new Promise<null>((done) => setTimeout(() => done(null), ms));

const declinedFor = (chainId: number, account: Address) => `${chainId}:${account.toLowerCase()}`;
const declined = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(DECLINED_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
function rememberDeclined(entry: string) {
  try {
    localStorage.setItem(DECLINED_KEY, JSON.stringify([...new Set([...declined(), entry])]));
  } catch {
    // Without storage the wallet simply offers it again next time.
  }
}

/** Wallets that left the question open, so each costs the wait only once a visit. */
const silent = new WeakSet<Eip1193>();

type Abilities = Record<string, { atomic?: { status?: string } } | undefined>;

/** Whether the wallet can send several calls as one transaction from this account on this network. */
export async function sendsTogether(
  provider: Eip1193,
  account: Address,
  chainId: number,
): Promise<boolean> {
  if (!ONE_CONFIRMATION || silent.has(provider)) return false;
  const asked = provider
    .request({ method: 'wallet_getCapabilities', params: [account, [toHex(chainId)]] })
    .then(
      (said) => ({ said: said as Abilities | null }),
      () => ({ said: null }),
    );
  const answer = await Promise.race([asked, sleep(ANSWER_MS)]);
  if (!answer) silent.add(provider);
  const on = (id: number) =>
    Object.entries(answer?.said ?? {}).find(([key]) => Number(key) === id)?.[1]?.atomic?.status;
  // 0 stands for every network.
  const status = on(chainId) ?? on(0);
  if (status === 'ready') return !declined().includes(declinedFor(chainId, account));
  return status === 'supported';
}

/**
 * The gas the calls use one after the other, tried on the node so that a refusal shows before the wallet asks. Null
 * when the node cannot try them or does not say why they fail.
 */
async function tryTogether(client: PublicClient, account: Address, calls: Call[]) {
  const [block] = await client
    .simulateBlocks({ blocks: [{ calls: calls.map((call) => ({ account, ...call })) }] })
    .catch(() => []);
  if (!block) return null;
  const failed = block.calls.find((call) => call.status !== 'success');
  if (!failed) return block.calls.reduce((sum, call) => sum + call.gasUsed, 0n);
  if (!failed.data || failed.data === '0x') return null;
  throw new RawContractError({ data: failed.data });
}

type Word = { status: number; hash: Hex | null };

/** What the wallet says became of the calls, asked again on every look. Null until it says anything. */
function wordOf(provider: Eip1193, id: string): () => Word | null {
  let word: Word | null = null;
  let asking = false;
  return () => {
    if (!asking) {
      asking = true;
      void provider
        .request({ method: 'wallet_getCallsStatus', params: [id] })
        .then((said) => {
          const { status, receipts } = said as {
            status?: unknown;
            receipts?: { transactionHash?: Hex }[];
          };
          if (typeof status === 'number')
            word = { status, hash: receipts?.at(-1)?.transactionHash ?? null };
        })
        .catch(() => undefined)
        .finally(() => (asking = false));
    }
    return word;
  };
}

export interface Together extends Pick<
  SelfSenderOptions,
  'chain' | 'client' | 'patient' | 'wanted'
> {
  paying: PayingWallet;
  /** The approval and the deposit after it. */
  calls: Call[];
  /** The deposit's own mark on chain: the pool lists it once the deposit is in. */
  pool: Address;
  nullifier: bigint;
  /** Fails when the transaction did, or when nobody can tell. */
  settled: (hash: Hex) => Promise<void>;
  progress: Progress;
}

/**
 * Sends an approval and its deposit as one transaction, confirmed once in the wallet (EIP-5792; a plain account does it
 * through EIP-7702). All of it goes through or none. Null, with nothing sent, when it cannot be done here after all.
 */
export async function sendTogether(
  what: Together,
): Promise<{ txHash: Hex; sender: Address } | null> {
  const { chain, client, patient, wanted, calls, progress } = what;
  const { provider, account, wallet, ready } = what.paying;
  const [gas, since] = await Promise.all([
    tryTogether(client, account, calls),
    patient.getBlockNumber(),
  ]);
  if (gas === null) return null;
  await needGasMoney(client, chain, account, (gas * 3n) / 2n);
  progress('Confirm in your wallet');
  await ready();
  let id: string;
  try {
    ({ id } = await sendFrom(provider, account, false, (from) =>
      wallet.sendCalls({ account: from, chain: wallet.chain, calls, forceAtomic: true }),
    ));
  } catch (e) {
    const upgradeDeclined =
      e instanceof BaseError && !!e.walk((x) => (x as { code?: number }).code === UPGRADE_DECLINED);
    if (upgradeDeclined) rememberDeclined(declinedFor(wallet.chain.id, account));
    else if (isUserRejection(e) || e instanceof WrongSenderError) throw e;
    return null;
  }
  progress('Waiting for the network');

  const inPool = () =>
    patient
      .getContractEvents({
        ...{ address: what.pool, abi: moorPoolAbi, eventName: 'NullifierSpent' },
        ...{ args: { nullifier: what.nullifier }, fromBlock: since },
      })
      .then(
        ([event]) => event?.transactionHash ?? null,
        () => null,
      );
  const word = wordOf(provider, id);
  const slow = setTimeout(() => progress(`Still waiting for ${chain.name} to confirm it`), SLOW_MS);
  const until = Date.now() + LANDING_MS;
  try {
    for (;;) {
      // Taken before the pool is asked, so a no from the wallet is never older than the pool's own answer.
      const said = word();
      const txHash = await inPool();
      if (txHash) return { txHash, sender: account };
      if (said && said.status >= 200 && said.status < 300 && said.hash) {
        await what.settled(said.hash);
        return { txHash: said.hash, sender: account };
      }
      if (said && said.status >= 500) throw new Error('The transaction failed onchain.');
      if (said && said.status >= 400)
        throw new Error('Your wallet didn’t send it. Nothing was deposited.');
      if (!wanted() || Date.now() > until)
        throw new UnconfirmedError(new Error('neither the pool nor the wallet names it'));
      await sleep(client.pollingInterval);
    }
  } finally {
    clearTimeout(slow);
  }
}
