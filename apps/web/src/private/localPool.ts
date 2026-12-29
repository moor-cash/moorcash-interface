import {
  FeeNoteError,
  FollowUpError,
  IndexedDbStore,
  InsufficientFundsError,
  InvalidAddressError,
  NATIVE_FEE_KEY,
  RelayClient,
  RelayError,
  Scanner,
  ScanIntegrityError,
  StaleStoreError,
  StoreConflictError,
  StoreError,
  TransactionBuilder,
  PaidNames,
  WithdrawalLog,
  KEY_ROOT_MESSAGE,
  accountImplementationOf,
  deriveShieldedKeys,
  depositReserve,
  encodeAddress,
  evmChain,
  feeAccountAddress,
  feePartOf,
  feeTermsJson,
  keyRootFromSignature,
  moorFeeOf,
  payFollowUps,
  poolReader,
  readPoolContext,
  rpcEventSource,
  signUsername,
  tokenAssetId,
  verifyKeyRootSignature,
  waitUntilSeen,
  workerNoteFinder,
  workerProver,
  type FeeForwarderRef,
  type FeeFromAmount,
  type FeeIncrease,
  type FeeLaneTerms,
  type FeeTerms,
  type IncomingPayment,
  type IndexedDbStoreOptions,
  type NoteFinder,
  type OpenWithdrawal,
  type PaidName,
  type PoolEventSource,
  type PlannedPayment,
  type PreparedTransaction,
  type ProveStage,
  type RankedRelayer,
  type RelayProgress,
  type RelayerListing,
  type ShieldedKeys,
  type SpendPlan,
  type SwapPlan,
  type UsernameStatement,
} from '@moor/shielded';
import { moorRelayFeesAbi, moorPoolAbi, moorRelayAbi, moorReserveAbi } from '@moor/contracts';
import { swapFeeOf } from '@moor/circuits';
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  defineChain,
  erc20Abi,
  getAddress,
  http,
  isAddressEqual,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { NO_ROUTE, TOO_LARGE } from '../lib/market';
import { NoAnswerError, silentLine, unanswered, untilAnswered } from '../lib/keepAsking';
import { landed } from '../lib/landed';
import { nodes, patiently } from '../lib/nodes';
import {
  WalletSignsDifferentlyError,
  matchWalletChain,
  nodesOf,
  type Eip1193,
} from '../lib/onchain';
import type { PoolChain, PoolToken } from '../lib/poolChains';
import type { Move } from '../lib/portfolioHistory';
import { addCustomToken, customTokenAt, customTokens, readToken } from '../lib/tokens';
import { aheadSlot } from './ahead';
import { gasWithRoom } from './gasLimit';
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
import { markBypassing, wentThroughRouter } from '../lib/bypass';
import { refreshRegistry, setRelayerAside } from '../lib/registry';
import { waitText } from '../lib/catchUp';
import { countDown, scanDelay } from '../lib/countdown';
import { senderNow, sendFrom, walletTransport } from '../lib/walletSender';
import { fromUnits, toUnits } from '../lib/units';
import { FeeNoteShort, smallerAmountHelps } from './feeNoteShort';
import { depositLimit, POOL_ERRORS, poolError } from './poolErrors';
import { isRootChecked, keyRootTag, rememberRootChecked } from './keyRootCheck';
import { keyRootChainId } from './keyRootChain';
import { loadKeyRoot, saveKeyRoot } from './keyRootSession';
import { mainAddressOf, mainDiversifierOf } from './mainAddress';
import { listedSource } from './listedSource';
import { steadySource } from './scanSource';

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
  txHash: Hex;
  relayer: Address | null;
  /** The account the wallet sent it from; not set when a relayer did. */
  sender?: Address;
  proofs: number;
  /** What a withdrawal left for its recipient, once the Moor fee and the relayer's part came out of it. */
  received?: number;
  /** The one-time address where the relayer left the withdrawal instead of passing it on: see `waitingWithdrawals`. */
  waiting?: Address;
};
/** A transaction that went through, with the version of it that did: each relayer may be handed another. */
type Sent = Done & { tx: PreparedTransaction };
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
  wallet: Address;
  /** The one-time address the money still waits at: see `waitingWithdrawals`. */
  waitingAt?: Address;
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
/**
 * The wallet broadcast the transaction but its receipt never came back (a timeout or a dropped RPC). It may still land,
 * so its notes stay held and the app asks for a sync instead of offering a retry.
 */
export class UnconfirmedError extends Error {
  constructor(cause: unknown) {
    super(
      "Sent from your wallet, but Moor couldn't confirm it. It may still go through: sync your balance in a minute before you try again.",
      { cause },
    );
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
    relayer: string;
  }) => Promise<boolean>;
};

/**
 * The test router names every pool fee tier the same, so one v3 hop at the 0.30% tier stands for any route. A Uniswap
 * route is the one its quote found best (route.ts).
 */
const TEST_FEE = 3000;

/** Blocks per request the spare history nodes serve; they refuse more. */
const SPARE_PAGE = 10_000n;

/** What a node gets before another one takes over: when it is up, a page of the scan takes well under a second. */
const BEFORE_SPARE = { timeout: 5_000, retryCount: 3, retryDelay: 300 };

/** A free node turns away a long first scan now and then, so it waits longer between tries. */
const PATIENTLY = { retryCount: 6, retryDelay: 500 };

/** Block headers in one request, and in all under way: what Robinhood Chain's spare node kept up with (2026-12-25). */
const HEADERS_PER_REQUEST = 50;
const HEADERS_AT_ONCE = 100;

/** Threads that look for the account's notes in a long scan; one is left for the page. */
const NOTE_WORKERS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));

/** How long to wait for the scanner to see a transaction: normally seconds (poolChains.ts), longer when blocks are late. */
const SEEN_TIMEOUT_MS = 300_000;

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

/** Thrown with the wallet's own 4001 code, so the review sheet shows its usual "you rejected" message. */
class RejectedError extends Error {
  code = 4001;
}

/** A refusal already worded for the user. */
class NotPossibleError extends Error {}

const STAGE_NOTES: Record<ProveStage, string> = {
  loading: 'Loading the proving key',
  witness: 'Preparing proof',
  proving: 'Proving',
};

/** The router's own revert string below minOut, which has no error name to look up. */
const isTooLittle = (e: unknown) => e instanceof Error && e.message.includes('Too little received');

const isRejection = (e: unknown) =>
  e instanceof BaseError
    ? !!e.walk((x) => (x as { code?: number }).code === 4001)
    : (e as { code?: number })?.code === 4001;

export type LocalPool = Awaited<ReturnType<typeof openLocalPool>>;

/** Past the signature: the pool is being read, or no node answers and it is asked for again. */
export type OpeningStep = 'reading' | 'silent';
type Opening = {
  /** False once nobody waits for this pool any more, which ends the asking. */
  wanted?: () => boolean;
  onStep?: (step: OpeningStep) => void;
  /** False opens from the sealed root only: the wallet is never asked without a press. */
  mayAsk?: boolean;
  /** The wallet is known to give one message the same signature every time, so it is never asked for a second one. */
  signsAlike?: boolean;
};

/**
 * Asks the wallet for the key-root signature, derives this chain's keys and scans the pool once. Whether a wallet not
 * known for it signs the same way each time is checked later, by `confirmKeys`, before anything can be paid into the
 * keys.
 */
export async function openLocalPool(
  chain: PoolChain,
  provider: Eip1193,
  owner: string,
  listRelayers: () => readonly RelayerListing[] = () => [],
  rpcUrl: string = chain.rpc,
  /** The registry's relay router for this chain; a relayer that sends around it is not offered again. */
  relayRouter: string | null = null,
  {
    wanted = () => true,
    onStep = () => undefined,
    mayAsk = true,
    signsAlike = false,
  }: Opening = {},
) {
  const network = defineChain({
    id: chain.chainId,
    name: chain.name,
    nativeCurrency: { name: chain.native, symbol: chain.native, decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const account = getAddress(owner);
  let closed = false;
  let opened = false;
  let onSilent = () => onStep('silent');
  const asked = nodesOf(chain.id, rpcUrl);
  const client = createPublicClient({
    chain: network,
    transport: nodes(asked),
    pollingInterval: chain.id === 'local' ? 250 : 1_000,
  });
  /** Reads an action cannot go on without: a lost connection makes them wait, not fail. */
  const patient = createPublicClient({
    chain: network,
    transport: patiently(nodes(asked), {
      wanted: () => !closed && (opened || wanted()),
      onMiss: () => onSilent(),
    }),
  });
  const byDefault = rpcUrl === chain.rpc;
  const listed = byDefault ? chain.listed : null;
  const [logNode, spare] =
    listed?.recentNodes ??
    (byDefault ? [chain.historyRpc ?? rpcUrl, chain.spareHistoryRpc] : [rpcUrl, null]);
  const logClient = createPublicClient({
    chain: network,
    transport: http(logNode, spare === null ? {} : BEFORE_SPARE),
  });
  const [, otherNode] = asked;
  const headers = otherNode
    ? {
        client: createPublicClient({
          chain: network,
          transport: http(otherNode, {
            ...BEFORE_SPARE,
            batch: { batchSize: HEADERS_PER_REQUEST },
          }),
        }),
        atOnce: HEADERS_AT_ONCE,
      }
    : undefined;
  // A route quote asks about twenty pools at once, so it goes in a few batched requests, each given time for a node
  // that has to fetch pool state first (a fork, a cold public node).
  const quoteClient = createPublicClient({
    chain: network,
    transport: nodes(asked, { batch: { batchSize: 8 }, timeout: 30_000 }),
  });
  const wallet = createWalletClient({
    account,
    chain: network,
    transport: walletTransport(provider),
  });

  /** Before every wallet request: the user can change the wallet's network at any time. */
  const onThisChain = () => matchWalletChain(provider, chain.id, chain.name, chain.native);

  // One signature opens every chain (ADR-0055 K1): this chain's keys come from the same root as the others'. A later
  // visit, or another chain, opens from the sealed root without asking the wallet again.
  const rootChainId = keyRootChainId(chain);
  const root = (await loadKeyRoot(rootChainId, account)) ?? (await openKeyRoot());
  const rootTag = keyRootTag(root);
  const keys = deriveShieldedKeys(root, evmChain(chain.chainId));

  async function openKeyRoot(): Promise<Uint8Array> {
    if (!mayAsk) throw new Error('Open your private balance to go on.');
    const fresh = await signForKeyRoot();
    await saveKeyRoot(rootChainId, account, fresh);
    return fresh;
  }

  async function signForKeyRoot(): Promise<Uint8Array> {
    let signature: Hex;
    try {
      signature = await wallet.signMessage({ message: KEY_ROOT_MESSAGE });
    } catch (e) {
      if (isRejection(e)) throw new RejectedError('You rejected the signature in your wallet.');
      throw e;
    }
    await verifyKeyRootSignature({ address: account, signature });
    return keyRootFromSignature(signature);
  }

  onStep('reading');
  const pool = await readPoolContext(patient, chain.pool);
  const router = relayRouter ? getAddress(relayRouter) : undefined;
  const forwarder = router ? await forwarderOf(patient, router, chain) : null;
  const storeOptions = { keys, pool: pool.address };
  // The configured forwarder, not this session's router: a payout missed by the scan would look unpaid for good.
  const eventsFrom = (node: PublicClient, pageSize: bigint) => ({
    ...rpcEventSource(node, pool.address, chain.feeForwarder ?? undefined, headers),
    pageSize,
  });
  // What a user's own node serves is not known, and a refused page is read in halves from the start, so it gets less.
  const { pageSize, saveEvery } = chain;
  const steady = steadySource(
    eventsFrom(logClient, byDefault || pageSize < saveEvery ? pageSize : saveEvery),
    spare === null
      ? null
      : eventsFrom(
          createPublicClient({ chain: network, transport: http(spare, PATIENTLY) }),
          SPARE_PAGE,
        ),
    () => onStep('reading'),
  );
  const source: PoolEventSource = listed
    ? listedSource(listed, steady, {
        chain: network,
        client: patient,
        pool: pool.address,
        forwarder: chain.feeForwarder ?? undefined,
        startBlock: chain.fromBlock,
      })
    : steady;
  const notes = workerNoteFinder({
    spawn: () => new Worker(new URL('./notes.worker.ts', import.meta.url), { type: 'module' }),
    workers: NOTE_WORKERS,
    ivk: keys.ivk,
  });
  // Pages read before the connection went are saved, so each try goes on from there.
  const { store, scanner } = await untilAnswered(
    () => openScan(keys, pool.domain, source, notes.find, storeOptions, chain, steady.onSpare),
    { wanted, onMiss: () => onSilent() },
  );
  const withdrawals = await WithdrawalLog.open(storeOptions);
  const paidNames = await PaidNames.open(storeOptions);
  const seenPollMs = chain.id === 'local' ? 250 : 1_000;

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
  const builder = new TransactionBuilder({
    keys,
    pool,
    scanner,
    prover,
    holds: await store.loadHolds(),
    // Saved so a reload in the middle of a payment does not pick the notes it is already spending.
    onHoldsChange: (holds) => void store.saveHolds(holds).catch(() => undefined),
  });
  /** The listed tokens and every token added by address or found in the pool, read fresh each time. */
  const poolTokens = (): PoolToken[] => [
    ...chain.tokens,
    ...customTokens(chain.id)
      .filter((c) => !chain.tokens.some((t) => t.address.toLowerCase() === c.address.toLowerCase()))
      .map((c) => ({ symbol: c.label, address: c.address, decimals: c.decimals })),
  ];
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
  const tokenOf = (address: Address): LocalToken | null =>
    tokens().find((t) => tokenAddress(t).toLowerCase() === address.toLowerCase()) ?? null;
  const units = (token: LocalToken, amount: string) => toUnits(amount, decimalsOf(token));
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
  const seconds = (time: bigint | undefined) => (time === undefined ? null : Number(time));

  const mainAddress = mainAddressOf(keys);

  /**
   * Whether the wallet is known to rebuild these keys: it is one that always signs alike, it gave the same root twice,
   * or the keys already hold a payment.
   * Nothing hands the address out before the check, so a payment to it means an earlier signature gave this same root.
   */
  const keysChecked = () => {
    if (signsAlike || isRootChecked(rootChainId, account, rootTag)) return true;
    if (scanner.notes({ includeSpent: true }).length === 0) return false;
    rememberRootChecked(rootChainId, account, rootTag);
    return true;
  };
  let confirming: Promise<void> | null = null;
  /** Has the wallet sign the key message a second time, unless it is known to sign it the same way (ADR-0026 W1). */
  const confirmKeys = (): Promise<void> => {
    if (keysChecked()) return Promise.resolve();
    confirming ??= signForKeyRoot()
      .then((again) => {
        if (closed) throw new Error('This private balance was closed.');
        if (keyRootTag(again) !== rootTag)
          throw new WalletSignsDifferentlyError(
            'This wallet signs differently each time, so it could not open your private balance again. Use another wallet.',
          );
        rememberRootChecked(rootChainId, account, rootTag);
      })
      .finally(() => {
        confirming = null;
      });
    return confirming;
  };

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
    if (unanswered(e))
      return new Error(`Can’t reach ${chain.name} right now. Nothing was sent.`, { cause: e });
    if (e instanceof RangeError)
      return new Error(`Moor can't build that: ${e.message}.`, { cause: e });
    return new Error(
      `The proof failed: ${e instanceof Error ? e.message : String(e)}. Nothing was sent.`,
      { cause: e },
    );
  };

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
  const sales = new Map<LocalToken, { fee: bigint; at: number; from: FeeFromAmount | null }>();
  const isNative = (token: LocalToken) =>
    token === chain.native ||
    tokenAddress(token).toLowerCase() === forwarder?.wrappedNative.toLowerCase();

  /** How `token` can pay `fee` out of its own amount, priced now unless it was a moment ago. */
  const priceFeeIn = async (token: LocalToken, fee: bigint): Promise<FeeFromAmount | null> => {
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
  const knownFeeIn = (token: LocalToken, fee: bigint): FeeFromAmount | null => {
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
  const takenFor = (fee: bigint, source: FeeFromAmount) => source.sale?.sold ?? fee;
  /** The same for terms already made: what they keep from the recipient. */
  const takenBy = (terms: FeeTerms) => (terms.sold > 0n ? terms.sold : terms.fee);

  /** Where a payment's relayers are paid from: a separate private ETH note, or the amount itself. */
  type PaidFrom = 'note' | 'amount';
  type PaymentPlan = SpendPlan & { from: PaidFrom; ownFee: OwnFee | null };

  /**
   * Plans a payment and picks where its relayer fee comes from. A withdrawal pays out of the amount whenever the token
   * can, so accounts with and without a private ETH note look alike; a send prefers the note, which keeps its token
   * hidden (ADR-0049 T6).
   */
  const planPayment = (
    kind: 'send' | 'withdraw',
    token: LocalToken,
    amount: bigint,
    fee: bigint,
  ): PaymentPlan => {
    const plan = (relay?: FeeLaneTerms) => {
      const params = { token: tokenAddress(token), amount, ...(relay && { relay }) };
      return kind === 'send' ? builder.planSend(params) : builder.planWithdraw(params);
    };
    const fromNote = (): PaymentPlan => ({
      ...plan(fee > 0n ? { relayerFee: fee } : undefined),
      from: 'note',
      ownFee: null,
    });
    const source = knownFeeIn(token, fee);
    if (!source) return fromNote();

    const show = (value: bigint) => fromUnits(value, decimalsOf(token));
    const each = feePartOf(fee, source);
    const fromAmount = (): PaymentPlan => {
      try {
        const spend = plan({ relayerFee: fee, fromAmount: source });
        const payers = spend.merges + (kind === 'send' ? 1 : 0);
        return {
          ...spend,
          from: 'amount',
          ownFee: {
            fromPaid: kind === 'withdraw' ? show(takenFor(fee, source)) : 0,
            onTop: show(each * BigInt(payers)),
          },
        };
      } catch (e) {
        if (!(e instanceof InsufficientFundsError) || amount > scanner.balance(assetOf(token)))
          throw e;
        throw new NotPossibleError(
          settling(token)
            ? 'Your last transaction is still settling'
            : 'Leave a little for the relayer fee',
          { cause: e },
        );
      }
    };
    if (kind === 'withdraw') {
      if (takenFor(fee, source) < amount - moorFeeOf(amount)) return fromAmount();
      try {
        return fromNote();
      } catch (e) {
        if (!(e instanceof FeeNoteError)) throw e;
        throw new NotPossibleError('The relayer fee is more than that', { cause: e });
      }
    }
    try {
      return fromNote();
    } catch (e) {
      if (!(e instanceof FeeNoteError)) throw e;
      return fromAmount();
    }
  };
  const localPlan = ({ notes, merges, mixesLabels, ownFee }: PaymentPlan): LocalPlan => ({
    notes,
    merges,
    mixesLabels,
    ownFee,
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

  const ahead = aheadSlot();
  const madeAhead = new WeakSet<PreparedTransaction>();
  type Payment = {
    kind: 'deposit' | 'send' | 'withdraw';
    /** Empty for a deposit. */
    to: string;
    token: LocalToken;
    /** As entered, in units. */
    amount: bigint;
  };

  const depositOf = (token: LocalToken, amount: string): Payment => ({
    kind: 'deposit',
    to: '',
    token,
    amount: units(token, amount),
  });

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
    if (kind === 'deposit') return builder.deposit(params);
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

  const receiptOf = (hash: Hex, progress: Progress, onReplaced?: () => void) =>
    landed(client, hash, {
      wanted: () => !closed,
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

  /**
   * Approval first for a token deposit, then a dry run so a pool refusal shows before the wallet asks, then the send. A
   * deposit takes the sender's own money, so only the connected account may send one.
   */
  const submit = async (tx: PreparedTransaction, progress: Progress) => {
    const anyone = tx.extData.extAmount <= 0n;
    let sender = account;
    const fromWallet = (send: (from: Address) => Promise<Hex>) =>
      sendFrom(provider, account, anyone, (from) => {
        sender = from;
        return send(from);
      });
    try {
      if (tx.approval) {
        const reserve = await depositReserve(patient, tx.to, tx.approval.token);
        const token = tokenOf(tx.approval.token) ?? 'token';
        progress(`Approve ${token} in your wallet`);
        await onThisChain();
        const { token: address, amount } = tx.approval;
        const approval = await fromWallet((from) =>
          wallet.writeContract({
            account: from,
            address,
            abi: erc20Abi,
            functionName: 'approve',
            args: [reserve, amount],
          }),
        );
        progress('Waiting for the approval');
        await confirm(approval, `The ${token} approval`, progress);
      }
      const call = { to: tx.to, data: tx.data, value: tx.value };
      await patient.call({ account, ...call });
      // A deposit spends the wallet's own coin, up to all of it, so its gas limit stays the wallet's to set.
      const gas = tx.value === 0n ? await gasWithRoom(client, account, call) : undefined;
      progress('Confirm in your wallet');
      await onThisChain();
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
        await scanner.sync().catch(() => undefined);
        throw new Error(refused, { cause: e });
      }
      throw e;
    }
  };

  /** Before an action that no relayer pays for: a proof the wallet cannot send is seconds wasted. */
  const walletPays = async (relay: LocalRelay | null | undefined, gas: bigint) => {
    if (!relay) await needGasMoney(client, chain, await senderNow(provider, account), gas);
  };

  /** From the connected wallet: the wallet is the public sender. */
  const selfRun = async (
    progress: Progress,
    build: (relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
  ): Promise<Sent> => {
    const { tx, proofSeconds } = await prepare(progress, () => build());
    let sent: { txHash: Hex; sender: Address };
    try {
      sent = await submit(tx, progress);
    } catch (e) {
      // Refused, rejected, replaced or reverted: the notes were not spent, so a retry may pick them again. A broadcast
      // whose outcome is unknown keeps them held until the scanner sees them spent or the proof's deadline passes.
      if (!(e instanceof UnconfirmedError)) builder.release(tx);
      throw e;
    }
    return { proofSeconds, ...sent, relayer: null, proofs: 1, tx };
  };

  /** Reads the balance back. What was sent is mined by now, so failing here is not a failure to send. */
  const readBack = async (progress: Progress) => {
    progress('Syncing your balance');
    await scanner.sync().catch(() => undefined);
  };

  /** Notes a relayer that sent around the relay router, so its stake burn was skipped (ADR-0043 F3). */
  const checkRoute = async (hash: Hex, relayer: string) => {
    if (!router) return;
    const sent = await client.getTransaction({ hash }).catch(() => null);
    if (sent && !wentThroughRouter(sent.to, router)) markBypassing(relayer);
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
  /**
   * Drops the copies of withdrawals the scan saw arrive. Asking for the balance of a one-time address tells the RPC
   * which withdrawal this wallet cares about, so it is not asked once the pool-wide events have answered.
   */
  /** Payments seen ahead of the scan by the last `watch`. */
  let incoming: IncomingPayment[] = [];
  /** The scan's `rewinds` by then: when it has gone up, a balance may be lower. */
  let rewinds = 0;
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
  const shownWaiting = ({ account: id, terms, forwarder: at, paidOut }: OpenWithdrawal) => {
    const token = tokenOf(terms.token);
    const own = terms.recipient === account;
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
    const submitTo = () =>
      relayClient.submit(
        {
          prepare: async (terms) => {
            const step = await timed(progress, () => build(terms));
            proofSeconds = step.proofSeconds;
            early = madeAhead.has(step.tx);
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
      void checkRoute(result.txHash, result.relayer.address);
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
    relay?: LocalRelay | null,
  ) =>
    throughSilence(progress, () => {
      // Only a null relay means the user chose to send from the wallet; an empty order must not fall back to it.
      if (!relay) return selfRun(progress, build);
      if (relay.order.length === 0)
        throw new Error('No relayer can send this now. Nothing was sent.');
      return relayedRun(progress, build, relay);
    });

  /** Waits until the note a merge made can be spent. The scanner stays behind the head, so it is not there at once. */
  const settled = async (progress: Progress, tx: PreparedTransaction, fromWallet: boolean) => {
    await readBack(progress);
    const spends = new Set(tx.spends.map((n) => n.nullifier));
    if (!scanner.notes().some((n) => spends.has(n.nullifier))) return;
    // Said here, since the wallet asking a second time would otherwise look like a mistake.
    const next = fromWallet ? ', then confirm once more' : '';
    const stop = countDown(scanDelay(chain), (left) => progress(`${left}${next}`));
    try {
      await waitUntilSeen({ scanner, pollMs: seenPollMs, timeoutMs: SEEN_TIMEOUT_MS }, tx);
    } catch (e) {
      throw new NotPossibleError(
        `Your notes were combined, but Moor can’t see the new one yet. Try again in ${waitText(chain.id)}.`,
        { cause: e },
      );
    } finally {
      stop();
    }
  };

  /**
   * Merges first when the payment needs more than two notes (each merge a full transaction the scanner must see
   * before the next), then the payment itself. Every step is sent the same way as the payment.
   */
  const pay = async <P extends Pick<SpendPlan, 'merges' | 'needs'>>(
    progress: Progress,
    plan: () => P,
    merge: (plan: P, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    build: (plan: P, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    relay?: LocalRelay | null,
    onStep?: (step: SwapStep) => void,
  ): Promise<Sent> => {
    let seconds = 0;
    let step = 0;
    let left = planned(plan);
    while (left.merges > 0) {
      step++;
      const [index, total, now] = [step, step + left.merges - 1, left];
      onStep?.({ phase: 'merge', index, total });
      const note = (text: string) =>
        progress(`Combining your balance (${index} of ${total}): ${text}`);
      const merged = await runOne(note, (terms) => merge(now, terms), relay);
      seconds += merged.proofSeconds;
      await settled(note, merged.tx, !relay);
      // Planned again before each step: a merge that paid its own relayer leaves less to cover, and prices move.
      left = planned(plan);
    }
    const last = left;
    const done = await runOne(progress, (terms) => build(last, terms), relay);
    return { ...done, proofSeconds: done.proofSeconds + seconds, proofs: step + 1 };
  };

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

  /**
   * Pays the swap's recipients that did not fit in its proof, one follow-up private send per three, each sent the
   * same way as the swap. A failure leaves the swap done and hands back a retry for the recipients still unpaid.
   *
   * Provisional: ADR-0030 leaves open how follow-up sends are ordered and retried. Here they go in the order entered,
   * share the swap's relayer draw, wait up to five minutes each to be seen, and are retried only when the user asks.
   * A retry first syncs and crosses off every recipient a follow-up of this swap already paid, and waits while an
   * earlier send may still land (its notes held), so nobody is paid twice.
   */
  const followUp = async (
    swapTx: PreparedTransaction,
    /** The token bought, which is what these sends move. */
    token: LocalToken,
    swapDone: Done,
    progress: Progress,
    relay: LocalRelay | null | undefined,
    onStep?: (step: SwapStep) => void,
  ): Promise<Done> => {
    const owed = swapTx.swap?.followUps ?? [];
    if (owed.length === 0) return swapDone;
    await readBack(progress);
    const total = Math.ceil(owed.length / 3);
    let done = swapDone;
    let sent = 0;
    // A follow-up send that failed but may still land: no retry while its notes are held and unspent.
    let inFlight: PreparedTransaction | undefined;

    /** The owed recipients no follow-up of this swap has paid yet, read from the outgoing payments the scanner found. */
    const notPaidYet = (): PlannedPayment[] => {
      const record = scanner.swaps().find((s) => s.commitment === swapTx.commitments[0]);
      if (!record) return [...owed];
      const paid = new Map<string, number>();
      for (const p of scanner.sent()) {
        if (!p.followUp || p.swap !== record.position) continue;
        const key = `${p.recipient}:${p.value}`;
        paid.set(key, (paid.get(key) ?? 0) + 1);
      }
      return owed.filter((p) => {
        const key = `${encodeAddress(p.to)}:${p.amount}`;
        const count = paid.get(key) ?? 0;
        if (count > 0) paid.set(key, count - 1);
        return count === 0;
      });
    };

    const mayStillLand = (tx: PreparedTransaction) => {
      const unspent = new Set(scanner.notes().map((n) => n.nullifier));
      const now = BigInt(Math.floor(Date.now() / 1000));
      const holds = builder.holds;
      return tx.spends.some(
        (n) => unspent.has(n.nullifier) && (holds.get(n.nullifier) ?? 0n) >= now,
      );
    };

    const attempt = async (
      pending: readonly PlannedPayment[],
      progressNow: Progress,
    ): Promise<Done> => {
      const first = total - Math.ceil(pending.length / 3);
      try {
        await payFollowUps({
          builder,
          scanner,
          swap: { ...swapTx, swap: { ...swapTx.swap!, followUps: pending } },
          pollMs: seenPollMs,
          timeoutMs: SEEN_TIMEOUT_MS,
          submit: async (prepareSend) => {
            const index = first + sent + 1;
            onStep?.({ phase: 'followUp', index, total });
            // The review's step list names the send; the button keeps the short note so it fits a phone.
            const step = await runOne(
              progressNow,
              async (terms) => {
                try {
                  return await prepareSend(terms);
                } catch (e) {
                  if (!(e instanceof FeeNoteError)) throw e;
                  return prepareSend((await paidFrom('amount', token, terms)).relay);
                }
              },
              relay,
            );
            await readBack(progressNow);
            done = {
              ...done,
              proofSeconds: done.proofSeconds + step.proofSeconds,
              proofs: done.proofs + 1,
              txHash: step.txHash,
            };
          },
          onSent: () => {
            sent++;
          },
        });
        return done;
      } catch (e) {
        if (!(e instanceof FollowUpError)) throw e;
        sent = 0;
        inFlight = e.prepared;
        throw new FollowUpsUnpaidError(done, e.remaining.length, retry, inFlight !== undefined, {
          cause: e.cause ?? e,
        });
      }
    };

    const retry = async (progressNow: Progress): Promise<Done> => {
      progressNow('Checking who is already paid');
      await untilAnswered(() => scanner.sync(), {
        wanted: () => !closed,
        onMiss: () => progressNow(silentLine(chain.name)),
      });
      const pending = notPaidYet();
      if (inFlight && mayStillLand(inFlight))
        throw new FollowUpsUnpaidError(done, pending.length, retry, true);
      inFlight = undefined;
      if (pending.length === 0) return done;
      return attempt(pending, progressNow);
    };

    return attempt(owed, progress);
  };

  // Every token that already has a reserve here becomes known before the first balance read, so notes of a token
  // someone swapped into for this account show up without adding it by hand. A failure only leaves them unnamed.
  await discoverTokens(patient, chain, pool.address).catch(() => undefined);
  opened = true;
  onSilent = () => undefined;

  return {
    account,
    /** The chain this pool is on, so a session never shows it on another. */
    chain: chain.id,
    /** The chain has the router Private Swap goes through. */
    canSwap: !!chain.swap,
    /** Relayers can be paid out of the amount, so a private ETH note is not needed for it (ADR-0049). */
    feeFromAmount: forwarder !== null,
    /** Where quotes come from: Uniswap's own contracts, or the local chain's TEST-ONLY router. */
    venue: chain.swap?.kind ?? null,
    mainAddress,
    /** Until this is true the Moor address must not be shown, named or paid: `confirmKeys` first. */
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
      await forgetPassedOn();
      return found.length;
    },
    /**
     * One look at the chain nobody asked for: scans, then reads ahead of the scan for payments that are not settled
     * yet. True when something of this account's changed.
     */
    watch: async () => {
      const { found, spent, sent, swaps, transfers } = await scanner.sync();
      // Someone can pay in a token this pool took its first deposit of after it was opened.
      if (found.some((n) => !assetMap().has(n.note.assetId)))
        await discoverTokens(patient, chain, pool.address).catch(() => undefined);
      const ahead = chain.confirmations > 0n ? await scanner.incoming() : [];
      if (closed) throw new Error('This private balance was closed.');
      const known = new Set(incoming.map((p) => p.position));
      const moved =
        ahead.length !== known.size ||
        ahead.some((p) => !known.has(p.position)) ||
        scanner.rewinds !== rewinds ||
        [found, spent, sent, swaps, transfers].some((list) => list.length > 0);
      incoming = ahead;
      rewinds = scanner.rewinds;
      await forgetPassedOn();
      return moved;
    },
    /** Whether the scan is past `block`; it stays some blocks behind the head, so a new transaction shows later. */
    hasScanned: (block: number) => scanner.next > BigInt(block),
    /** The chain's newest block, which the scan stays behind. */
    head: async () => Number(await client.getBlockNumber({ cacheTime: 0 })),
    isClosed: () => closed,
    /** Payments sent to a Moor address, this account's own included, newest first. */
    sent: (): LocalSent[] => {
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
          const token = assetMap().get(p.assetId);
          if (!token) return [];
          return [
            {
              id: `sent-${p.position}`,
              to: p.recipient,
              amount: fromUnits(p.value, decimalsOf(token)),
              token,
              time: seconds(p.time),
              block: Number(p.blockNumber),
              ...(p.transactionHash && { hash: p.transactionHash }),
              viaSwap: p.swap !== undefined,
            },
          ];
        });
    },
    /** Payments to this account's Moor address, newest first. */
    received: (): LocalReceived[] => {
      const settled = [
        ...scanner.notes({ includeSpent: true }).filter((n) => n.received),
        ...scanner.paidToSelf(),
      ]
        .sort((a, b) => a.position - b.position)
        .map((n) => ({ ...n, value: n.note.value, assetId: n.note.assetId, pending: false }));
      const ahead = incoming
        .filter((p) => p.blockNumber >= scanner.next)
        .map((p) => ({ ...p, pending: true }));
      return [...settled, ...ahead].reverse().flatMap((p) => {
        const token = assetMap().get(p.assetId);
        if (!token) return [];
        return [
          {
            id: `recv-${p.position}`,
            pending: p.pending,
            amount: fromUnits(p.value, decimalsOf(token)),
            token,
            time: seconds(p.time),
            block: Number(p.blockNumber),
            ...(p.transactionHash && { hash: p.transactionHash }),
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
              ...(s.transactionHash && { hash: s.transactionHash }),
            },
          ];
        }),
    /** This account's deposits and withdrawals, newest first. */
    transfers: (): LocalTransfer[] => {
      const waiting = new Set(scanner.openWithdrawals().map((w) => w.account));
      return scanner
        .transfers()
        .reverse()
        .flatMap((t) => {
          const token = tokenOf(t.token);
          if (!token) return [];
          return [
            {
              id: `move-${t.position}`,
              kind: t.kind === 'deposit' ? 'Deposit' : 'Withdraw',
              token,
              amount: fromUnits(t.amount, decimalsOf(token)),
              moorFee: fromUnits(t.fee, decimalsOf(token)),
              wallet: t.account,
              ...(t.via && waiting.has(t.via) && { waitingAt: t.via }),
              time: seconds(t.time),
              block: Number(t.blockNumber),
              ...(t.transactionHash && { hash: t.transactionHash }),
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
      const assets = assetMap();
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
    /**
     * The block and gas of a transaction this account just sent or had relayed. Only ever asked for the hash of the
     * user's own action, which the RPC already saw submitted, so it tells the RPC nothing new.
     */
    receipt: async (hash: Hex): Promise<LocalReceipt> => {
      const r = await client.getTransactionReceipt({ hash });
      return {
        block: Number(r.blockNumber),
        gas: fromUnits(r.gasUsed * r.effectiveGasPrice, 18),
      };
    },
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
      const fee = firstFee(relay);
      await throughSilence(progress, () =>
        Promise.all([feeForAction(params.from, fee), feeForAction(params.to, fee)]),
      );
      await walletPays(relay, LEAST_GAS.swap);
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
        ({ inRoute }, terms) => {
          onStep?.({ phase: 'swap', index: 1, total: 1 });
          return builder.swap({
            ...(terms && inRoute ? swapParams(params, true, terms.relayerFee) : swap),
            ...(terms && { relay: { relayerFee: terms.relayerFee, inRoute } }),
          });
        },
        relay,
        onStep,
      );
      return followUp(tx, params.to, done, progress, relay, onStep);
    },
    /**
     * Throws the same readable error as a payment when the balance cannot cover it. `relayFee` (native coin, per
     * transaction) checks that a separate native note can pay the fee lane, as planSwap does.
     */
    planSend: (token: LocalToken, amount: string, relayFee = 0): LocalPlan =>
      planned(() =>
        localPlan(planPayment('send', token, spendUnits(token, amount), wei(relayFee))),
      ),
    planWithdraw: (token: LocalToken, amount: string, relayFee = 0): LocalPlan =>
      planned(() =>
        localPlan(planPayment('withdraw', token, spendUnits(token, amount), wei(relayFee))),
      ),
    deposit: async (token: LocalToken, amount: string, progress: Progress) => {
      const payment = depositOf(token, amount);
      // Checked before the proof, so an amount the reserve cannot take is refused at once.
      const cap = await depositCap(tokenAddress(token));
      const tooMuch =
        cap === null ? null : depositLimit(payment.amount, cap, decimalsOf(token), token);
      if (tooMuch) throw new Error(tooMuch);
      if (!keysChecked()) {
        progress('Sign once more in your wallet');
        await confirmKeys();
      }
      return selfRun(progress, () => provePayment(payment, 'note', undefined));
    },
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
    /** The same for a deposit. The wallet's second signature can still be missing: the press asks for it. */
    proveDepositAhead: (token: LocalToken, amount: string) => {
      ahead.drop();
      try {
        const payment = depositOf(token, amount);
        ahead.start(aheadKey(payment, 'note', undefined), (signal) =>
          buildPayment(payment, 'note', undefined, signal),
        );
      } catch {
        // As above.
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
      const fee = firstFee(relay);
      await throughSilence(progress, () => feeForAction(token, fee));
      await walletPays(relay, LEAST_GAS.payment);
      const { tx: _tx, ...done } = await pay(
        progress,
        () => planPayment('send', token, params.amount, fee),
        async ({ needs, from }, terms) =>
          builder.merge({ ...params, amount: needs, ...(await paidFrom(from, token, terms)) }),
        ({ from }, terms) =>
          provePayment({ kind: 'send', to: to.trim(), token, amount: params.amount }, from, terms),
        relay,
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
      const fee = firstFee(relay);
      await throughSilence(progress, () => feeForAction(token, fee));
      await walletPays(relay, LEAST_GAS.payment);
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
        relay,
      );
      const { terms } = tx;
      const received = -tx.extData.extAmount - (terms ? takenBy(terms) : 0n);
      const waiting = terms && (await leftBehind(done.txHash, terms));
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
      const found = (await waitingNow()).find((w) => w.account === id);
      if (!found) throw new Error('This withdrawal already reached its wallet.');
      const { terms } = found;
      const call = {
        address: found.forwarder,
        abi: moorRelayFeesAbi,
        functionName: terms.recipient === account ? 'claim' : 'release',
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
      await onThisChain();
      const hash = await sendFrom(provider, account, call.functionName === 'release', (from) =>
        wallet.writeContract({ ...call, account: from }),
      ).catch((e: unknown) => {
        throw isRejection(e) ? new RejectedError('Rejected in the wallet.') : e;
      });
      progress('Waiting for the network');
      await confirm(hash, 'The withdrawal', progress);
      return hash;
    },
    /** Fetches the proving files now, so the first proof does not wait for them. */
    loadProver: () => prover.load(),
    /** Stops the proving worker and closes the stores; the keys go with this object. */
    close: () => {
      closed = true;
      ahead.drop();
      prover.terminate();
      notes.close();
      store.close();
      withdrawals.close();
      paidNames.close();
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
 * Resumes the saved scan, or starts over when it cannot be used: a restarted local chain redeploys the pool at the
 * same address, so the old chain's scan opens and must be thrown away. Everything the store holds is found again on
 * chain; only the time of the rescan is lost.
 */
async function openScan(
  keys: ShieldedKeys,
  domain: bigint,
  source: PoolEventSource,
  findNotes: NoteFinder,
  storeOptions: IndexedDbStoreOptions,
  chain: PoolChain,
  onSpare: () => boolean,
) {
  const attempt = async () => {
    const store = await IndexedDbStore.open(storeOptions);
    try {
      const scanner = await Scanner.open({
        keys,
        domain,
        source,
        store,
        confirmations: chain.confirmations,
        settledAfter: chain.settledAfter,
        startBlock: chain.fromBlock,
        saveEvery: chain.saveEvery,
        findNotes,
        mainDiversifier: mainDiversifierOf(keys),
      });
      await scanner.sync();
      return { store, scanner };
    } catch (e) {
      store.close();
      throw e;
    }
  };
  try {
    return await attempt();
  } catch (e) {
    // Another tab saved first: its pages are good, read them again.
    if (e instanceof StoreConflictError) return attempt();
    // A saved scan the chain has since moved away from either has a root the pool never had, or stops fitting the
    // events that follow it.
    const mismatch = e instanceof StaleStoreError || e instanceof ScanIntegrityError;
    if (!mismatch && !(e instanceof StoreError)) throw e;
    // Only the main node's word is enough to throw a scan away: the spare one may just be some blocks behind.
    if (mismatch && onSpare()) throw new NoAnswerError(e.message, { cause: e });
    await IndexedDbStore.delete(storeOptions);
    return attempt();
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
