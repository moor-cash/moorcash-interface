import {
  FeeNoteError,
  InsufficientFundsError,
  InvalidAddressError,
  PaidNames,
  UnpaidSwaps,
  TransactionBuilder,
  deriveShieldedKeys,
  moorFeeOf,
  signUsername,
  solanaChain as chainRef,
  tokenAssetId,
  workerNoteFinder,
  workerProver,
  feePartOf,
  type DirectFee,
  type FeeLaneTerms,
  type Holds,
  type PaidName,
  type PreparedTransaction,
  type ProveStage,
  type SwapPlan,
  type UsernameStatement,
  type NotedCrossing,
} from '@moor/shielded';
import {
  KIND,
  PoolAccounts,
  SolanaNodeError,
  TOKEN_ACCOUNT_BYTES,
  VAULT_BYTES,
  TOKEN_PROGRAM,
  TransactionExpiredError,
  WRAPPED_SOL,
  createTokenAccount,
  openVault,
  readTable,
  decodePayload,
  fromBase58,
  legacyMessage,
  loadPool,
  programError,
  readEnvelope,
  sendAndConfirm,
  signedTransaction,
  solanaRpc,
  solanaSource,
  signatureText,
  swapAccounts,
  toBase58,
  tokenAccountOf,
  transactAccounts,
  transactEnvelope,
  type PoolTransaction,
  type SolanaAddress,
  type SolanaSource,
  type SwapRoute,
} from '@moor/shielded/solana';
import { swapFeeOf } from '@moor/circuits';
import { bytesToHex, getAddress, hexToBytes, zeroAddress, type Hex } from 'viem';
import { NoAnswerError, silentLine, untilAnswered } from '../lib/keepAsking';
import { waitText } from '../lib/catchUp';
import { NO_SOLANA_ROUTE, TOO_LARGE, priceOf } from '../lib/market';
import type { SolanaChain } from '../lib/solanaChain';
import {
  coinOffer,
  isCoinKnown,
  loadSolanaRelayers,
  solanaMiddles,
  solanaRelayers,
  writtenByRelayer,
  type SolanaRelayer,
} from '../lib/solanaRelayers';
import { isTooLarge, losesTooMuch, playMarket, raydiumMarket } from './solanaMarket';
import { readCoins } from '../lib/solanaCoins';
import { solanaWallet, type SolanaWallet } from '../lib/solanaWallet';
import { addCustomToken, describeSolanaToken, markPublic } from '../lib/tokens';
import { fromUnits, toUnits } from '../lib/units';
import { accountHistory } from './accountHistory';
import { aheadSlot } from './ahead';
import { depositor } from './deposits';
import { FeeNoteShort, smallerAmountHelps } from './feeNoteShort';
import { solanaRootChainId } from './keyRootChain';
import { balancesOf, lastSeen, newestOf } from './lastSeen';
import type {
  Deposits,
  Done,
  LocalBalances,
  LocalPlan,
  LocalPool,
  LocalQuote,
  LocalReceipt,
  LocalRelay,
  LocalSwapParams,
  LocalSwapPlan,
  LocalToken,
  OpeningStep,
  Progress,
  SwapStep,
} from './localPool';
import { countAhead } from './countAhead';
import { lookOut } from './lookOut';
import { mainAddressOf, mainDiversifierOf } from './mainAddress';
import { resumeScan } from './openScan';
import { localPlan, paymentPlanner, type AccountFee, type PaidFrom } from './paymentPlan';
import { paymentSteps, type Sent, type Way } from './paymentSteps';
import { UnsettledError, payOnce, type Own } from './payOnce';
import { POOL_ERRORS } from './poolErrors';
import { NotPossibleError, RejectedError, solanaRefusal } from './refusals';
import { scanKernel } from './scanKernel';
import { SIGNATURE_LAMPORTS, sendFromWallet, sol, type Envelope } from './solanaOwnSend';
import { walletProblem } from './solanaRecipient';
import { SolanaRelayError, solanaRelay, type SolanaJob, type SolanaRelay } from './solanaRelay';
import { NOT_ARRIVED, refusalText, relayRefusal } from './solanaErrors';
import { tokenTable } from './solanaTokenTable';
import { stillPaying } from './stillPaying';
import { walletRoot, type Owner } from './walletRoot';

const NAME = 'Solana';
const NATIVE = 'SOL';
/** How many notes a swap takes does not depend on where it goes. */
const ANY_ROUTE: SwapRoute = { program: zeroAddress, accounts: [], data: new Uint8Array() };
const SOL_DECIMALS = 9;
const NOTE_WORKERS = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
const POLL_MS = 500;
/** How long a relayer has to get a transaction onto the chain: longer than the 150 blocks it can land in. */
const LANDED_MS = 90_000;
/** How long the pool is still looked at once a relayer says it is done, or says nothing at all. */
const SETTLE_MS = 10_000;
/** While a relayer is sending, the pool itself is asked only every so many looks. */
const LOOK_EVERY = 5;
/** A payment in line can wait for minutes, and so do many others. */
const LINE_POLL_MS = 3_000;
/** How far the clock of this device may be from the network's. */
const CLOCKS_MS = 60_000;
/** A transaction the wallet has signed is good for 150 blocks, about a minute; the rest is margin. */
const SIGNED_MS = 180_000;
/** A relayer's node can have an envelope a moment before the one this page asks. */
const ENVELOPE_LOOKS = 4;
/** Coins looked up in one request, which is two accounts each and what every node answers at once. */
const READ_TOGETHER = 25;

/** A deposit checks one proof and takes the money; the notes are hashed later, by whoever sends `advance`. */
const DEPOSIT_UNITS = 700_000;
const DEPOSIT_PRIORITY_LAMPORTS = 5_000n;
const LOADED_BYTES = 8 << 20;

const STAGE_NOTES: Record<ProveStage, string> = {
  loading: 'Loading the proving key',
  witness: 'Preparing proof',
  proving: 'Proving',
};

type Opening = {
  wanted?: () => boolean;
  onStep?: (step: OpeningStep) => void;
  /** As in the other engine: the figures of a balance that is open may be wrong, so it has to be closed. */
  onDoubt?: () => void;
  /** What this browser last read, to look at until the balance is open. */
  onSeen?: (balances: LocalBalances) => void;
  mayAsk?: boolean;
};

/**
 * The private balance on Solana (ADR-0068). It does what the engine of the other chains does and answers to the same
 * calls, so every screen works with either. Three things differ: a relayer is paid straight out of the amount, a
 * deposit is signed by a Solana wallet, and new notes can be spent once the pool's tree has them under a root, which
 * the relayer sees to within seconds.
 *
 * It is always read in full from the chain, and checked against the running hash the pool's own account holds: Moor's
 * server has no short list of this pool and keeps no save of it (ADR-0071).
 *
 * The owner only signs the key message, as on every chain. What a wallet pays for comes from the Solana wallet connected
 * now, which can be another one (ADR-0070).
 */
export async function openSolanaPool(
  chain: SolanaChain,
  owner: Owner,
  {
    wanted = () => true,
    onStep = () => undefined,
    onDoubt = () => undefined,
    onSeen = () => undefined,
    mayAsk = true,
  }: Opening = {},
): Promise<LocalPool> {
  let closed = false;
  let opened = false;
  let onSilent = () => onStep('silent');
  const rpc = solanaRpc(chain.rpcs);
  const root = await walletRoot({ owner, rootChainId: solanaRootChainId(), mayAsk });
  const ref = chainRef(chain.chainId);
  const keys = deriveShieldedKeys(root.root, ref);

  const tokens = tokenTable(chain, NATIVE, ref);
  const storeOptions = { keys, pool: chain.pool };
  const showSeen = newestOf(
    (state) => balancesOf(state, tokens().byAsset),
    (balances) => {
      if (!opened && !closed) onSeen(balances);
    },
  );
  // A store that cannot be read is the scan's to deal with.
  lastSeen(storeOptions).then(showSeen, () => undefined);

  onStep('reading');
  const asking = { wanted: () => !closed && wanted(), onMiss: () => onSilent() };
  const found = await untilAnswered(() => loadPool(rpc, chain.program, chain.pool), asking);
  const accounts = new PoolAccounts(found.ref);
  const { domain, feeAsset } = found.state;
  const history = {
    ...{ chain: ref, domain },
    ...(chain.relayerUrl &&
      !chain.isOwnNode && {
        kept: solanaRelay(chain.relayerUrl, chain.pool, chain.chainId).history,
      }),
    ...(chain.archive && { archive: solanaRpc(chain.archive) }),
  };
  const source = solanaSource(rpc, accounts, history);
  const notes = workerNoteFinder({
    spawn: () => new Worker(new URL('./notes.worker.ts', import.meta.url), { type: 'module' }),
    workers: NOTE_WORKERS,
    keys,
    loadKernel: scanKernel,
  });
  const { store, scanner, show } = await untilAnswered(
    () =>
      resumeScan({
        scan: {
          keys,
          domain,
          source,
          // The source hands on only what the network has confirmed and the tree has finished with.
          confirmations: 0n,
          findNotes: notes.find,
          mainDiversifier: mainDiversifierOf(keys),
        },
        store: storeOptions,
        onSpare: () => rpc.onSpare(),
        onDoubt: () => {
          if (!closed) onDoubt();
        },
      }),
    asking,
  ).catch((e: unknown) => {
    notes.close();
    throw e;
  });
  /** What counts: the scan, and what the network has taken in since but cannot be spent yet. */
  const counted = countAhead(scanner, source, {
    ...{ keys, domain },
    mainDiversifier: mainDiversifierOf(keys),
  });
  const paidNames = new PaidNames(storeOptions);
  const unpaid = new UnpaidSwaps(storeOptions);

  let onStage: (stage: ProveStage) => void = () => {};
  let stageNow: ProveStage = 'loading';
  const prover = workerProver({
    worker: new Worker(new URL('./prover.worker.ts', import.meta.url), { type: 'module' }),
    ...chain.proving,
    onProgress: (stage) => {
      stageNow = stage;
      onStage(stage);
    },
  });
  const builder = new TransactionBuilder({
    keys,
    pool: { address: chain.pool, chain: ref, domain, feeAsset, wrappedNative: WRAPPED_SOL },
    scanner: counted,
    prover,
    holds: await store.loadHolds(),
    onHoldsChange: (holds) => saveHolds(holds),
  });
  /** Until when a note is held for a transaction the wallet pays for: null while the wallet has yet to sign it. */
  const signedUntil = new Map<bigint, bigint | null>();
  /** What a later visit has to know. One the wallet never signed can't be sent, so its notes are free again by then. */
  const saveHolds = (holds: Holds) => {
    const kept = [...holds].flatMap(([nullifier, deadline]) => {
      const until = signedUntil.get(nullifier);
      if (until === null) return [];
      return [[nullifier, until !== undefined && until < deadline ? until : deadline] as const];
    });
    void store.saveHolds(new Map(kept)).catch(() => undefined);
  };

  const known = (token: LocalToken) => {
    const at = tokens().byLabel.get(token);
    if (!at) throw new Error(`${token} is not a token Moor knows on ${NAME}.`);
    return at;
  };
  const tokenAddress = (token: LocalToken) => known(token).address;
  const decimalsOf = (token: LocalToken) => known(token).decimals;
  const assetOf = (token: LocalToken) =>
    token === NATIVE ? feeAsset : tokenAssetId(ref, tokenAddress(token));
  const tokenOf = (address: string): LocalToken | null =>
    [...tokens().byLabel].find(([, t]) => t.address === address)?.[0] ?? null;
  /** The program a token belongs to. The coin moves as a token of the first one while it is swapped. */
  const programOf = (mint: SolanaAddress) =>
    [...tokens().byLabel.values()].find((t) => t.address === mint)?.program ?? TOKEN_PROGRAM;
  const units = (token: LocalToken, amount: string) => toUnits(amount, decimalsOf(token));
  /** As in the other engine: an amount that reads as the balance means all of it. */
  const spendUnits = (token: LocalToken, amount: string) => {
    const balance = counted.balance(assetOf(token));
    return Number(amount) === fromUnits(balance, decimalsOf(token))
      ? balance
      : units(token, amount);
  };
  const lamports = (sol: number) =>
    sol > 0 ? toUnits(sol.toFixed(SOL_DECIMALS), SOL_DECIMALS) : 0n;

  const mainAddress = mainAddressOf(keys);
  const keysChecked = () => root.isChecked(() => scanner.notes({ includeSpent: true }).length > 0);
  const confirmKeys = () => (keysChecked() ? Promise.resolve() : root.confirm(() => closed));

  const settling = (token?: LocalToken) =>
    counted.moves(token === undefined ? undefined : assetOf(token)) ||
    counted
      .notes()
      .some((n) => builder.holds.has(n.nullifier) && (!token || n.note.assetId === assetOf(token)));

  const readable = (e: unknown): Error => {
    if (
      e instanceof NotPossibleError ||
      e instanceof FeeNoteShort ||
      e instanceof RejectedError ||
      e instanceof UnsettledError
    )
      return e;
    if (e instanceof FeeNoteError)
      return new FeeNoteShort(
        smallerAmountHelps(
          counted
            .notes()
            .filter((n) => n.note.assetId === feeAsset)
            .map((n) => n.note.value),
          e.amount,
        ),
        NATIVE,
        { cause: e },
      );
    if (e instanceof InsufficientFundsError)
      return new Error(
        settling()
          ? `Your last transaction is still settling. Try again in ${waitText('solana')}.`
          : 'Not enough in your private balance for that.',
        { cause: e },
      );
    if (e instanceof InvalidAddressError)
      return new Error("That Moor address isn't valid on this network.", { cause: e });
    const refused = refusalText(e instanceof SolanaRelayError ? e.reason : programError(e));
    if (refused) return new Error(refused, { cause: e });
    if (e instanceof SolanaRelayError) return new Error(relayRefusal(e.code), { cause: e });
    if (e instanceof TransactionExpiredError)
      return new Error('The network did not take it in time. Nothing was sent.', { cause: e });
    if (e instanceof SolanaNodeError)
      return new Error(`Can’t reach ${NAME} right now. Nothing was sent.`, { cause: e });
    if (e instanceof RangeError)
      return new Error(`Moor can't build that: ${e.message}.`, { cause: e });
    return new Error(
      `The proof failed: ${e instanceof Error ? e.message : String(e)}. Nothing was sent.`,
      { cause: e },
    );
  };
  const planned = <T>(plan: () => T): T => {
    try {
      return plan();
    } catch (e) {
      throw readable(e);
    }
  };
  const throughSilence = async <T>(progress: Progress, act: () => Promise<T>): Promise<T> => {
    let said = false;
    onSilent = () => {
      if (!said) progress(silentLine(NAME));
      said = true;
    };
    try {
      return await act();
    } finally {
      onSilent = () => undefined;
    }
  };

  /** Whether a wallet already has what it needs to be paid, by wallet and token; asked before the form is sent. */
  const ready = new Map<string, boolean>();
  const readyKey = (to: string, token: LocalToken) => `${to}:${token}`;
  const readRecipient = async (to: string, token: LocalToken): Promise<string | null> => {
    const problem = await walletProblem(rpc, to);
    if (problem || token === NATIVE) return problem;
    const { address, program } = known(token);
    const at = tokenAccountOf(fromBase58(to.trim()), address, program);
    ready.set(readyKey(to.trim(), token), (await rpc.account(at)) !== null);
    return null;
  };

  /**
   * Tokens the pool has never had, as the node said last. The first of each needs a vault, which whoever brings or buys it
   * pays for, once for everybody.
   */
  const unopened = new Set<SolanaAddress>();
  const withVault = new Set<SolanaAddress>([zeroAddress]);
  const needsVault = async (mint: SolanaAddress): Promise<boolean> => {
    if (withVault.has(mint)) return false;
    const vault = await rpc.account(accounts.vault(mint).vault, { offset: 0, length: 0 });
    if (vault?.owner !== chain.program) {
      unopened.add(mint);
      return true;
    }
    unopened.delete(mint);
    withVault.add(mint);
    return false;
  };
  const vaultRent = async () => {
    const [vault, held] = await Promise.all([rpc.rent(VAULT_BYTES), rpc.rent(TOKEN_ACCOUNT_BYTES)]);
    return vault + held;
  };

  /** What a relayer asks for one action: as it stood at the press, or as it stands for a form still being filled in. */
  const termsOf = (
    relayer: SolanaRelayer | undefined,
    fee = relayer?.fees.get(zeroAddress)?.transaction ?? 0n,
  ) => {
    const fees = relayer?.fees;
    /** Its proofs name it: the fee goes to whoever submits, and an envelope is there for all to run. */
    const submitter = relayer && { submitter: relayer.address };
    /** For one transaction, in the units of `token`; null when it takes no fee in it. */
    const feeIn = (token: LocalToken): DirectFee | null => {
      if (fee === 0n) return null;
      const asked = fees?.get(tokenAddress(token));
      if (asked) return { direct: asked.transaction };
      return token === NATIVE ? { direct: fee } : null;
    };
    /** It makes a missing token account and is paid for it, in what it takes its fee in. */
    const accountFee = (to: string | undefined, token: LocalToken): AccountFee => {
      const isMissing = fee > 0n && !!to && ready.get(readyKey(to.trim(), token)) === false;
      const asked = (mint: SolanaAddress) =>
        (isMissing ? fees?.get(mint)?.tokenAccount : undefined) ?? 0n;
      return { inToken: asked(tokenAddress(token)), inNative: asked(zeroAddress) };
    };
    /** It makes the vault of a token nobody has bought here before. `from` is what it takes its fee in. */
    const vaultFee = (from: LocalToken, to: LocalToken): AccountFee => {
      const asked = (mint: SolanaAddress) =>
        (fee > 0n && unopened.has(tokenAddress(to)) ? fees?.get(mint)?.vault : undefined) ?? 0n;
      return { inToken: asked(tokenAddress(from)), inNative: asked(zeroAddress) };
    };
    /** Its fee as a proof pays it: from a note of its own, or out of `token`'s amount. */
    const lane = (
      from: PaidFrom,
      token: LocalToken,
      extra?: AccountFee,
    ): FeeLaneTerms | undefined => {
      if (fee === 0n) return undefined;
      if (from === 'note') return { relayerFee: fee + (extra?.inNative ?? 0n), ...submitter };
      const source = feeIn(token);
      if (!source) throw new NotPossibleError(`No relayer takes its fee in ${token} right now.`);
      return {
        relayerFee: fee,
        fromAmount: { direct: source.direct + (extra?.inToken ?? 0n) },
        ...submitter,
      };
    };
    const plan = paymentPlanner<DirectFee>({
      builder,
      scanner: counted,
      tokenAddress,
      assetOf,
      decimalsOf,
      settling,
      feeIn,
      takenFor: (_fee, { direct }) => direct,
    });
    return {
      fee,
      submitter,
      accountFee,
      vaultFee,
      feeIn,
      lane,
      plan: (kind: 'send' | 'withdraw', token: LocalToken, amount: bigint, to?: string) =>
        plan(kind, token, amount, fee, kind === 'withdraw' ? accountFee(to, token) : undefined),
    };
  };
  type Terms = ReturnType<typeof termsOf>;
  const NO_RELAYER = termsOf(undefined);
  /** As the relayer that asks `fee` lists them now. */
  const termsNow = (fee: number) => termsAt(lamports(fee));
  const termsAt = (asked: bigint) => {
    if (asked === 0n) return NO_RELAYER;
    const listed = solanaRelayers().find((r) => r.fees.get(zeroAddress)?.transaction === asked);
    return termsOf(listed, asked);
  };

  const relayerFor = (relay: LocalRelay): SolanaRelayer => {
    const relayers = solanaRelayers();
    for (const { address } of relay.order) {
      const found = relayers.find((r) => r.address === address.toLowerCase());
      if (found) return found;
    }
    throw new Error('No relayer can send this now. Nothing was sent.');
  };
  /** Who sends an action, on the terms that were shown when it was pressed. More than that is only paid after a yes. */
  const agreed = new WeakMap<LocalRelay, { relayer: SolanaRelayer; terms: Terms }>();
  const agree = (relay: LocalRelay) => {
    const relayer = relayerFor(relay);
    const now = { relayer, terms: termsOf(relayer) };
    agreed.set(relay, now);
    return now;
  };
  const termsFor = (relay: LocalRelay | null | undefined) =>
    relay ? (agreed.get(relay) ?? agree(relay)).terms : NO_RELAYER;

  const ahead = aheadSlot();
  type Payment = {
    kind: 'send' | 'withdraw';
    to: string;
    token: LocalToken;
    amount: bigint;
    /** Set when it goes to the one-time key of a swap to another chain. */
    crossing?: NotedCrossing;
  };
  const laneOf = ({ kind, to, token }: Payment, from: PaidFrom, terms: Terms) =>
    terms.lane(from, token, kind === 'withdraw' ? terms.accountFee(to, token) : undefined);
  const buildPayment = (p: Payment, relay: FeeLaneTerms | undefined, signal?: AbortSignal) => {
    const params = {
      token: tokenAddress(p.token),
      amount: p.amount,
      ...(relay && { relay }),
      ...(signal && { ahead: { signal } }),
    };
    if (p.crossing) return builder.withdrawToCrossing({ ...params, crossing: p.crossing });
    return p.kind === 'send'
      ? builder.send({ ...params, to: p.to })
      : builder.withdraw({ ...params, recipient: p.to });
  };
  const paymentKey = (p: Payment) => [p.kind, p.to, p.token, p.amount].join();
  const aheadKey = (p: Payment, relay: FeeLaneTerms | undefined) =>
    [
      paymentKey(p),
      relay?.relayerFee ?? 'wallet',
      relay?.fromAmount && 'direct' in relay.fromAmount ? relay.fromAmount.direct : '',
      relay?.submitter ?? '',
    ].join();
  const provePayment = async (p: Payment, relay: FeeLaneTerms | undefined) => {
    const early = ahead.take(aheadKey(p, relay));
    if (early) {
      if (!early.ready) onStage(stageNow);
      const tx = await early.tx.catch(() => null);
      if (tx && builder.hold(tx)) return tx;
    }
    return buildPayment(p, relay);
  };
  /** Builds and proves; the time covers note selection, encryption and the proof, as the user waits for it. */
  const timed = async (progress: Progress, build: () => Promise<PreparedTransaction>) => {
    onStage = (stage) => progress(STAGE_NOTES[stage]);
    const start = performance.now();
    try {
      const tx = await build();
      return { tx, proofSeconds: (performance.now() - start) / 1000 };
    } catch (e) {
      throw readable(e);
    } finally {
      onStage = () => {};
    }
  };

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Whether its first note is spent. Anybody can send a coin to that address; only the program makes it its own. */
  const isSpent = async (tx: PreparedTransaction) =>
    (await rpc.account(accounts.spent(tx.nullifiers[0]), { offset: 0, length: 0 }))?.owner ===
    chain.program;
  /**
   * The signature under which the pool took a transaction in; null when it did not. The word of the pool, never of a
   * relayer. Another payment can have spent the same note, so it is the transaction's own note that has to be there.
   */
  const landed = async (tx: PreparedTransaction): Promise<string | null> => {
    if (!(await untilAnswered(() => isSpent(tx), asking))) return null;
    for (const until = Date.now() + SETTLE_MS; ; await wait(POLL_MS)) {
      await untilAnswered(() => counted.sync(), asking);
      const signature = counted.signatureOf(tx.commitments[0]);
      if (signature || Date.now() >= until) return signature ?? null;
    }
  };
  const once = payOnce({
    hasLanded: async (tx) => (await landed(tx)) !== null,
    release: (tx) => builder.release(tx),
  });

  const market = chain.exchange
    ? playMarket(chain.exchange, accounts, chain.tokens[0]!.mint)
    : raydiumMarket({
        rpc,
        pool: accounts,
        tokens: chain.tokens,
        // Without the relayer nobody says where such a coin trades, which is no answer rather than a no.
        poolsOf: (mint) =>
          coinOffer(mint).then(
            ({ pools }) => pools,
            (cause: unknown) => {
              throw new NoAnswerError('No relayer says where this trades.', { cause });
            },
          ),
        middles: solanaMiddles,
      });
  /** The route of a swap, with the accounts its payload only counts. */
  const routes = new WeakMap<PreparedTransaction, SwapRoute>();

  /** The payment itself, for a wallet that sends it: a missing token account is made first, and the wallet pays. */
  /** Read for each swap a wallet pays for: one that was taken down meanwhile would only waste its yes. */
  const tableNow = async () =>
    chain.table && readTable(chain.table, await rpc.account(chain.table));
  const ownPayment = async (tx: PreparedTransaction, payer: SolanaAddress) => {
    const payload = hexToBytes(tx.data);
    const read = decodePayload(payload);
    const { swap, mint, recipient } = read;
    const route = routes.get(tx);
    const program = programOf(mint);
    const metas =
      swap && route
        ? swapAccounts(
            accounts,
            payer,
            read,
            { ...route, mintOut: swap.mintOut },
            { in: program, out: programOf(swap.mintOut) },
          )
        : transactAccounts(accounts, payer, read, program);
    const taken = swap ? swap.mintOut : mint;
    const [paidOut, isFirst, table] = await Promise.all([
      read.kind === KIND.withdraw && mint !== zeroAddress
        ? rpc.account(tokenAccountOf(recipient, mint, program))
        : undefined,
      (swap || read.kind === KIND.deposit) && needsVault(taken),
      swap ? tableNow() : null,
    ]);
    return {
      payload,
      table,
      before: [
        ...(paidOut === null ? [createTokenAccount(payer, recipient, mint, program)] : []),
        ...(isFirst ? [openVault(accounts, payer, taken, programOf(taken))] : []),
      ],
      beforeCost:
        (paidOut === null ? await rpc.rent(TOKEN_ACCOUNT_BYTES) : 0n) +
        (isFirst ? await vaultRent() : 0n),
      ...(read.kind === KIND.deposit && mint === zeroAddress && { deposits: read.amount }),
      pay: (envelope: Envelope) => transactEnvelope(accounts, metas, envelope, !!swap),
    };
  };
  /** The wallet that pays for one action. Taken at the press, so another one connected meanwhile does not finish it. */
  const paying = () => {
    const from = solanaWallet();
    if (!from) throw new NotPossibleError('Connect your Solana wallet first.');
    const { address } = from;
    const sign: SolanaWallet['sign'] = async (transactions) => {
      const now = solanaWallet();
      stillPaying(address, { closed, payer: now?.address });
      return now!.sign(transactions);
    };
    return { address, payer: fromBase58(address), sign };
  };
  type PayingWallet = ReturnType<typeof paying>;
  const wayOf = (relay: LocalRelay | null | undefined): Way<PayingWallet> => {
    if (!relay) return { relay: null, wallet: paying() };
    agree(relay);
    return { relay };
  };
  const fromOwnWallet = async (
    tx: PreparedTransaction,
    { payer, sign }: PayingWallet,
    progress: Progress,
  ) => {
    const holdUntil = (until: bigint | null) => {
      for (const { nullifier } of tx.spends) signedUntil.set(nullifier, until);
      saveHolds(builder.holds);
    };
    holdUntil(null);
    try {
      return await sendFromWallet(
        {
          rpc,
          pool: accounts,
          payer,
          sign: async (transactions) => {
            const signed = await sign(transactions);
            holdUntil(BigInt(Math.floor((Date.now() + SIGNED_MS) / 1000)));
            once.handOver(tx, Date.now() + SIGNED_MS);
            return signed;
          },
          landed: () => landed(tx),
          ...(await ownPayment(tx, payer)),
        },
        progress,
      );
    } finally {
      for (const { nullifier } of tx.spends) signedUntil.delete(nullifier);
    }
  };
  const sendOwn = async (
    progress: Progress,
    build: () => Promise<PreparedTransaction>,
    from: PayingWallet,
  ): Promise<Sent> => {
    const { tx, proofSeconds } = await timed(progress, build);
    try {
      const { signature } = await fromOwnWallet(tx, from, progress);
      return {
        proofSeconds,
        txHash: signature,
        sender: from.address,
        relayer: null,
        proofs: 1,
        tx,
      };
    } catch (e) {
      builder.release(tx);
      throw readable(e);
    }
  };

  /** Waits for the pool to have what a relayer was given; null when it is given up. */
  const arrival = async (
    tx: PreparedTransaction,
    relay: SolanaRelay,
    post: () => Promise<SolanaJob>,
    first: SolanaJob | null,
    progress: Progress,
  ) => {
    let job = first;
    let until = Date.now() + (job ? LANDED_MS : SETTLE_MS);
    let isInLine = false;
    for (let round = 1; ; round++) {
      const wasInLine: boolean = isInLine;
      isInLine = job?.status === 'waiting';
      if (round === 1 || isInLine !== wasInLine)
        progress(isInLine ? 'In line at the relayer' : 'Waiting for the network');
      // The time it has to land starts with its turn.
      if (isInLine || (wasInLine && job?.status === 'sending')) until = Date.now() + LANDED_MS;
      const isSending = job?.status === 'sending' || isInLine;
      const isOver = job?.status === 'landed' || job?.status === 'failed';
      if (!isSending || round % LOOK_EVERY === 0) {
        const signature = await landed(tx);
        if (signature || Date.now() >= until) return { signature, job };
      }
      await wait(isInLine ? LINE_POLL_MS : POLL_MS);
      if (isOver) continue;
      if (!job) {
        // The same request has the same job, however often it is posted.
        job = await post().catch(() => null);
        if (job) until = Date.now() + LANDED_MS;
        continue;
      }
      const last = job;
      // A relayer that was started again knows of nobody in line, so it gets the payment once more.
      job = await relay
        .job(last.id)
        .catch((e: unknown) =>
          e instanceof SolanaRelayError && e.code === 'not_found' && isInLine ? null : last,
        );
      // What it says is over can still be on its way to the node this page asks.
      if (job?.status === 'landed' || job?.status === 'failed')
        until = Math.min(until, Date.now() + SETTLE_MS);
    }
  };
  /** After a relayer turned a fee down: whether it lists a higher one by now, and the person pays that. */
  const paysMore = async (relay: LocalRelay, tx: PreparedTransaction) => {
    const before = termsFor(relay);
    await loadSolanaRelayers().catch(() => undefined);
    const { relayer, terms } = agree(relay);
    const token = tx.extData.feeFromAmount
      ? tokenOf(decodePayload(hexToBytes(tx.data)).mint)
      : NATIVE;
    const [was, asks] = [before, terms].map((t) => (token && t.feeIn(token)?.direct) ?? 0n) as [
      bigint,
      bigint,
    ];
    if (!token || asks <= was) return false;
    const shown = (fee: bigint) => fromUnits(fee, decimalsOf(token));
    const isFine = await relay.confirmFeeIncrease({
      previousFee: shown(was),
      newFee: shown(asks),
      token,
      relayer: shortAddress(relayer),
    });
    if (isFine) return true;
    throw new NotPossibleError('Stopped before a higher fee. Nothing was sent.');
  };
  const shortAddress = ({ address }: SolanaRelayer) => {
    const text = toBase58(address);
    return `${text.slice(0, 6)}…${text.slice(-4)}`;
  };

  const runOne = (
    progress: Progress,
    build: (relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    way: Way<PayingWallet>,
  ): Promise<Sent> =>
    throughSilence(progress, async () => {
      if (!way.relay) return sendOwn(progress, build, way.wallet);
      for (;;) {
        const { relayer, terms } = agreed.get(way.relay) ?? agree(way.relay);
        const { tx, proofSeconds } = await timed(progress, () =>
          build({ relayerFee: terms.fee, ...terms.submitter }),
        );
        progress(`Sending through relayer ${shortAddress(relayer)}`);
        once.handOver(tx, Number(tx.extData.deadline) * 1000 + CLOCKS_MS);
        const { mint, swap } = decodePayload(hexToBytes(tx.data));
        const post = () =>
          relayer.relay.send(tx.data, {
            route: routes.get(tx)?.accounts ?? [],
            programs: { in: programOf(mint), ...(swap && { out: programOf(swap.mintOut) }) },
          });
        let first: SolanaJob | null = null;
        try {
          first = await post();
        } catch (e) {
          if (e instanceof SolanaRelayError) {
            builder.release(tx);
            if (e.code === 'fee_too_low' && (await paysMore(way.relay, tx))) continue;
            await counted.sync().catch(() => undefined);
            throw readable(e);
          }
          // An answer that got lost says nothing: the relayer may have sent it. The pool knows.
        }
        const { signature, job } = await arrival(tx, relayer.relay, post, first, progress);
        if (!signature) throw notArrived(tx, job);
        return {
          proofSeconds,
          txHash: signature,
          relayer: toBase58(relayer.address),
          proofs: 1,
          tx,
        };
      }
    });
  /** Its notes stay held: whatever the relayer says, it can still send it. */
  const notArrived = (tx: PreparedTransaction, job: SolanaJob | null) => {
    const spent = counted.notes({ includeSpent: true }).filter((n) => n.spent);
    const taken = new Set(spent.map((n) => n.nullifier));
    if (tx.spends.some((n) => taken.has(n.nullifier)))
      return new NotPossibleError(POOL_ERRORS.NullifierAlreadySpent);
    return new UnsettledError(refusalText(job?.reason) ?? NOT_ARRIVED, tx);
  };

  const { pay, followUp, payUnpaid, ...owing } = paymentSteps({
    chain: { id: 'solana', name: NAME },
    scanSeconds: 2,
    pollMs: POLL_MS,
    scanner,
    builder,
    runOne,
    planned,
    fromAmount: (token, _terms, { relay }) =>
      Promise.resolve(termsFor(relay).lane('amount', token)),
    payingNow: paying,
    isClosed: () => closed,
    unpaid,
    tokenOf,
    decimalsOf,
  });

  /** What a relayer says it wrote down, once it is there as it should be. With anything else the wallet does it alone. */
  const checkedEnvelope = async (payload: Hex) => {
    const { mint } = decodePayload(hexToBytes(payload));
    const said = await writtenByRelayer(payload, programOf(mint));
    for (let look = 0; said && look < ENVELOPE_LOOKS; look++) {
      if (look > 0) await wait(POLL_MS);
      const account = await rpc.account(said.address).catch(() => null);
      if (!account || account.owner !== chain.program) continue;
      const { writer, pool, payload: written } = readEnvelope(account.data);
      const isOurs =
        writer === said.writer && pool === chain.pool && bytesToHex(written) === payload;
      return isOurs ? said : null;
    }
    return null;
  };

  /**
   * The wallet's own transaction, small enough for every wallet: it points at the deposit the relayer wrote down. When
   * no relayer does, the wallet writes it down itself.
   */
  const sendDeposit = async (tx: PreparedTransaction, from: PayingWallet, progress: Progress) => {
    progress('Preparing the deposit');
    const { payer } = from;
    const envelope = await checkedEnvelope(tx.data);
    if (!envelope) {
      const { signature } = await fromOwnWallet(tx, from, progress);
      return { txHash: signature, sender: from.address };
    }
    const payload = hexToBytes(tx.data);
    const { mint, amount } = decodePayload(payload);
    const [{ blockhash, lastValidBlockHeight }, holds, rent, isFirst] = await Promise.all([
      rpc.blockhash(),
      rpc.balance(payer),
      rpc.rent(0),
      needsVault(mint),
    ]);
    // The marks of three spent notes, and what the network has every wallet keep.
    const besides =
      4n * rent +
      SIGNATURE_LAMPORTS +
      DEPOSIT_PRIORITY_LAMPORTS +
      (isFirst ? await vaultRent() : 0n);
    if (holds < besides + (mint === zeroAddress ? amount : 0n))
      throw new NotPossibleError(
        `Your Solana wallet needs about ${sol(besides)} SOL besides what you deposit.`,
      );
    const message = legacyMessage({
      payer,
      blockhash,
      limits: {
        units: DEPOSIT_UNITS,
        priorityFee: DEPOSIT_PRIORITY_LAMPORTS,
        loadedBytes: LOADED_BYTES,
      },
      instructions: [
        ...(isFirst ? [openVault(accounts, payer, mint, programOf(mint))] : []),
        transactEnvelope(
          accounts,
          transactAccounts(accounts, payer, decodePayload(payload), programOf(mint)),
          { ...envelope, payload },
        ),
      ],
    });
    progress('Confirm in your wallet');
    const [signed] = await from
      .sign([signedTransaction(message, [new Uint8Array(64)])])
      .catch((e: unknown) => {
        throw solanaRefusal(e);
      });
    progress('Waiting for the network');
    const sent = await sendAndConfirm(rpc, signed!, lastValidBlockHeight).catch(
      async (e: unknown) => {
        // Before anybody is told that nothing was sent, the pool is asked.
        const signature = await landed(tx);
        if (!signature) throw e;
        return { signature };
      },
    );
    return { txHash: sent.signature, sender: from.address };
  };

  const deposits: Deposits = {
    ...depositor({
      chain: 'solana',
      paying,
      ahead,
      build: (params) => builder.deposit(params),
      root: () => Promise.resolve(scanner.tree.root),
      addressOf: tokenAddress,
      units,
      // The program takes any amount.
      limit: () => Promise.resolve(null),
      keysChecked,
      confirmKeys,
      prove: timed,
      onStillProving: () => onStage(stageNow),
      submit: (tx, from, progress) =>
        throughSilence(progress, () => sendDeposit(tx, from, progress)).catch((e: unknown) => {
          throw readable(e);
        }),
    }),
    loadProver: () => prover.load(),
    receipt: async (signature: string): Promise<LocalReceipt> => {
      const info = await rpc.transaction(signature);
      if (!info) throw new Error('The node does not have this transaction yet.');
      return { block: info.slot, gas: fromUnits(info.fee, SOL_DECIMALS) };
    },
  };

  const merge = (token: LocalToken, amount: bigint, relay: FeeLaneTerms | undefined) =>
    builder.merge({ token: tokenAddress(token), amount, ...(relay && { relay }) });
  const onlyOnce = <T>(progress: Progress, payment: string, pay: (own: Own) => Promise<T>) =>
    throughSilence(progress, () => once.run(payment, pay));
  const payOut = (
    payment: Payment,
    progress: Progress,
    relay: LocalRelay | null | undefined,
    way: Way<PayingWallet>,
  ) =>
    onlyOnce(progress, paymentKey(payment), (own) =>
      pay(
        progress,
        () => termsFor(relay).plan(payment.kind, payment.token, payment.amount, payment.to),
        ({ needs, from }) => merge(payment.token, needs, termsFor(relay).lane(from, payment.token)),
        async ({ from }) =>
          own(await provePayment(payment, laneOf(payment, from, termsFor(relay)))),
        way,
      ),
    );

  /** What is traded of an amount entered: the Moor fee and the relayer's come out first. */
  const tradedOf = (from: LocalToken, entered: bigint, fee: DirectFee | null) =>
    entered - swapFeeOf(entered) - (fee?.direct ?? 0n);
  /** What the relayer takes out of the amount of a swap, or null when its fee comes from a note of its own. */
  const takenFrom = (from: LocalToken, to: LocalToken, terms: Terms): DirectFee | null => {
    const own = terms.feeIn(from);
    return own && { direct: own.direct + terms.vaultFee(from, to).inToken };
  };
  const tradeOf = (p: LocalSwapParams, terms: Terms) => {
    const amount = spendUnits(p.from, p.amount);
    const source = takenFrom(p.from, p.to, terms);
    const onTop = source ? 0n : terms.vaultFee(p.from, p.to).inNative;
    const traded = tradedOf(p.from, amount, source);
    if (traded <= 0n) throw new NotPossibleError('This swap can’t cover the relayer fee');
    return {
      traded,
      params: {
        tokenIn: tokenAddress(p.from),
        tokenOut: tokenAddress(p.to),
        amount,
        minOut: p.minOut,
        recipients: p.recipients.map((r) => ({ to: r.to.trim(), amount: units(p.to, r.amount) })),
        ...(terms.fee > 0n && {
          relay: {
            relayerFee: terms.fee + onTop,
            ...(source && { fromAmount: source }),
            ...terms.submitter,
          },
        }),
      },
    };
  };
  const planTrade = (p: LocalSwapParams, terms: Terms): SwapPlan & { mergesFrom: PaidFrom } => ({
    ...builder.planSwap({ ...tradeOf(p, terms).params, route: { call: ANY_ROUTE } }),
    mergesFrom: terms.feeIn(p.from) ? 'amount' : 'note',
  });
  /** The call as the pools stand now, which is not begun when it would bring less than was agreed to. */
  const callFor = async (p: LocalSwapParams, traded: bigint): Promise<SwapRoute> => {
    const pair = [tokenAddress(p.from), tokenAddress(p.to)] as const;
    await untilAnswered(() => market.look(...pair, true), asking);
    const trade = market.best(...pair, traded);
    if (!trade || trade.out < p.minOut)
      throw new NotPossibleError(POOL_ERRORS['Too little received']);
    return trade.call;
  };

  /** An empty account has to be left with the rent of one, or the network refuses the payment. */
  const checkRecipient = async (to: string, token: LocalToken, received: bigint) => {
    if (token !== NATIVE) return;
    const [least, holds] = await Promise.all([rpc.rent(0), rpc.balance(fromBase58(to))]);
    if (holds + received < least)
      throw new NotPossibleError(
        `A new Solana wallet has to receive at least ${fromUnits(least, SOL_DECIMALS)} SOL.`,
      );
  };

  const isListed = (mint: SolanaAddress) =>
    mint === zeroAddress || chain.tokens.some((t) => t.mint === mint);
  /** Coins that cannot be shown: no record names them, or no wallet shows the amount that moves. */
  const unnameable = new Set<bigint>();
  let whole: SolanaSource | undefined;
  /**
   * Somebody can pay in a coin this browser never heard of, and a note only carries a number made from the coin's address.
   * Every coin the pool took in is named in its records, so the one with that number is among them. It fails when a node
   * does not answer, and then has to be called again.
   */
  const nameCoins = async () => {
    const idOf = (mint: SolanaAddress) => tokenAssetId(ref, mint);
    /** Of all this account ever held or moved, so its history is complete too. */
    const unknown = () => {
      const { byAsset } = tokens();
      const moved = new Set([
        ...scanner.swaps().flatMap((s) => [s.tokenIn, s.tokenOut]),
        ...scanner.transfers().map((t) => t.token),
      ]);
      const ids = new Set([
        ...scanner.notes({ includeSpent: true }).map((n) => n.note.assetId),
        ...scanner.sent().map((p) => p.assetId),
        ...[...moved].map(idOf),
      ]);
      return new Set([...ids].filter((id) => !byAsset.has(id) && !unnameable.has(id)));
    };
    const lookIn = async (transactions: readonly PoolTransaction[]) => {
      const wanted = unknown();
      const isWanted = (mint: SolanaAddress) => wanted.has(idOf(mint));
      const mints = new Set(
        transactions.flatMap(({ record: { mint, swap } }) => [
          mint,
          ...(swap ? [swap.mintOut] : []),
        ]),
      );
      const all = [...mints].filter((mint) => !isListed(mint));
      const found = all.filter(isWanted);
      if (found.length === 0) return;
      // Others of the pool are read along with them, so the node does not learn which of all these somebody holds.
      const others = all.filter((mint) => !isWanted(mint)).reverse();
      const asked = [
        ...found,
        ...others.slice(0, Math.max(READ_TOGETHER - found.length, 0)),
      ].sort();
      const coins = await readCoins(rpc, asked);
      asked.forEach((mint, i) => {
        if (!isWanted(mint)) return;
        const coin = coins[i];
        if (coin && coin.refused !== 'scaled')
          addCustomToken('solana', { ...describeSolanaToken(coin), isPrivate: true });
        else unnameable.add(idOf(mint));
      });
    };
    if (unknown().size > 0) await lookIn(source.transactions());
    if (unknown().size === 0) return;
    // It came in before the saved scan ends.
    whole ??= solanaSource(rpc, accounts, history);
    await whole.refresh();
    await lookIn(whole.transactions());
    unknown().forEach((id) => unnameable.add(id));
    whole = undefined;
  };
  let isNamed = false;
  const nameNew = () =>
    nameCoins().then(
      () => (isNamed = true),
      () => (isNamed = false),
    );
  await nameNew();
  const lookout = lookOut(counted, { readsAhead: true, onChange: nameNew });

  const planOf = (
    kind: 'send' | 'withdraw',
    token: LocalToken,
    amount: string,
    relayFee: number,
    to?: string,
  ) => {
    try {
      return planned(() => termsNow(relayFee).plan(kind, token, spendUnits(token, amount), to));
    } catch (e) {
      const mint = tokenAddress(token);
      if (!(e instanceof FeeNoteShort) || isListed(mint) || isCoinKnown(mint)) throw e;
      throw new NotPossibleError('Waiting for the relayer’s fee', { cause: e });
    }
  };

  opened = true;
  onSilent = () => undefined;
  show();

  /** Stands for a one-time key where only the cost of paying one is asked. Its account always has to be made. */
  const NEW_KEY = 'new';
  const toNewKey = (key: string, token: LocalToken) => {
    if (token !== NATIVE) ready.set(readyKey(key, token), false);
    return key;
  };
  const crossingsHere = async (at: NonNullable<SolanaChain['crossings']>) => {
    const [{ solanaCrossings }, { solanaSponsorship }, { bridgePrices }] = await Promise.all([
      import('./crossingSolana'),
      import('./solanaSponsor'),
      import('../lib/bridgePrices'),
    ]);
    return solanaCrossings({
      ...{ at, pool: accounts, keys, scanner, rpc, market, tokenOf, needsVault, vaultRent, landed },
      prices: bridgePrices(at.prices),
      sponsorship: solanaSponsorship({
        rpc,
        payers: async () => {
          if (solanaRelayers().length === 0) await loadSolanaRelayers().catch(() => undefined);
          return solanaRelayers();
        },
      }),
      usd: (token) => priceOf(token),
      coin: (token) => {
        const { address, decimals, program } = known(token);
        return { mint: address, decimals, ...(program && { program }) };
      },
      withdraw: async ({ token, amount, crossing, key }, progress, relay) => {
        const to = toNewKey(toBase58(key), token);
        const payment = { kind: 'withdraw' as const, to, token, amount, crossing };
        const { tx: _, ...done } = await payOut(payment, progress, relay, wayOf(relay));
        return done;
      },
      received: (token, amount, published) => {
        const terms = termsAt(published);
        const taken = terms.feeIn(token)?.direct;
        const extra = terms.accountFee(toNewKey(NEW_KEY, token), token).inToken;
        return amount - moorFeeOf(amount) - (taken === undefined ? 0n : taken + extra);
      },
      deposit: async (params, progress) => {
        const put = () => builder.deposit({ ...params, root: scanner.tree.root });
        return (await timed(progress, put)).tx;
      },
    });
  };
  /** Swaps to and from the other chains; loaded only where there are any. */
  const crossing = chain.crossings && (await crossingsHere(chain.crossings));

  return {
    account: owner.kind === 'evm' ? getAddress(owner.address) : owner.address,
    deposits,
    loadProver: deposits.loadProver,
    receipt: deposits.receipt,
    chain: 'solana',
    canSwap: true,
    feeFromAmount: true,
    mainAddress,
    keysChecked,
    confirmKeys,
    signUsername: (statement: UsernameStatement) => {
      if (closed) throw new Error('This private balance was closed.');
      return signUsername(keys, mainAddress, statement);
    },
    paidNames: () => paidNames.load(),
    savePaidName: (paid: PaidName) => paidNames.save(paid),
    balances: (): LocalBalances =>
      Object.fromEntries(
        [...tokens().byLabel.keys()].map((t) => [
          t,
          fromUnits(counted.balance(assetOf(t)), decimalsOf(t)),
        ]),
      ),
    sync: async () => {
      const { found: added } = await counted.sync();
      if (closed) throw new Error('This private balance was closed.');
      return added.length;
    },
    watch: async () => {
      const moved = await lookout.look();
      const named = !moved && !isNamed && (await nameNew());
      if (closed) throw new Error('This private balance was closed.');
      return moved || named;
    },
    hasScanned: (block: number) => counted.hasScanned(BigInt(block)),
    isCounted: (block: number) => counted.isCounted(BigInt(block)),
    isSettling: () => counted.moves(),
    scannedTo: () => Number(scanner.next) - 1,
    // A coin that has no name yet is not on screen either.
    readingOlder: () => scanner.unread > 0 || !isNamed,
    head: async () => Number(await rpc.slot()),
    isClosed: () => closed,
    ...accountHistory({
      scanner,
      mainAddress,
      assets: () => new Map([...tokens().byAsset].map(([id, { symbol }]) => [id, symbol])),
      tokenOf,
      decimalsOf,
      incoming: lookout.incoming,
      incomingCounts: true,
      write: { hash: signatureText, address: toBase58 },
      crossing,
    }),
    priceRelayFee: async (_fee, ...of) => {
      // What it asks in the listed ones it says by itself.
      const others = of.map(tokenAddress).filter((mint) => !isListed(mint));
      await Promise.all(others.map(coinOffer));
    },
    readRecipient,
    spendable: (kind, token, relayFee = 0) => {
      if (!tokens().byLabel.has(token)) return 0;
      const balance = counted.balance(assetOf(token));
      if (balance === 0n) return 0;
      const terms = termsNow(relayFee);
      const source = terms.feeIn(token);
      const each = source ? feePartOf(lamports(relayFee), source) : 0n;
      const count = counted.notes().filter((n) => n.note.assetId === assetOf(token)).length;
      const most = Math.max(count - 2, 0) + (kind === 'send' ? 1 : 0);
      const less = (payers: number) => balance - each * BigInt(payers);
      const isPossible = (amount: bigint) => {
        try {
          return terms.plan(kind === 'send' ? 'send' : 'withdraw', token, amount).merges <= most;
        } catch {
          return false;
        }
      };
      let payers = 0;
      while (payers < most && !isPossible(less(payers))) payers++;
      const left = less(payers);
      return fromUnits(left > 0n ? left : 0n, decimalsOf(token));
    },
    quoteSwap: async (from, to, amount, relayFee = 0): Promise<LocalQuote | null> => {
      const entered = spendUnits(from, amount);
      const pair = [tokenAddress(from), tokenAddress(to)] as const;
      if (from === to || entered <= 0n) return null;
      await Promise.all([market.look(...pair), needsVault(pair[1])]);
      // The look also asks the relayer about a coin that is not listed, and only then its fee in it is known.
      const taken = takenFrom(from, to, termsNow(relayFee));
      const traded = tradedOf(from, entered, taken);
      if (traded <= 0n) return null;
      if (!market.joins(...pair)) throw new Error(NO_SOLANA_ROUTE);
      const trade = market.best(...pair, traded);
      if (trade ? losesTooMuch(trade) : isTooLarge(market, ...pair, traded))
        throw new Error(TOO_LARGE);
      if (!trade) return null;
      const through = trade.via.map((mint) => tokenOf(mint) ?? NATIVE).join(' and ');
      return {
        amountOut: trade.out,
        out: fromUnits(trade.out, decimalsOf(to)),
        swapFee: fromUnits(swapFeeOf(entered), decimalsOf(from)),
        route: chain.exchange ? null : `Raydium${through && `, through ${through}`}`,
        paysRelayer: taken !== null,
        ...(taken && { relayerTakes: fromUnits(taken.direct, decimalsOf(from)) }),
      };
    },
    planSwap: (params, relayFee = 0): LocalSwapPlan =>
      planned(() => {
        const terms = termsNow(relayFee);
        const plan = planTrade(params, terms);
        const own = terms.feeIn(params.from);
        const onTop = fromUnits((own?.direct ?? 0n) * BigInt(plan.merges), decimalsOf(params.from));
        return {
          inRoute: own !== null,
          ownFee: own ? { fromPaid: 0, onTop } : null,
          accountFee: own
            ? 0
            : fromUnits(terms.vaultFee(params.from, params.to).inNative, SOL_DECIMALS),
          notes: plan.notes,
          merges: plan.merges,
          mixesLabels: plan.mixesLabels,
          inProof: plan.inProof.length,
          followUps: plan.followUps.length,
          followUpSends: plan.followUpSends,
          change: fromUnits(plan.change, decimalsOf(params.from)),
        };
      }),
    swap: async (
      params: LocalSwapParams,
      progress: Progress,
      relay?: LocalRelay | null,
      onStep?: (step: SwapStep) => void,
    ): Promise<Done> => {
      const way = wayOf(relay);
      const terms = () => termsFor(relay);
      const { from, to, amount, recipients } = params;
      await throughSilence(progress, () =>
        untilAnswered(() => needsVault(tokenAddress(to)), asking),
      );
      const payment = ['swap', from, to, amount, ...recipients.flatMap((r) => [r.to, r.amount])];
      const { tx, ...done } = await onlyOnce(progress, payment.join(), (own) =>
        pay(
          progress,
          () => planTrade(params, terms()),
          ({ needs, mergesFrom }) => merge(from, needs, terms().lane(mergesFrom, from)),
          async () => {
            onStep?.({ phase: 'swap', index: 1, total: 1 });
            const trade = tradeOf(params, terms());
            const call = await callFor(params, trade.traded);
            const made = own(await builder.swap({ ...trade.params, route: { call } }));
            routes.set(made, call);
            return made;
          },
          way,
          onStep,
        ),
      );
      return followUp(tx, to, done, progress, way, onStep);
    },
    ...owing,
    payUnpaid: (id, progress, relay) => payUnpaid(id, progress, wayOf(relay)),
    planSend: (token, amount, relayFee = 0): LocalPlan =>
      localPlan(planOf('send', token, amount, relayFee)),
    /** What is typed, and what a relayer asks, in the units of the chain. */
    spends: spendUnits,
    relayFeeUnits: lamports,
    planWithdraw: (token, amount, relayFee = 0, to?: string): LocalPlan =>
      localPlan(planOf('withdraw', token, amount, relayFee, to), SOL_DECIMALS),
    proveAhead: (kind, to, token, amount, relay) => {
      ahead.drop();
      if (!relay) return;
      try {
        const payment = { kind, to: to.trim(), token, amount: spendUnits(token, amount) };
        const terms = termsOf(relayerFor(relay));
        const plan = terms.plan(kind, token, payment.amount, payment.to);
        if (plan.merges > 0) return;
        const lane = laneOf(payment, plan.from, terms);
        ahead.start(aheadKey(payment, lane), (signal) => buildPayment(payment, lane, signal));
      } catch {
        // The form says what is wrong with it, and so does the press.
      }
    },
    dropAhead: () => ahead.drop(),
    send: async (to, token, amount, progress, relay): Promise<Done> => {
      const payment = {
        kind: 'send' as const,
        to: to.trim(),
        token,
        amount: spendUnits(token, amount),
      };
      const { tx: _tx, ...done } = await payOut(payment, progress, relay, wayOf(relay));
      return done;
    },
    withdraw: async (recipient, token, amount, progress, relay): Promise<Done> => {
      const to = recipient.trim();
      const payment = { kind: 'withdraw' as const, to, token, amount: spendUnits(token, amount) };
      const way = wayOf(relay);
      await throughSilence(progress, async () => {
        const problem = await untilAnswered(() => readRecipient(to, token), asking);
        if (problem) throw new NotPossibleError(problem);
        const terms = termsFor(relay);
        const plan = planned(() => terms.plan('withdraw', token, payment.amount, to));
        const taken = plan.from === 'amount' ? (terms.feeIn(token)?.direct ?? 0n) : 0n;
        await checkRecipient(to, token, payment.amount - moorFeeOf(payment.amount) - taken);
      });
      const { tx, ...done } = await payOut(payment, progress, relay, way);
      const received = -tx.extData.extAmount - (tx.extData.feeFromAmount ?? 0n);
      if (solanaWallet()?.address === to) markPublic('solana', tokenAddress(token));
      return { ...done, received: fromUnits(received, decimalsOf(token)) };
    },
    waitingWithdrawals: () => Promise.resolve([]),
    finishWithdrawal: () =>
      Promise.reject(new Error('On Solana a withdrawal arrives in the transaction that makes it.')),
    toSolana: null,
    crossing,
    close: () => {
      closed = true;
      ahead.drop();
      prover.terminate();
      notes.close();
      store.close();
      paidNames.close();
      unpaid.close();
    },
  };
}
