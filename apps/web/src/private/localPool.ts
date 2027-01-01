import {
  FeeNoteError,
  InsufficientFundsError,
  InvalidAddressError,
  NATIVE_FEE_KEY,
  RelayClient,
  RelayError,
  TransactionBuilder,
  PaidNames,
  WithdrawalLog,
  KEY_ROOT_MESSAGE,
  accountImplementationOf,
  deriveShieldedKeys,
  depositBuilder,
  evmChain,
  feeAccountAddress,
  feePartOf,
  feeTermsJson,
  poolReader,
  signUsername,
  solanaOrderCalldata,
  tokenAssetId,
  workerNoteFinder,
  workerProver,
  decodeAddress,
  encodeAddress,
  type FeeForwarderRef,
  type ForwardedFee,
  type FeeIncrease,
  type FeeLaneTerms,
  type FeeTerms,
  type OpenWithdrawal,
  type PaidName,
  type PreparedTransaction,
  type ProveStage,
  type RankedRelayer,
  type RelayProgress,
  type RelayerListing,
  type SwapPlan,
  type UsernameStatement,
} from '@moor/shielded';
import { moorRelayFeesAbi, moorPoolAbi, moorRelayAbi, moorReserveAbi } from '@moor/contracts';
import { swapFeeOf } from '@moor/circuits';
import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  getAddress,
  isAddressEqual,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { NO_ROUTE, TOO_LARGE, priceOf } from '../lib/market';
import { solanaTokenPrice } from '../lib/prices';
import { silentLine, unanswered, untilAnswered } from '../lib/keepAsking';
import { nodes } from '../lib/nodes';
import { matchWalletChain, nodesOf, type Eip1193 } from '../lib/onchain';
import type { PoolChain } from '../lib/poolChains';
import { addCustomToken, customTokenAt, readToken } from '../lib/tokens';
import { accountHistory } from './accountHistory';
import { aheadSlot } from './ahead';
import { depositor } from './deposits';
import { LEAST_GAS, needGasMoney } from './gasMoney';
import { launchpadRoute } from './launchpads';
import {
  feeSaleOf,
  hopsPayingFee,
  outputAfterFee,
  priceSale,
  salePath,
  type FeeVenue,
  type RouteFee,
} from './feeRoute';
import { bestRoute, quoteLegs, type Route } from './route';
import { markBypassing, relayedThrough, wentThroughRouter } from '../lib/bypass';
import { refreshRegistry, setRelayerAside } from '../lib/registry';
import { afterWork } from '../lib/busy';
import { waitText } from '../lib/catchUp';
import { scanDelay } from '../lib/countdown';
import { senderNow, sendFrom, walletTransport } from '../lib/walletSender';
import { fromUnits, toUnits } from '../lib/units';
import { FeeNoteShort, smallerAmountHelps } from './feeNoteShort';
import { depositLimit, POOL_ERRORS } from './poolErrors';
import { keyRootChainId } from './keyRootChain';
import { lastSeen, newestSeen } from './lastSeen';
import { lookOut } from './lookOut';
import { mainAddressOf } from './mainAddress';
import { networkOf, takeHistory } from './poolHistory';
import { openScan } from './openScan';
import { localPlan, paymentPlanner, type PaidFrom } from './paymentPlan';
import { paymentSteps, type Sent, type Way } from './paymentSteps';
import { poolTokensOf } from './poolTokens';
import { NotPossibleError, RejectedError, UnconfirmedError, isRejection } from './refusals';
import { scanKernel } from './scanKernel';
import { selfSender, type PayingWallet } from './selfSend';
import { stillPaying } from './stillPaying';
import { UnfinishedSwapStore, followUpSeen, type UnfinishedSwap } from './unfinishedSwap';
import { walletRoot, type Owner } from './walletRoot';

/**
 * The Moor engine for one deployed pool (poolChains.ts): keys from a wallet signature, a scanner over the pool's
 * events, and deposits, private sends, withdrawals and Private Swaps proved in a worker with the chain's proving key
 * (the ceremony's on Robinhood Chain, the UNSAFE test key on the local chain). Sends, withdrawals and swaps go through
 * a relayer when one is picked, otherwise from the connected wallet. Swaps trade any token with a Uniswap v2, v3 or
 * hook-less v4 pool through the pool's SwapAdapter, routed by on-chain quotes (route.ts, ADR-0047), or through the
 * TEST-ONLY fixed-price router on a plain local chain. The scan (notes, tree, sent history) is kept in IndexedDB, sealed with a key from the viewing keys, so a
 * reload resumes where it stopped; the keys themselves are never stored and come back from the signature.
 */

export { KEY_ROOT_MESSAGE };

export type Progress = (note: string) => void;
/** The native coin's symbol, a listed token's, or the label of a token added by address (tokens.ts). */
export type LocalToken = string;
export type LocalBalances = Partial<Record<LocalToken, number>>;
/** `proofs` counts every proof the action needed: merges, the action itself and any follow-up sends. */
export type Done = {
  proofSeconds: number;
  /** As this chain writes it. */
  txHash: string;
  relayer: string | null;
  /** The account the wallet sent it from; not set when a relayer did. */
  sender?: string;
  proofs: number;
  /** What a withdrawal left for its recipient, once the Moor fee and the relayer's part came out of it. */
  received?: number;
  /** The one-time address where the relayer left the withdrawal instead of passing it on: see `waitingWithdrawals`. */
  waiting?: Address;
};
/** A withdrawal that left the pool and still has to be passed on to its recipient. */
export type WaitingWithdrawal = {
  id: Address;
  recipient: Address;
  token: LocalToken;
  amount: number;
  /** The connected wallet is the recipient, so it can take everything without paying a fee. */
  own: boolean;
  /** Everything the recipient needs to claim it, as JSON. */
  details: string;
};
/**
 * How a payment spends the notes: `merges` extra transactions first when more than two notes are needed.
 * `mixesLabels`: the notes come from more than one deposit, so the result can no longer be shown to come from one
 * deposit in a published set (ADR-0034).
 */
export type LocalPlan = {
  notes: number;
  merges: number;
  mixesLabels: boolean;
  /** Set when the relayers are paid in the token that moves; null when a private ETH note pays them. */
  ownFee: OwnFee | null;
  /**
   * What the note pays on top, once and in the native coin: on Solana a wallet needs an account for each token, and a
   * relayer that makes the missing one is paid for it.
   */
  accountFee?: number;
};
/** Relayer fees paid in the token that moves (ADR-0049), in that token. */
export type OwnFee = {
  /** Comes out of what a withdrawal's recipient gets. */
  fromPaid: number;
  /** Comes from the balance beside the amount entered: a send's own fee, and that of every merge. */
  onTop: number;
};
/** A payment to someone else's Moor address, recovered from the chain with the outgoing viewing key. */
export type LocalSent = {
  id: string;
  to: string;
  amount: number;
  token: LocalToken;
  time: number | null;
  block: number;
  /** The transaction, from the same log read as the rest; scans saved before it was kept have none. */
  hash?: string;
  viaSwap: boolean;
};
/** A payment someone else made to this account. */
export type LocalReceived = {
  id: string;
  /** On the chain, but in a block the scan still stays behind: it shows, and cannot be spent yet. */
  pending: boolean;
  /** From a part of the pool that was looked through only after the balance was open. */
  older: boolean;
  amount: number;
  token: LocalToken;
  time: number | null;
  block: number;
  hash?: string;
};
/** A deposit or withdrawal of this account, from the pool's public reserve events. */
export type LocalTransfer = {
  id: string;
  kind: 'Deposit' | 'Withdraw';
  token: LocalToken;
  /** What reached the private balance, or what left it with the Moor fee. */
  amount: number;
  moorFee: number;
  /** The wallet that deposited, or the one the withdrawal is for. */
  wallet: string;
  /** The one-time address the money still waits at: see `waitingWithdrawals`. */
  waitingAt?: Address;
  /** A withdrawal that is a swap to Solana: `wallet` is there, and `end` is null until its money arrives or comes back. */
  order?: { account: Address; end: 'arrived' | 'back' | null };
  time: number | null;
  block: number;
  hash?: string;
};
/** What a mined transaction cost: its block, and the gas burned in the native coin. */
export type LocalReceipt = { block: number; gas: number };
/** One of this account's Private Swaps, from the pool's public SwapExecuted event and its own notes. */
export type LocalSwap = {
  id: string;
  from: LocalToken;
  to: LocalToken;
  entered: number;
  amountOut: number;
  kept: number;
  /** The 0.20% swap fee, in the token sold. */
  swapFee: number;
  time: number | null;
  block: number;
  hash?: string;
};
/** The venue's price for the amount entered, after the 0.20% swap fee comes out of it. */
export type LocalQuote = {
  amountOut: bigint;
  out: number;
  swapFee: number;
  /** Which pools the swap goes through, as the review shows it; null on the test router. */
  route: string | null;
  /** The route pays the relayer, and `amountOut` is what is left after it. */
  paysRelayer: boolean;
  /** Set where the relayer takes its fee out of the amount, in the coin sold: how much of it that is. */
  relayerTakes?: number;
};
/** A Private Swap as the review shows it: who is paid inside the swap's proof and who by follow-up sends. */
export type LocalSwapPlan = LocalPlan & {
  /** The route pays the relayer, so the swap itself needs no private ETH. */
  inRoute: boolean;
  inProof: number;
  followUps: number;
  followUpSends: number;
  change: number;
};
export type LocalSwapParams = {
  from: LocalToken;
  to: LocalToken;
  /** The amount entered, as typed. */
  amount: string;
  minOut: bigint;
  recipients: { to: string; amount: string }[];
};
/** Where a Private Swap is: combining notes, the swap itself, then each follow-up send. */
export type SwapStep = { phase: 'merge' | 'swap' | 'followUp'; index: number; total: number };
/**
 * The swap went through but some follow-up sends did not. `retry` syncs, then pays only the recipients not yet seen
 * paid; while an earlier send may still land it throws this error again instead. It can be called again.
 */
export class FollowUpsUnpaidError extends Error {
  readonly swapDone: Done;
  readonly unpaid: number;
  readonly retry: (progress: Progress) => Promise<Done>;
  /** A send to some of them went out but is not confirmed: it may still land, so the retry waits for it. */
  readonly pending: boolean;
  constructor(
    swapDone: Done,
    unpaid: number,
    retry: (progress: Progress) => Promise<Done>,
    pending: boolean,
    options?: ErrorOptions,
  ) {
    super(
      pending
        ? `The swap went through, but ${unpaid} recipient${unpaid > 1 ? 's are' : ' is'} not confirmed paid. A private send went out and may still land, so Moor waits for it before paying anyone again.`
        : `The swap went through, but ${unpaid} recipient${unpaid > 1 ? 's were' : ' was'} not paid yet.`,
      options,
    );
    this.swapDone = swapDone;
    this.unpaid = unpaid;
    this.retry = retry;
    this.pending = pending;
  }
}

/** Only an unfinished payment is a recovery result; a failed check must remain an error. */
export async function checkedUnfinishedFollowUp(
  check: () => Promise<Done>,
): Promise<FollowUpsUnpaidError | null> {
  try {
    await check();
    return null;
  } catch (error) {
    if (error instanceof FollowUpsUnpaidError) return error;
    throw error;
  }
}
/**
 * Submit through these relayers, tried in this order (the draw the review showed). `confirmFeeIncrease` asks the
 * user before a later relayer charges more.
 */
export type LocalRelay = {
  order: { address: string }[];
  confirmFeeIncrease: (increase: {
    previousFee: number;
    newFee: number;
    /** What the fee is paid in, when that is not the chain's own coin. */
    token?: LocalToken;
    relayer: string;
  }) => Promise<boolean>;
};

/**
 * The test router names every pool fee tier the same, so one v3 hop at the 0.30% tier stands for any route. A Uniswap
 * route is the one its quote found best (route.ts).
 */
const TEST_FEE = 3000;

/** Threads that look for the account's notes in a long scan; one is left for the page. A short one starts fewer. */
const NOTE_WORKERS = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));

/** How long a priced sale for the relayer fee stands before it is quoted again. */
const SALE_QUOTE_MS = 15_000;

const TEST_ROUTER_ABI = [
  {
    type: 'function',
    name: 'quote',
    stateMutability: 'view',
    inputs: [
      { name: 'tokenIn', type: 'address' },
      { name: 'tokenOut', type: 'address' },
      { name: 'amountIn', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const;

const STAGE_NOTES: Record<ProveStage, string> = {
  loading: 'Loading the proving key',
  witness: 'Preparing proof',
  proving: 'Proving',
};

/** An open private balance: this engine's, or Solana's (solanaPool.ts), which answers to the same calls. */
export type LocalPool = Awaited<ReturnType<typeof openLocalPool>>;
/** What a deposit takes. It is there before the pool is, since a deposit spends nothing. */
export type Deposits = ReturnType<typeof depositor> & {
  /** Fetches the proving files now, so the first proof does not wait for them. */
  loadProver: () => void;
  /**
   * The block and gas of a transaction this account just sent or had relayed. Only ever asked for the hash of the
   * user's own action, which the RPC already saw submitted, so it tells the RPC nothing new.
   */
  receipt: (hash: string) => Promise<LocalReceipt>;
};

/**
 * Past the signature: the pool is being read, no node answers and it is asked for again, or two nodes tell different
 * things and no figure counts until they agree.
 */
export type OpeningStep = 'reading' | 'silent' | 'checking';
type Opening = {
  /** False once nobody waits for this pool any more, which ends the asking. */
  wanted?: () => boolean;
  onStep?: (step: OpeningStep) => void;
  /**
   * The figures of a balance that is open may be wrong, or can no longer be brought up to date. It has to be closed;
   * opening it again shows none until they are settled.
   */
  onDoubt?: () => void;
  /**
   * What the balance was when this device, or another one of the account, last read it. It can be out of date, so it is
   * only to look at until the balance itself is open.
   */
  onSeen?: (balances: LocalBalances) => void;
  /** The wallet can pay in from here on, while the balance itself is still being read. */
  onDeposits?: (deposits: Deposits) => void;
  /** False opens from the sealed root only: the wallet is never asked without a press. */
  mayAsk?: boolean;
  /**
   * The EVM wallet beside an owner that has only a Solana account (ADR-0070): it pays the deposits here, and the gas
   * of what no relayer sends. Asked for at every use, since it can be added or changed while the balance is open.
   */
  payer?: () => Payer | null;
};
type Payer = { address: string; provider: Eip1193 };

/**
 * Asks the wallet for the key-root signature, derives this chain's keys and scans the pool once. Whether a wallet not
 * known for it signs the same way each time is checked later, by `confirmKeys`, before anything can be paid into the
 * keys.
 */
export async function openLocalPool(
  chain: PoolChain,
  owner: Owner,
  listRelayers: () => readonly RelayerListing[] = () => [],
  rpcUrl: string = chain.rpc,
  /** The registry's relay router for this chain; a relayer that sends around it is not offered again. */
  relayRouter: string | null | Promise<string | null> = null,
  {
    wanted = () => true,
    onStep = () => undefined,
    onDoubt = () => undefined,
    onDeposits = () => undefined,
    onSeen = () => undefined,
    mayAsk = true,
    payer = () => null,
  }: Opening = {},
) {
  const network = networkOf(chain, rpcUrl);
  const payingWallet = owner.kind === 'evm' ? () => owner : payer;
  let closed = false;
  let opened = false;
  let disputed = false;
  let onSilent = () => onStep(disputed ? 'checking' : 'silent');
  const asked = nodesOf(chain.id, rpcUrl);
  const client = createPublicClient({
    chain: network,
    transport: nodes(asked),
    pollingInterval: chain.id === 'local' ? 250 : 1_000,
  });
  // A route quote asks about twenty pools at once, so it goes in a few batched requests, each given time for a node
  // that has to fetch pool state first (a fork, a cold public node).
  const quoteClient = createPublicClient({
    chain: network,
    transport: nodes(asked, { batch: { batchSize: 8 }, timeout: 30_000 }),
  });
  /** The wallet that pays for one action. Taken at the press, so another one connected meanwhile does not finish it. */
  const paying = (): PayingWallet => {
    const now = payingWallet();
    if (!now) throw new NotPossibleError(`Connect an EVM wallet to pay from it on ${chain.name}.`);
    const { provider } = now;
    const account = getAddress(now.address);
    return {
      provider,
      account,
      wallet: createWalletClient({
        account,
        chain: network,
        transport: walletTransport(provider),
      }),
      ready: async () => {
        const check = () => stillPaying(account, { closed, payer: payingWallet()?.address });
        check();
        await matchWalletChain(provider, chain.id, chain.name, chain.native);
        check();
      },
    };
  };

  /** How an action goes out. Called first of all, before anything the person could change the wallet during. */
  const wayOf = (relay: LocalRelay | null | undefined): Way<PayingWallet> =>
    relay ? { relay } : { relay: null, wallet: paying() };

  const keyRoot = await walletRoot({ owner, rootChainId: keyRootChainId(chain), mayAsk });
  const keys = deriveShieldedKeys(keyRoot.root, evmChain(chain.chainId));

  const showSeen = newestSeen(chain, (balances) => {
    if (!opened && !closed) onSeen(balances);
  });
  const storeOptions = { keys, pool: chain.pool };
  // A store that cannot be read is the scan's to deal with.
  lastSeen(storeOptions).then(showSeen, () => undefined);

  onStep('reading');
  const history = takeHistory(chain, rpcUrl);
  history.follow({
    wanted: () => !closed && (opened || wanted()),
    onMiss: () => onSilent(),
    onAnswer: () => onStep(disputed ? 'checking' : 'reading'),
    onDispute: () => {
      disputed = true;
      onStep('checking');
    },
  });
  const { patient } = history;
  const pool = await history.context();
  const named = await relayRouter;
  const router = named ? getAddress(named) : undefined;
  // Neither waits for the scan, nor holds it up.
  const readForwarder = router ? forwarderOf(patient, router, chain) : null;
  // Every token that already has a reserve here becomes known before the first balance read, so notes of a token
  // someone swapped into for this account show up without adding it by hand. A failure only leaves them unnamed.
  const namedTokens = discoverTokens(patient, chain, pool.address).catch(() => undefined);
  // The worker keeps the proving key after its first proof; the progress line follows the step it is on.
  let onStage: (stage: ProveStage) => void = () => {};
  let stageNow: ProveStage = 'loading';
  const prover = workerProver({
    worker: new Worker(new URL('./prover.worker.ts', import.meta.url), { type: 'module' }),
    wasm: chain.proving.wasm,
    zkey: chain.proving.zkey,
    onProgress: (stage) => {
      stageNow = stage;
      onStage(stage);
    },
  });
  const poolTokens = () => poolTokensOf(chain);
  const tokens = (): LocalToken[] => [chain.native, ...poolTokens().map((t) => t.symbol)];
  const tokenAddress = (token: LocalToken): Address => {
    if (token === chain.native) return zeroAddress;
    const found = poolTokens().find((t) => t.symbol === token);
    if (!found)
      throw new Error(
        `${token} is not a token Moor knows on ${chain.name}. Add it by address first.`,
      );
    return found.address;
  };
  const decimalsOf = (token: LocalToken) =>
    token === chain.native ? 18 : (poolTokens().find((t) => t.symbol === token)?.decimals ?? 18);
  const tokenOf = (address: Address): LocalToken | null =>
    tokens().find((t) => tokenAddress(t).toLowerCase() === address.toLowerCase()) ?? null;
  const units = (token: LocalToken, amount: string) => toUnits(amount, decimalsOf(token));

  const unproved = (e: unknown) => {
    if (unanswered(e))
      return new Error(`Can’t reach ${chain.name} right now. Nothing was sent.`, { cause: e });
    if (e instanceof RangeError)
      return new Error(`Moor can't build that: ${e.message}.`, { cause: e });
    return new Error(
      `The proof failed: ${e instanceof Error ? e.message : String(e)}. Nothing was sent.`,
      { cause: e },
    );
  };

  /** Unknown until the scan is done. */
  let holdsPayment = () => false;
  const keysChecked = () => keyRoot.isChecked(holdsPayment);
  /** Has the wallet sign the key message a second time, unless it is known to sign it the same way (ADR-0026 W1). */
  const confirmKeys = () => (keysChecked() ? Promise.resolve() : keyRoot.confirm(() => closed));

  /** Builds and proves; the time covers note selection, encryption and the proof, as the user waits for it. */
  const timed = async (progress: Progress, build: () => Promise<PreparedTransaction>) => {
    onStage = (stage) => progress(STAGE_NOTES[stage]);
    const start = performance.now();
    try {
      const tx = await build();
      return { tx, proofSeconds: (performance.now() - start) / 1000 };
    } finally {
      onStage = () => {};
    }
  };

  const reserveOf = (token: Address) =>
    patient.readContract({
      address: pool.address,
      abi: moorPoolAbi,
      functionName: 'reserveOf',
      args: [token],
    });
  /** Null for a token with no reserve yet: the pool creates one, with no cap of its own, on the first deposit. */
  const depositCap = async (token: Address) => {
    const reserve = await reserveOf(token);
    if (reserve === zeroAddress) return null;
    return patient.readContract({
      address: reserve,
      abi: moorReserveAbi,
      functionName: 'depositCap',
    });
  };

  const sendOwn = selfSender({
    ...{ chain, client, patient },
    nameOf: tokenOf,
    wanted: () => !closed,
    onRefused: () => onRefused(),
  });
  let onRefused = (): Promise<unknown> => Promise.resolve();
  /** A root to deposit over: any the pool has had will do. */
  let poolRoot = (): Promise<bigint> =>
    patient.readContract({ address: pool.address, abi: moorPoolAbi, functionName: 'currentRoot' });
  const ahead = aheadSlot();
  const deposits: Deposits = {
    ...depositor({
      chain: chain.id,
      paying,
      ahead,
      build: depositBuilder({ keys, pool, prover }),
      root: () => poolRoot(),
      addressOf: tokenAddress,
      units,
      limit: async (token, amount) => {
        const cap = await depositCap(tokenAddress(token));
        return cap === null ? null : depositLimit(amount, cap, decimalsOf(token), token);
      },
      keysChecked,
      confirmKeys,
      prove: (progress, build) =>
        timed(progress, build).catch((e: unknown) => {
          throw unproved(e);
        }),
      onStillProving: () => onStage(stageNow),
      submit: sendOwn.submit,
    }),
    loadProver: () => prover.load(),
    receipt: async (hash: string): Promise<LocalReceipt> => {
      const r = await client.getTransactionReceipt({ hash: hash as Hex });
      return {
        block: Number(r.blockNumber),
        gas: fromUnits(r.gasUsed * r.effectiveGasPrice, 18),
      };
    },
  };
  onDeposits(deposits);
  const notes = workerNoteFinder({
    spawn: () => new Worker(new URL('./notes.worker.ts', import.meta.url), { type: 'module' }),
    workers: NOTE_WORKERS,
    keys,
    loadKernel: scanKernel,
  });
  const letGo = () => {
    ahead.drop();
    prover.terminate();
    notes.close();
  };
  // Pages read before the connection went are saved, so each try goes on from there.
  const { store, scanner, keep, show } = await untilAnswered(
    () =>
      openScan({
        ...{ keys, domain: pool.domain, history, notes, chain, rpcUrl },
        store: storeOptions,
        onSaved: showSeen,
        onDoubt: () => {
          if (!closed) onDoubt();
        },
      }),
    { wanted, onMiss: () => onSilent() },
  ).catch((e: unknown) => {
    // A deposit that began meanwhile goes on to its end.
    afterWork(letGo);
    throw e;
  });
  holdsPayment = () => scanner.notes({ includeSpent: true }).length > 0;
  poolRoot = () => Promise.resolve(scanner.tree.root);
  onRefused = () => scanner.sync();
  // From here on each scan reads a few new blocks.
  history.source.forget();
  const forwarder = await readForwarder;
  const withdrawals = await WithdrawalLog.open(storeOptions);
  const paidNames = await PaidNames.open(storeOptions);
  const unfinished = await UnfinishedSwapStore.open(storeOptions).catch(() => null);
  let unfinishedJob = (await unfinished?.load()) ?? null;
  const saveUnfinished = async (next: UnfinishedSwap) => {
    if (!unfinished) throw new Error('Private storage is unavailable. The swap was not sent.');
    await unfinished.save(next);
    unfinishedJob = next;
  };
  const clearUnfinished = async () => {
    await unfinished?.clear();
    unfinishedJob = null;
  };

  const builder = new TransactionBuilder({
    keys,
    pool,
    scanner,
    prover,
    holds: await store.loadHolds(),
    // Saved so a reload in the middle of a payment does not pick the notes it is already spending.
    onHoldsChange: (holds) => void store.saveHolds(holds).catch(() => undefined),
  });
  /** The pool's swap router, the SwapAdapter, read once: launchpad quotes simulate their path through it. */
  let adapter: Promise<Address> | null = null;
  const adapterAddress = () =>
    (adapter ??= client
      .readContract({ address: pool.address, abi: moorPoolAbi, functionName: 'swapRouter' })
      .catch((e: unknown) => {
        // A failed read must not stand as the answer for the rest of the visit.
        adapter = null;
        throw e;
      }));
  /** The route each pair and amount last quoted best at, so the swap takes the route its quote showed. */
  const bestRoutes = new Map<string, Route & { amountIn: bigint; pays: RouteFee | null }>();
  const routeKey = (from: LocalToken, to: LocalToken, entered: bigint) =>
    `${from}>${to}:${entered}`;
  /** Planning only counts notes, so any route will do; the swap itself refuses to run without its quote's route. */
  const routeOf = (
    from: LocalToken,
    to: LocalToken,
    entered: bigint,
    forSwap: boolean,
    /** Set when the route pays the relayer this much. */
    fee = 0n,
  ) => {
    const venue = chain.swap;
    if (venue?.kind !== 'uniswap') return { fees: [TEST_FEE] };
    const route = bestRoutes.get(routeKey(from, to, entered));
    if (!route) {
      if (forSwap) throw new Error('Get a price quote before you swap.');
      return { fees: [TEST_FEE] };
    }
    const hops =
      fee > 0n && route.pays && router
        ? hopsPayingFee({
            venue,
            relayRouter: router,
            route,
            tokenIn: routerToken(from),
            tokenOut: routerToken(to),
            amountIn: route.amountIn,
            fee,
            how: route.pays,
          })
        : route.hops;
    return { hops, via: route.via };
  };
  const assetMap = () =>
    new Map(
      tokens().map((t) => [
        t === chain.native ? pool.feeAsset : tokenAssetId(pool.chain, tokenAddress(t)),
        t,
      ]),
    );
  const assetOf = (token: LocalToken) =>
    token === chain.native ? pool.feeAsset : tokenAssetId(pool.chain, tokenAddress(token));
  /**
   * An amount to spend. The page shows balances as numbers, which drop the last digits of an 18-decimal token, so an
   * amount that reads as the same number as the balance means all of it: no dust stays and no unit too many is asked for.
   */
  const spendUnits = (token: LocalToken, amount: string) => {
    const balance = scanner.balance(assetOf(token));
    return Number(amount) === fromUnits(balance, decimalsOf(token))
      ? balance
      : units(token, amount);
  };

  const mainAddress = mainAddressOf(keys);

  /** Whether a transaction that has not been scanned yet still holds notes of `token`, or of any token. */
  const settling = (token?: LocalToken) => {
    const { holds } = builder;
    return scanner
      .notes()
      .some((n) => holds.has(n.nullifier) && (!token || n.note.assetId === assetOf(token)));
  };

  const readable = (e: unknown) => {
    if (e instanceof NotPossibleError || e instanceof FeeNoteShort) return e;
    if (e instanceof FeeNoteError)
      return new FeeNoteShort(
        smallerAmountHelps(
          scanner
            .notes()
            .filter((n) => n.note.assetId === pool.feeAsset)
            .map((n) => n.note.value),
          e.amount,
        ),
        chain.native,
        { cause: e },
      );
    if (e instanceof InsufficientFundsError)
      return new Error(
        settling()
          ? `Your last transaction is still settling. Try again in ${waitText(chain.id)}.`
          : 'Not enough in your private balance for that.',
        { cause: e },
      );
    if (e instanceof InvalidAddressError)
      return new Error("That Moor address isn't valid on this network.", { cause: e });
    if (e instanceof RelayError) return new Error(relayMessage(e), { cause: e });
    return unproved(e);
  };

  const planned = <T>(plan: () => T): T => {
    try {
      return plan();
    } catch (e) {
      throw readable(e);
    }
  };
  const wei = (relayFee: number) => (relayFee > 0 ? toUnits(relayFee.toFixed(18), 18) : 0n);

  /** The token's address as the router knows it: WETH stands for the native coin. */
  const routerToken = (token: LocalToken): Address =>
    token === chain.native && chain.swap ? chain.swap.weth : tokenAddress(token);

  /**
   * The best route between two router-side tokens: Uniswap's plain pools, or a launchpad curve or hooked pool when
   * either side is a Pons token.
   */
  const quoteRoute = async (tokenIn: Address, tokenOut: Address, amountIn: bigint) => {
    const venue = chain.swap;
    if (venue?.kind !== 'uniswap') return null;
    const typed = (a: Address, b: Address, amount: bigint) =>
      bestRoute(quoteClient, venue, a, b, amount);
    const { pons } = venue;
    if (!pons) return typed(tokenIn, tokenOut, amountIn);
    const [plain, launchpad] = await Promise.all([
      typed(tokenIn, tokenOut, amountIn),
      adapterAddress()
        .then((at) =>
          launchpadRoute(quoteClient, { ...venue, pons }, at, tokenIn, tokenOut, amountIn, typed),
        )
        .catch((e: unknown) => {
          if (e instanceof Error && e.message === TOO_LARGE) return 'too-large' as const;
          throw e;
        }),
    ]);
    if (launchpad === 'too-large') {
      if (!plain) throw new Error(TOO_LARGE);
      return plain;
    }
    if (!plain || !launchpad) return plain ?? launchpad;
    return launchpad.amountOut > plain.amountOut ? launchpad : plain;
  };

  /**
   * The best route for a swap that also pays `fee`, with what is left to come out (ADR-0049 T2): from the WETH it goes
   * through, or by selling a little of the token sold, else of the token bought. Null when none of these covers it.
   */
  const routePaying = async (
    venue: FeeVenue & Parameters<typeof quoteLegs>[1],
    tokenIn: Address,
    tokenOut: Address,
    amountIn: bigint,
    fee: bigint,
  ): Promise<(Route & { pays: RouteFee }) | null> => {
    const isWeth = (a: Address) => a.toLowerCase() === venue.weth.toLowerCase();
    if (isWeth(tokenIn)) {
      const rest = amountIn > fee ? await quoteRoute(tokenIn, tokenOut, amountIn - fee) : null;
      return rest && { ...rest, pays: { from: 'weth' } };
    }
    const route = await quoteRoute(tokenIn, tokenOut, amountIn);
    if (!route) return null;
    if (isWeth(tokenOut) || route.via.some(isWeth)) {
      const amountOut = outputAfterFee(route, tokenOut, venue.weth, fee);
      if (amountOut) return { ...route, amountOut, pays: { from: 'weth' } };
      if (isWeth(tokenOut)) return null;
    }
    const saleOf = (token: Address) =>
      feeSaleOf(token, venue.weth, fee, (a, b, amount) =>
        quoteLegs(quoteClient, venue, a, b, amount),
      );
    const ofInput = await saleOf(tokenIn);
    if (ofInput && ofInput.sold < amountIn) {
      const rest = await quoteRoute(tokenIn, tokenOut, amountIn - ofInput.sold);
      // Another route may now be best, and it may go through WETH; the sale pays on any of them.
      if (rest) return { ...rest, pays: { from: 'sale', sale: ofInput, fee } };
    }
    const ofOutput = await saleOf(tokenOut);
    if (!ofOutput || ofOutput.sold >= route.amountOut) return null;
    return {
      ...route,
      amountOut: route.amountOut - ofOutput.sold,
      pays: { from: 'sale', sale: ofOutput, fee },
    };
  };

  /** The last sale priced for a relayer fee, by token; `from` is null when the token cannot be sold for it. */
  const sales = new Map<LocalToken, { fee: bigint; at: number; from: ForwardedFee | null }>();
  const isNative = (token: LocalToken) =>
    token === chain.native ||
    tokenAddress(token).toLowerCase() === forwarder?.wrappedNative.toLowerCase();

  /** How `token` can pay `fee` out of its own amount, priced now unless it was a moment ago. */
  const priceFeeIn = async (token: LocalToken, fee: bigint): Promise<ForwardedFee | null> => {
    if (!forwarder || fee === 0n) return null;
    if (isNative(token)) return { forwarder };
    const last = sales.get(token);
    if (last?.fee === fee && Date.now() - last.at < SALE_QUOTE_MS) return last.from;
    const address = tokenAddress(token);
    const weth = forwarder.wrappedNative;
    const probe = await quoteRoute(weth, address, fee);
    const priced =
      probe &&
      (await priceSale(fee, probe.amountOut, (amountIn) => quoteRoute(address, weth, amountIn)));
    const from = priced && {
      forwarder,
      sale: { sold: priced.sold, path: salePath(address, weth, priced.result) },
    };
    sales.set(token, { fee, at: Date.now(), from });
    return from;
  };
  /** The same for an action on its way, which waits out a lost connection. */
  const feeForAction = (token: LocalToken, fee: bigint) =>
    untilAnswered(() => priceFeeIn(token, fee), {
      wanted: () => !closed,
      onMiss: () => onSilent(),
    });
  /** The same from the last price, for planning without a wait; another fee is scaled to. */
  const knownFeeIn = (token: LocalToken, fee: bigint): ForwardedFee | null => {
    if (!forwarder || fee === 0n) return null;
    if (isNative(token)) return { forwarder };
    const last = sales.get(token);
    if (!last?.from?.sale) return null;
    const { sold, path } = last.from.sale;
    return {
      forwarder,
      sale: { sold: last.fee === fee ? sold : (sold * fee) / last.fee + 1n, path },
    };
  };
  const takenFor = (fee: bigint, source: ForwardedFee) => source.sale?.sold ?? fee;
  /** The same for terms already made: what they keep from the recipient. */
  const takenBy = (terms: FeeTerms) => (terms.sold > 0n ? terms.sold : terms.fee);

  const planPayment = paymentPlanner<ForwardedFee>({
    builder,
    scanner,
    tokenAddress,
    assetOf,
    decimalsOf,
    settling,
    feeIn: knownFeeIn,
    takenFor,
  });

  /** A relayer's terms for one transaction, with the sale that pays them when they come out of the amount. */
  const paidFrom = async (
    from: PaidFrom,
    token: LocalToken,
    terms: FeeLaneTerms | undefined,
  ): Promise<{ relay?: FeeLaneTerms }> => {
    if (!terms) return {};
    if (from === 'note') return { relay: terms };
    const fromAmount = await feeForAction(token, terms.relayerFee);
    if (!fromAmount)
      throw new NotPossibleError(`No pool sells ${token} for the relayer fee right now.`);
    return { relay: { ...terms, fromAmount } };
  };
  /** The fee of the relayer that goes first, which is what an action is planned with. */
  const firstFee = (relay: LocalRelay | null | undefined) => {
    const first = relay?.order[0]?.address.toLowerCase();
    const listing = listRelayers().find((r) => r.address.toLowerCase() === first);
    return listing?.feeByChain[String(chain.chainId)]?.[NATIVE_FEE_KEY] ?? 0n;
  };

  const madeAhead = new WeakSet<PreparedTransaction>();
  type Payment = {
    kind: 'send' | 'withdraw';
    to: string;
    token: LocalToken;
    /** As entered, in units. */
    amount: bigint;
  };

  const buildPayment = async (
    { kind, to, token, amount }: Payment,
    from: PaidFrom,
    terms: FeeLaneTerms | undefined,
    signal?: AbortSignal,
  ) => {
    const params = {
      token: tokenAddress(token),
      amount,
      ...(await paidFrom(from, token, terms)),
      ...(signal && { ahead: { signal } }),
    };
    signal?.throwIfAborted();
    return kind === 'send'
      ? builder.send({ ...params, to })
      : builder.withdraw({ ...params, recipient: getAddress(to) });
  };
  const aheadKey = (p: Payment, from: PaidFrom, terms: FeeLaneTerms | undefined) =>
    [p.kind, p.to, tokenAddress(p.token), p.amount, from, terms?.relayerFee ?? 'wallet'].join();

  /** Proves the payment, or takes the proof its form already had made for exactly these terms. */
  const provePayment = async (p: Payment, from: PaidFrom, terms: FeeLaneTerms | undefined) => {
    const early = ahead.take(aheadKey(p, from, terms));
    if (early) {
      if (!early.ready) onStage(stageNow);
      const tx = await early.tx.catch(() => null);
      if (tx && builder.hold(tx)) {
        madeAhead.add(tx);
        return tx;
      }
    }
    return buildPayment(p, from, terms);
  };

  const prepare = async (progress: Progress, build: () => Promise<PreparedTransaction>) => {
    try {
      return await timed(progress, build);
    } catch (e) {
      throw readable(e);
    }
  };

  /** Before an action that no relayer pays for: a proof the wallet cannot send is seconds wasted. */
  const walletPays = async (way: Way<PayingWallet>, gas: bigint) => {
    if (way.relay) return;
    const { provider, account } = way.wallet;
    await needGasMoney(client, chain, await senderNow(provider, account), gas);
  };

  /** A withdrawal to Solana goes through the contract that also places its order, whoever sends it. */
  const forWallet = (tx: PreparedTransaction): PreparedTransaction =>
    tx.solanaOrder
      ? { ...tx, to: tx.solanaOrder.orders.address, data: solanaOrderCalldata(tx) }
      : tx;

  /** From the connected wallet: the wallet is the public sender. */
  const selfRun = async (
    progress: Progress,
    build: (relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    from: PayingWallet,
  ): Promise<Sent> => {
    const { tx, proofSeconds } = await prepare(progress, () => build());
    let sent: { txHash: Hex; sender: Address };
    try {
      sent = await sendOwn.submit(forWallet(tx), from, progress);
    } catch (e) {
      // Refused, rejected, replaced or reverted: the notes were not spent, so a retry may pick them again. A broadcast
      // whose outcome is unknown keeps them held until the scanner sees them spent or the proof's deadline passes.
      if (!(e instanceof UnconfirmedError)) builder.release(tx);
      throw e;
    }
    return { proofSeconds, ...sent, relayer: null, proofs: 1, tx };
  };

  /** Notes a relayer that sent around the relay router, so its stake burn was skipped (ADR-0043 F3). */
  const checkRoute = async (hash: Hex, relayer: string, through: string | null) => {
    if (!through) return;
    const sent = await client.getTransaction({ hash }).catch(() => null);
    if (sent && !wentThroughRouter(sent.to, through)) markBypassing(relayer);
  };

  /**
   * Keeps a copy of a withdrawal's terms before any relayer has it, so a relayer that stops halfway is noticed at once.
   * The withdrawal carries the same terms, so a browser that cannot save them only learns of it from the next scan.
   */
  const keepTerms = async (tx: PreparedTransaction) => {
    if (!forwarder || !tx.terms || tx.terms.recipient === zeroAddress) return;
    await withdrawals
      .add({
        account: feeAccountAddress(forwarder, tx.terms),
        terms: tx.terms,
        forwarder: forwarder.address,
        paidOut: -tx.extData.extAmount,
        deadline: tx.extData.deadline,
      })
      .catch(() => undefined);
  };
  const heldAt = ({ account, terms }: OpenWithdrawal) =>
    terms.token === zeroAddress
      ? client.getBalance({ address: account })
      : client.readContract({
          address: terms.token,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [account],
        });
  const lookout = lookOut(scanner, {
    readsAhead: chain.confirmations > 0n,
    onChange: async () => {
      // Someone can pay in a token this pool took its first deposit of after it was opened.
      const known = assetMap();
      if (scanner.notes().some((n) => !known.has(n.note.assetId)))
        await discoverTokens(patient, chain, pool.address).catch(() => undefined);
    },
  });
  /**
   * Drops the copies of withdrawals the scan saw arrive. Asking for the balance of a one-time address tells the RPC
   * which withdrawal this wallet cares about, so it is not asked once the pool-wide events have answered.
   */
  const forgetPassedOn = () =>
    Promise.all(scanner.passedOn().map((account) => withdrawals.remove(account))).catch(
      () => undefined,
    );
  /** Those of the saved copies and of the scan, which needs no saved data. */
  const waitingNow = async () => {
    await forgetPassedOn();
    return withdrawals.waiting(heldAt, scanner.openWithdrawals());
  };
  /** The one-time address where a relayed withdrawal stayed, by what its own transaction logged; undefined once it went on. */
  const leftBehind = async (hash: Hex, terms: FeeTerms): Promise<Address | undefined> => {
    if (!forwarder) return undefined;
    const account = feeAccountAddress(forwarder, terms);
    // A failed read is no answer; the next time the balance opens asks again.
    const receipt = await client.getTransactionReceipt({ hash }).catch(() => null);
    if (!receipt) return undefined;
    const passedOn = parseEventLogs({
      abi: moorRelayFeesAbi,
      eventName: ['Released', 'Claimed'],
      logs: receipt.logs,
    }).some((log) => isAddressEqual(log.args.account, account));
    return passedOn ? undefined : account;
  };
  const isPayer = (address: Address) => {
    const now = payingWallet();
    return !!now && isAddressEqual(address, now.address as Address);
  };
  const shownWaiting = ({ account: id, terms, forwarder: at, paidOut }: OpenWithdrawal) => {
    const token = tokenOf(terms.token);
    const own = isPayer(terms.recipient);
    return {
      id,
      recipient: terms.recipient,
      token: token ?? `${terms.token.slice(0, 6)}…${terms.token.slice(-4)}`,
      amount: fromUnits(own ? paidOut : paidOut - takenBy(terms), token ? decimalsOf(token) : 18),
      own,
      details: JSON.stringify(
        { chainId: chain.chainId, feeForwarder: at, claim: feeTermsJson(terms) },
        null,
        2,
      ),
    } satisfies WaitingWithdrawal;
  };

  /**
   * Through the relayers in the order the review drew: the proof binds each one's fee, a failed relayer hands over to
   * the next (asking first if it costs more), and success is read from the pool, not from the relayer.
   */
  const relayedRun = async (
    progress: Progress,
    build: (relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    relay: LocalRelay,
  ): Promise<Sent> => {
    const relayers = listRelayers();
    const byAddress = new Map(relayers.map((r) => [r.address.toLowerCase(), r]));
    const order: RankedRelayer[] = relay.order.flatMap(({ address }) => {
      const listing = byAddress.get(address.toLowerCase());
      const fee = listing?.feeByChain[String(chain.chainId)]?.[NATIVE_FEE_KEY];
      return listing && fee !== undefined ? [{ relayer: listing, fee }] : [];
    });
    const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
    let handedOver = false;
    const onProgress = (e: RelayProgress) => {
      if (e.type === 'sending') {
        handedOver = true;
        progress(`Sending through relayer ${short(e.relayer.address)}`);
      } else if (e.type === 'submitted') progress('Waiting for the network');
      else if (e.type === 'busy') progress('The relayer is busy, trying again');
      else if (e.type === 'failover') {
        progress(`Relayer ${short(e.relayer.address)} did not send it`);
        const seconds = CANNOT_SEND[e.error.code];
        if (seconds) setRelayerAside(e.relayer.address, seconds);
      }
    };
    const relayClient = new RelayClient({
      relayers,
      chainId: chain.chainId,
      pool: poolReader(patient, pool.address, router),
      allowHttp: true,
      confirmFeeIncrease: (inc: FeeIncrease) =>
        relay.confirmFeeIncrease({
          previousFee: Number(inc.previousFee) / 1e18,
          newFee: Number(inc.newFee) / 1e18,
          relayer: short(inc.relayer.address),
        }),
      onProgress,
    });
    let proofSeconds = 0;
    let early = false;
    let through: string | null = null;
    const submitTo = () =>
      relayClient.submit(
        {
          prepare: async (terms) => {
            const step = await timed(progress, () => build(terms));
            proofSeconds = step.proofSeconds;
            early = madeAhead.has(step.tx);
            through = relayedThrough(step.tx, router);
            await keepTerms(step.tx);
            return step.tx;
          },
          release: (tx) => builder.release(tx),
        },
        order,
      );
    try {
      const result = await submitTo().catch((e: unknown) => {
        // Prices and the chain can move after a proof is made ahead. Nobody has seen this one, so make it again now.
        const stale = early && !handedOver && e instanceof RelayError;
        if (stale && e.code === 'simulation_failed') return submitTo();
        throw e;
      });
      void checkRoute(result.txHash, result.relayer.address, through);
      return {
        proofSeconds,
        txHash: result.txHash,
        relayer: result.relayer.address,
        proofs: 1,
        tx: result.tx,
      };
    } catch (e) {
      if (e instanceof RelayError) {
        void refreshRegistry({ now: true });
        if (e.reason) await scanner.sync().catch(() => undefined);
      }
      throw readable(e);
    }
  };

  /** Runs a step of an action, saying so once if the network goes quiet under it. */
  const throughSilence = async <T>(progress: Progress, act: () => Promise<T>): Promise<T> => {
    let said = false;
    onSilent = () => {
      if (!said) progress(silentLine(chain.name));
      said = true;
    };
    try {
      return await act();
    } finally {
      onSilent = () => undefined;
    }
  };

  const runOne = (
    progress: Progress,
    build: (relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    way: Way<PayingWallet>,
  ) =>
    throughSilence(progress, () => {
      // Only a null relay means the user chose to send from the wallet; an empty order must not fall back to it.
      if (!way.relay) return selfRun(progress, build, way.wallet);
      if (way.relay.order.length === 0)
        throw new Error('No relayer can send this now. Nothing was sent.');
      return relayedRun(progress, build, way.relay);
    });

  const { pay, followUp } = paymentSteps({
    chain,
    scanSeconds: scanDelay(chain),
    pollMs: chain.id === 'local' ? 250 : 1_000,
    scanner,
    builder,
    runOne,
    planned,
    fromAmount: async (token, terms) => (await paidFrom('amount', token, terms)).relay,
    payingNow: paying,
    isClosed: () => closed,
    onFollowUpPrepared: async (tx, recipients) => {
      if (!unfinishedJob)
        throw new Error('The unfinished swap record is missing. Nothing was sent.');
      await saveUnfinished({
        ...unfinishedJob,
        inFlight: {
          nullifiers: tx.spends.map((note) => note.nullifier.toString()),
          deadline: tx.extData.deadline.toString(),
          commitments: tx.commitments
            .slice(0, recipients.length)
            .map((commitment) => commitment.toString()),
        },
      });
    },
    onFollowUpsDone: clearUnfinished,
    canRetryUncertain: async (tx) => {
      const job = unfinishedJob;
      if (!job?.inFlight) return false;
      const record = scanner
        .swaps()
        .find((s) =>
          job.candidates.some((candidate) => candidate.commitment === s.commitment.toString()),
        );
      if (record && followUpSeen(job.inFlight, scanner.sent(), record.position)) return true;
      if (scanner.next <= 0n) return false;
      const last = await patient.getBlock({ blockNumber: scanner.next - 1n });
      if (last.timestamp <= tx.extData.deadline) return false;
      const spent = await Promise.all(
        tx.spends.map((note) =>
          patient.readContract({
            address: pool.address,
            abi: moorPoolAbi,
            functionName: 'isSpent',
            args: [note.nullifier],
          }),
        ),
      );
      return spent.every((value) => value === false);
    },
  });

  /** One call from the wallet connected now, of a contract that lets anyone make it. */
  const callFromWallet = () => {
    const { provider, account, wallet, ready } = paying();
    const send = async (call: { to: Address; data: Hex }, what: string, progress: Progress) => {
      progress('Confirm in your wallet');
      await ready();
      const hash = await sendFrom(provider, account, true, (from) =>
        wallet.sendTransaction({ account: from, ...call }),
      ).catch((e: unknown) => {
        throw isRejection(e) ? new RejectedError('Rejected in the wallet.') : e;
      });
      progress('Waiting for the network');
      await sendOwn.confirm(hash, what, progress);
      return hash;
    };
    return { account, send };
  };

  /** Swaps to Solana, where this chain has the contract for them; loaded only then. */
  const toSolana = chain.solanaOrders
    ? (await import('./solanaOrders')).solanaOrdering({
        chainId: chain.chainId,
        solana: (await import('./bridgeOrders')).bridgeNode(),
        usd: (token) => priceOf(token),
        usdOnSolana: solanaTokenPrice,
        orders: {
          address: getAddress(chain.solanaOrders.address),
          accountImplementation: accountImplementationOf(getAddress(chain.solanaOrders.address)),
          wrappedNative: getAddress(routerToken(chain.native)),
          stable: getAddress(chain.solanaOrders.stable),
        },
        dlnSource: chain.solanaOrders.bridge,
        read: patient,
        keys,
        scanner,
        builder,
        tokenAddress,
        tokenOf,
        decimalsOf,
        spendUnits,
        wei,
        quoteRoute,
        planPayment,
        pay,
        mergeFor:
          (token) =>
          async ({ needs, from }, terms) =>
            builder.merge({
              token: tokenAddress(token),
              amount: needs,
              ...(await paidFrom(from, token, terms)),
            }),
        firstFee,
        wayOf,
        beforePaying: async (progress, token, fee, way) => {
          await throughSilence(progress, () => feeForAction(token, fee));
          await walletPays(way, LEAST_GAS.payment);
        },
        callFromWallet,
        confirmed: (hash) => client.getTransactionReceipt({ hash }),
        isClosed: () => closed,
      })
    : null;

  const swapParams = (p: LocalSwapParams, forSwap = false, feeInRoute = 0n) => ({
    tokenIn: tokenAddress(p.from),
    tokenOut: tokenAddress(p.to),
    amount: spendUnits(p.from, p.amount),
    minOut: p.minOut,
    route: routeOf(p.from, p.to, spendUnits(p.from, p.amount), forSwap, feeInRoute),
    recipients: p.recipients.map((r) => ({ to: r.to.trim(), amount: units(p.to, r.amount) })),
  });

  type TradePlan = SwapPlan & { inRoute: boolean; mergesFrom: PaidFrom; mergeFee: bigint };

  /** Plans a swap: its route pays the relayer where it can (ADR-0049 T2), otherwise a private ETH note does. */
  const planTrade = (params: LocalSwapParams, fee: bigint): TradePlan => {
    const entered = spendUnits(params.from, params.amount);
    const source = knownFeeIn(params.from, fee);
    let unpaidMerges = false;
    if (fee > 0n && bestRoutes.get(routeKey(params.from, params.to, entered))?.pays) {
      const plan = builder.planSwap({
        ...swapParams(params, false, fee),
        relay: { relayerFee: fee, inRoute: true, ...(source && { fromAmount: source }) },
      });
      if (plan.merges === 0 || source)
        return {
          ...plan,
          inRoute: true,
          mergesFrom: 'amount',
          mergeFee: source ? feePartOf(fee, source) : 0n,
        };
      unpaidMerges = true;
    }
    try {
      const plan = builder.planSwap({
        ...swapParams(params),
        ...(fee > 0n && { relay: { relayerFee: fee } }),
      });
      return { ...plan, inRoute: false, mergesFrom: 'note', mergeFee: 0n };
    } catch (e) {
      // The route pays for the swap but not for combining the notes first, so only private native coin can.
      if (e instanceof FeeNoteError && unpaidMerges)
        throw new FeeNoteShort(false, chain.native, { cause: e });
      // With a forwarder every route that can pay does, so this one is too small or never comes near WETH.
      if (!(e instanceof FeeNoteError) || !forwarder || chain.swap?.kind !== 'uniswap') throw e;
      throw new NotPossibleError('This swap can’t cover the relayer fee', { cause: e });
    }
  };

  /**
   * Follow-up sends pay their relayers from private ETH as long as the swap leaves enough of it, then from the output
   * the swap keeps for this account.
   */
  const checkFollowUpFees = (params: LocalSwapParams, plan: TradePlan, fee: bigint) => {
    if (fee === 0n || plan.followUpSends === 0) return;
    const beside = builder.feePaymentsBeside({
      token: tokenAddress(params.from),
      amount: plan.needs,
      relayerFee: fee,
    });
    const spentBefore = plan.inRoute ? 0 : plan.merges + 1;
    const fromChange = params.from === chain.native ? Number(plan.change / fee) : 0;
    const unpaid = plan.followUpSends - (beside - spentBefore + fromChange);
    if (unpaid <= 0) return;
    const source = knownFeeIn(params.to, fee);
    if (!source) {
      // The native coin the swap brings in can still pay for its own sends.
      if (params.to === chain.native) return;
      throw new FeeNoteShort(false, chain.native);
    }
    const paid = params.recipients.reduce((sum, r) => sum + units(params.to, r.amount), 0n);
    if (params.minOut - paid < feePartOf(fee, source) * BigInt(unpaid))
      throw new NotPossibleError('Keep a little for the relayer fees');
  };

  await namedTokens;
  opened = true;
  void keep();
  onSilent = () => undefined;
  show();

  return {
    /** The wallet the balance belongs to, as that wallet writes its address. */
    account: owner.kind === 'evm' ? getAddress(owner.address) : owner.address,
    deposits,
    loadProver: deposits.loadProver,
    receipt: deposits.receipt,
    /** The chain this pool is on, so a session never shows it on another. */
    chain: chain.id,
    /** The chain has the router Private Swap goes through. */
    canSwap: !!chain.swap,
    /** Relayers can be paid out of the amount, so a private ETH note is not needed for it (ADR-0049). */
    feeFromAmount: forwarder !== null,
    mainAddress,
    /** Until this is true the Moor address must not be shown whole, named or paid: `confirmKeys` first. */
    keysChecked,
    confirmKeys,
    /** Signs a username statement with this address's own key (ADR-0059); the wallet is not asked. */
    signUsername: (statement: UsernameStatement): string => {
      if (closed) throw new Error('This private balance was closed.');
      return signUsername(keys, mainAddress, statement);
    },
    /** The usernames of addresses paid from this device, kept sealed. */
    paidNames: () => paidNames.load(),
    savePaidName: (paid: PaidName) => paidNames.save(paid),
    balances: (): LocalBalances =>
      Object.fromEntries(
        tokens().map((t) => [t, fromUnits(scanner.balance(assetOf(t)), decimalsOf(t))]),
      ),
    /** Number of new notes found for this account. */
    sync: async () => {
      const { found } = await scanner.sync();
      // A scan that outlives a lock must not bring the locked balance back.
      if (closed) throw new Error('This private balance was closed.');
      void keep();
      await forgetPassedOn();
      return found.length;
    },
    /** One look at the chain nobody asked for. True when something of this account's changed. */
    watch: async () => {
      const moved = await lookout.look();
      if (closed) throw new Error('This private balance was closed.');
      void keep();
      await forgetPassedOn();
      return moved;
    },
    /** Whether the scan is past `block`; it stays some blocks behind the head, so a new transaction shows later. */
    hasScanned: (block: number) => scanner.next > BigInt(block),
    /** Whether money the balance counts still waits before it can be spent. Here it is counted once it can be. */
    isSettling: () => false,
    /** Whether the balance counts what happened in `block`. On Solana it does so before the scan is past it. */
    isCounted: (block: number) => scanner.next > BigInt(block),
    /** The last block that is in. */
    scannedTo: () => Number(scanner.next) - 1,
    /**
     * The older part of the pool is still being looked through for this account, which nothing was saved of. Until that
     * is over it can have more than the balance says, and never less.
     */
    readingOlder: () => scanner.unread > 0,
    /** The chain's newest block, which the scan stays behind. */
    head: async () => Number(await client.getBlockNumber({ cacheTime: 0 })),
    isClosed: () => closed,
    ...accountHistory({
      scanner,
      mainAddress,
      assets: assetMap,
      tokenOf,
      decimalsOf,
      incoming: lookout.incoming,
      ...(toSolana && { orderEnd: toSolana.endOf }),
    }),
    /**
     * Prices `relayFee` in each token, so the plans below can count on it being paid out of the amount; an answer is
     * kept for a few seconds. A token no pool sells keeps paying from a private ETH note.
     */
    priceRelayFee: async (relayFee: number, ...of: LocalToken[]) => {
      await Promise.all(of.map((token) => priceFeeIn(token, wei(relayFee))));
    },
    /**
     * The most of `token` one action can take, once the relayer fees it has to pay from it are left behind. None of a
     * token this chain does not have: a form still names the last network's in the pass where the network changes.
     */
    spendable: (kind: 'send' | 'withdraw' | 'swap', token: LocalToken, relayFee = 0): number => {
      if (!tokens().includes(token)) return 0;
      const balance = scanner.balance(assetOf(token));
      const notes = scanner.notes().filter((n) => n.note.assetId === assetOf(token));
      const fee = wei(relayFee);
      const source = knownFeeIn(token, fee);
      const payers = BigInt(Math.max(notes.length - 2, 0) + (kind === 'send' ? 1 : 0));
      // The price can move before the last transaction, so a sale is left 2% more than it needs now.
      const reserve = source
        ? (feePartOf(fee, source) * payers * (source.sale ? 102n : 100n)) / 100n
        : token === chain.native
          ? fee
          : 0n;
      return fromUnits(balance > reserve ? balance - reserve : 0n, decimalsOf(token));
    },
    /**
     * Null without a swap venue or for an amount the 0.20% swap fee would eat. `relayFee` (native coin) comes out of
     * the quote when the route can pay it.
     */
    quoteSwap: async (
      from: LocalToken,
      to: LocalToken,
      amount: string,
      relayFee = 0,
    ): Promise<LocalQuote | null> => {
      if (!chain.swap || from === to) return null;
      const entered = spendUnits(from, amount);
      const swapFee = swapFeeOf(entered);
      if (entered - swapFee <= 0n) return null;
      const venue = chain.swap;
      const amountIn = entered - swapFee;
      let amountOut: bigint;
      let label: string | null = null;
      let pays: RouteFee | null = null;
      if (venue.kind === 'test') {
        amountOut = await client.readContract({
          address: venue.router,
          abi: TEST_ROUTER_ABI,
          functionName: 'quote',
          args: [routerToken(from), routerToken(to), amountIn],
        });
      } else {
        const [tokenIn, tokenOut] = [routerToken(from), routerToken(to)];
        const fee = forwarder ? wei(relayFee) : 0n;
        const paying = fee > 0n ? await routePaying(venue, tokenIn, tokenOut, amountIn, fee) : null;
        const plain = paying ? null : await quoteRoute(tokenIn, tokenOut, amountIn);
        const route = paying ?? (plain && { ...plain, pays: null });
        if (!route) throw new Error(NO_ROUTE);
        bestRoutes.set(routeKey(from, to, entered), { ...route, amountIn });
        pays = route.pays;
        amountOut = route.amountOut;
        label = route.label;
      }
      return {
        amountOut,
        out: fromUnits(amountOut, decimalsOf(to)),
        swapFee: fromUnits(swapFee, decimalsOf(from)),
        route: label,
        paysRelayer: pays !== null,
      };
    },
    /**
     * Throws the same readable error as the swap when the balance or the terms do not work. `relayFee` (native coin,
     * per transaction) checks that a separate native note can pay the swap's fee lane.
     */
    planSwap: (params: LocalSwapParams, relayFee = 0): LocalSwapPlan => {
      try {
        const fee = wei(relayFee);
        const plan = planTrade(params, fee);
        checkFollowUpFees(params, plan, fee);
        const onTop = fromUnits(plan.mergeFee * BigInt(plan.merges), decimalsOf(params.from));
        return {
          inRoute: plan.inRoute,
          ownFee: plan.mergesFrom === 'amount' ? { fromPaid: 0, onTop } : null,
          notes: plan.notes,
          merges: plan.merges,
          mixesLabels: plan.mixesLabels,
          inProof: plan.inProof.length,
          followUps: plan.followUps.length,
          followUpSends: plan.followUpSends,
          change: fromUnits(plan.change, decimalsOf(params.from)),
        };
      } catch (e) {
        throw readable(e);
      }
    },
    /**
     * Merges first when the input needs more than four notes, then the swap, then a follow-up private send for every
     * three recipients beyond the proof's slots. Each step goes the same way: the relayers in the drawn order, or the
     * wallet.
     */
    swap: async (
      params: LocalSwapParams,
      progress: Progress,
      relay?: LocalRelay | null,
      onStep?: (step: SwapStep) => void,
    ): Promise<Done> => {
      if (unfinishedJob)
        throw new Error('Finish the earlier swap’s remaining payments before starting another.');
      const way = wayOf(relay);
      const fee = firstFee(relay);
      await throughSilence(progress, () =>
        Promise.all([feeForAction(params.from, fee), feeForAction(params.to, fee)]),
      );
      await walletPays(way, LEAST_GAS.swap);
      // Read before the first proof, so a swap without its quote's route is refused at once.
      const swap = swapParams(params, true);
      const { tx, ...done } = await pay(
        progress,
        () => planTrade(params, fee),
        async ({ needs, mergesFrom }, terms) =>
          builder.merge({
            token: swap.tokenIn,
            amount: needs,
            ...(await paidFrom(mergesFrom, params.from, terms)),
          }),
        async ({ inRoute }, terms) => {
          onStep?.({ phase: 'swap', index: 1, total: 1 });
          const tx = await builder.swap({
            ...(terms && inRoute ? swapParams(params, true, terms.relayerFee) : swap),
            ...(terms && { relay: { relayerFee: terms.relayerFee, inRoute } }),
          });
          if (tx.swap?.followUps.length) {
            const candidate = {
              commitment: tx.commitments[0].toString(),
              nullifiers: tx.spends.map((note) => note.nullifier.toString()),
              deadline: tx.extData.deadline.toString(),
            };
            await saveUnfinished({
              candidates: [
                ...(unfinishedJob?.candidates ?? []).filter(
                  (old) => old.commitment !== candidate.commitment,
                ),
                candidate,
              ],
              token: params.to,
              owed: tx.swap.followUps.map((p) => ({
                to: encodeAddress(p.to),
                amount: p.amount.toString(),
              })),
              ...(unfinishedJob?.inFlight && { inFlight: unfinishedJob.inFlight }),
            });
          }
          return tx;
        },
        way,
        onStep,
      );
      return followUp(tx, params.to, done, progress, way, onStep);
    },
    async unfinishedSwap(relay: () => LocalRelay | null): Promise<{
      unpaid: number;
      pending: boolean;
      retry: (progress: Progress) => Promise<Done>;
    } | null> {
      const job = unfinishedJob;
      if (!job) return null;
      await scanner.sync();
      const record = scanner
        .swaps()
        .find((s) =>
          job.candidates.some((candidate) => candidate.commitment === s.commitment.toString()),
        );
      if (!record) {
        if (job.candidates.length && scanner.next > 0n) {
          const last = await patient.getBlock({ blockNumber: scanner.next - 1n });
          if (job.candidates.every((candidate) => last.timestamp > BigInt(candidate.deadline))) {
            const spent = await Promise.all(
              job.candidates
                .flatMap((candidate) => candidate.nullifiers)
                .map((nullifier) =>
                  patient.readContract({
                    address: pool.address,
                    abi: moorPoolAbi,
                    functionName: 'isSpent',
                    args: [BigInt(nullifier)],
                  }),
                ),
            );
            if (spent.every((value) => value === false)) {
              await clearUnfinished();
              return null;
            }
          }
        }
        return {
          unpaid: job.owed.length,
          pending: true,
          retry: async (progress) => {
            progress('Checking the swap');
            await scanner.sync();
            const landed = scanner
              .swaps()
              .some((swap) =>
                job.candidates.some(
                  (candidate) => candidate.commitment === swap.commitment.toString(),
                ),
              );
            const updated = await this.unfinishedSwap(relay);
            if (!updated) {
              if (landed) return { txHash: '0x', proofSeconds: 0, proofs: 1, relayer: null };
              throw Object.assign(
                new Error('The original swap did not land. Its unfinished plan was cleared.'),
                {
                  swapExpired: true,
                },
              );
            }
            if (!landed)
              throw new Error(
                'The swap has not appeared in your balance yet. Check again shortly.',
              );
            return updated.retry(progress);
          },
        };
      }
      const owed = job.owed.map((p) => ({
        to: decodeAddress(p.to, pool.chain),
        amount: BigInt(p.amount),
      }));
      const inFlight =
        job.inFlight &&
        ({
          spends: job.inFlight.nullifiers.map((n) => ({ nullifier: BigInt(n) })),
          extData: { deadline: BigInt(job.inFlight.deadline) },
        } as unknown as PreparedTransaction);
      const swapTx = {
        kind: 'swap',
        spends: [],
        commitments: [record.commitment],
        swap: { tokenOut: record.tokenOut, followUps: owed },
      } as unknown as PreparedTransaction;
      // A saved job may be inspected before a self-paying wallet is connected; ask for it only on a retry press.
      const way = { relay: null } as Way<PayingWallet>;
      const done = {
        txHash: record.transactionHash ?? '0x',
        proofSeconds: 0,
        proofs: 1,
        relayer: null,
      } as Done;
      const result = await checkedUnfinishedFollowUp(() =>
        followUp(
          swapTx,
          job.token,
          done,
          () => undefined,
          way,
          undefined,
          true,
          inFlight,
          () => wayOf(relay()),
        ),
      );
      if (!result) return null;
      return { unpaid: result.unpaid, pending: result.pending, retry: result.retry };
    },
    /**
     * Throws the same readable error as a payment when the balance cannot cover it. `relayFee` (native coin, per
     * transaction) checks that a separate native note can pay the fee lane, as planSwap does.
     */
    planSend: (token: LocalToken, amount: string, relayFee = 0): LocalPlan =>
      planned(() =>
        localPlan(planPayment('send', token, spendUnits(token, amount), wei(relayFee))),
      ),
    /**
     * Reads what the chain knows of a withdrawal's recipient, so the plan can count what it still needs, and says what is
     * wrong with it. On these chains any address can be paid.
     */
    readRecipient: (_to: string, _token: LocalToken): Promise<string | null> =>
      Promise.resolve(null),
    planWithdraw: (token: LocalToken, amount: string, relayFee = 0, _to?: string): LocalPlan =>
      planned(() =>
        localPlan(planPayment('withdraw', token, spendUnits(token, amount), wei(relayFee))),
      ),
    /**
     * Proves a filled-in payment before the press, which then sends it at once; `send` or `withdraw` with the same terms
     * takes it. One at a time: the next call or `dropAhead` stops the last. Nothing leaves this device before the press.
     */
    proveAhead: (
      kind: 'send' | 'withdraw',
      to: string,
      token: LocalToken,
      amount: string,
      relay: LocalRelay | null,
    ) => {
      ahead.drop();
      try {
        const payment = { kind, to: to.trim(), token, amount: spendUnits(token, amount) };
        const fee = firstFee(relay);
        const plan = planPayment(kind, token, payment.amount, fee);
        // The notes have to be combined first, and the payment is proved over the note that makes.
        if (plan.merges > 0) return;
        const terms = relay ? { relayerFee: fee } : undefined;
        ahead.start(aheadKey(payment, plan.from, terms), (signal) =>
          buildPayment(payment, plan.from, terms, signal),
        );
      } catch {
        // The form says what is wrong with it, and so does the press.
      }
    },
    dropAhead: () => ahead.drop(),
    send: async (
      to: string,
      token: LocalToken,
      amount: string,
      progress: Progress,
      relay?: LocalRelay | null,
    ): Promise<Done> => {
      const params = { token: tokenAddress(token), amount: spendUnits(token, amount) };
      const way = wayOf(relay);
      const fee = firstFee(relay);
      await throughSilence(progress, () => feeForAction(token, fee));
      await walletPays(way, LEAST_GAS.payment);
      const { tx: _tx, ...done } = await pay(
        progress,
        () => planPayment('send', token, params.amount, fee),
        async ({ needs, from }, terms) =>
          builder.merge({ ...params, amount: needs, ...(await paidFrom(from, token, terms)) }),
        ({ from }, terms) =>
          provePayment({ kind: 'send', to: to.trim(), token, amount: params.amount }, from, terms),
        way,
      );
      return done;
    },
    /** `amount` is the amount entered; the 0.15% Moor fee comes out of it and the recipient gets the rest. */
    withdraw: async (
      recipient: string,
      token: LocalToken,
      amount: string,
      progress: Progress,
      relay?: LocalRelay | null,
    ): Promise<Done> => {
      const params = { token: tokenAddress(token), amount: spendUnits(token, amount) };
      const way = wayOf(relay);
      const fee = firstFee(relay);
      await throughSilence(progress, () => feeForAction(token, fee));
      await walletPays(way, LEAST_GAS.payment);
      const { tx, ...done } = await pay(
        progress,
        () => planPayment('withdraw', token, params.amount, fee),
        async ({ needs, from }, terms) =>
          builder.merge({ ...params, amount: needs, ...(await paidFrom(from, token, terms)) }),
        ({ from }, terms) =>
          provePayment(
            { kind: 'withdraw', to: recipient.trim(), token, amount: params.amount },
            from,
            terms,
          ),
        way,
      );
      const { terms } = tx;
      const received = -tx.extData.extAmount - (terms ? takenBy(terms) : 0n);
      const waiting = terms && (await leftBehind(done.txHash as Hex, terms));
      return {
        ...done,
        received: fromUnits(received, decimalsOf(token)),
        ...(waiting && { waiting }),
      };
    },
    /**
     * Withdrawals a relayer took out of the pool without passing them on. The money sits at its one-time address, which
     * the terms written into the withdrawal open.
     */
    waitingWithdrawals: async (): Promise<WaitingWithdrawal[]> =>
      (await waitingNow()).map(shownWaiting),
    /** Passes a waiting withdrawal on from the connected wallet, which pays the gas and shows as the sender. */
    finishWithdrawal: async (id: Address, progress: Progress): Promise<Hex> => {
      const { provider, account, wallet, ready } = paying();
      const found = (await waitingNow()).find((w) => w.account === id);
      if (!found) throw new Error('This withdrawal already reached its wallet.');
      const { terms } = found;
      const call = {
        address: found.forwarder,
        abi: moorRelayFeesAbi,
        functionName: isAddressEqual(terms.recipient, account) ? 'claim' : 'release',
        args: [terms],
        account,
      } as const;
      try {
        await throughSilence(progress, () => patient.simulateContract(call));
      } catch (e) {
        throw new Error(
          'This can’t be finished from your wallet right now. The money is still there: try again later, or send the details to the recipient.',
          { cause: e },
        );
      }
      progress('Confirm in your wallet');
      await ready();
      const hash = await sendFrom(provider, account, call.functionName === 'release', (from) =>
        wallet.writeContract({ ...call, account: from }),
      ).catch((e: unknown) => {
        throw isRejection(e) ? new RejectedError('Rejected in the wallet.') : e;
      });
      progress('Waiting for the network');
      await sendOwn.confirm(hash, 'The withdrawal', progress);
      return hash;
    },
    /** Swaps from here to a wallet on Solana; null on a chain without them. */
    toSolana,
    /** Stops the proving worker and closes the stores; the keys go with this object. */
    close: () => {
      closed = true;
      letGo();
      store.close();
      withdrawals.close();
      paidNames.close();
      unfinished?.close();
    },
  };
}

/** The chain's FeeForwarder when the relay router uses that very one; null for a router without it. */
async function forwarderOf(
  client: PublicClient,
  router: Address,
  chain: PoolChain,
): Promise<FeeForwarderRef | null> {
  if (!chain.feeForwarder || !chain.swap) return null;
  const address = getAddress(chain.feeForwarder);
  const used = await client
    .readContract({ address: router, abi: moorRelayAbi, functionName: 'feeForwarder' })
    .catch(() => null);
  if (used !== address) return null;
  return {
    address,
    accountImplementation: accountImplementationOf(address),
    wrappedNative: getAddress(chain.swap.weth),
  };
}

/** Adds every token with a reserve in the pool that is neither listed nor added yet, named from its own contract. */
async function discoverTokens(client: PublicClient, chain: PoolChain, poolAddress: Address) {
  const held = await client.readContract({
    address: poolAddress,
    abi: moorPoolAbi,
    functionName: 'tokens',
  });
  const known = (address: string) =>
    chain.tokens.some((t) => t.address.toLowerCase() === address.toLowerCase()) ||
    customTokenAt(chain.id, address) !== null;
  for (const address of held) {
    if (known(address)) continue;
    const token = await readToken(client, address).catch(() => null);
    if (token) addCustomToken(chain.id, token);
  }
}

/**
 * Answers after which a relayer will turn the next transaction down too, with the seconds that is likely to last. A
 * node that is out of reach is often back within the minute; a wallet waits for someone to fill it.
 */
const CANNOT_SEND: Partial<Record<RelayError['code'], number>> = {
  unavailable: 60,
  insufficient_relayer_balance: 300,
  gas_price_too_high: 300,
  paused: 300,
};

const FROM_WALLET = 'You can send it from your wallet, which then shows as the sender.';

function relayMessage(e: RelayError): string {
  switch (e.code) {
    case 'fee_increase_declined':
      return 'Stopped before a pricier relayer. Nothing was sent.';
    case 'unknown_outcome':
      return e.reason
        ? 'This went through, but the relayer never confirmed it. Your balance will catch up shortly.'
        : 'The relayer went silent and may still send this. If it does not, the money is free again in 10 minutes.';
    case 'network':
      return `The relayer is not answering. Nothing was sent. ${FROM_WALLET}`;
    case 'unavailable':
    case 'insufficient_relayer_balance':
    case 'gas_price_too_high':
    case 'paused':
      return `The relayer cannot send anything right now. Nothing was sent. ${FROM_WALLET}`;
    case 'rate_limited':
      return 'The relayer is busy. Nothing was sent. Try again in a minute.';
    case 'fee_too_low':
      return 'Gas went up past the relayer fee. Nothing was sent. Try again.';
    case 'deadline_too_soon':
      return 'The clock on this device is wrong. Nothing was sent. Set the clock, then try again.';
    case 'conflict':
      return 'Your notes changed while this was being sent. Try again.';
    default:
      return (
        (e.reason && POOL_ERRORS[e.reason]) ||
        `No relayer got it through (${e.code}). Nothing was sent.`
      );
  }
}
