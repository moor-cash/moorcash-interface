import {
  FeeNoteError,
  InsufficientFundsError,
  InvalidAddressError,
  PaidNames,
  TransactionBuilder,
  deriveShieldedKeys,
  signUsername,
  solanaChain as chainRef,
  tokenAssetId,
  workerNoteFinder,
  workerProver,
  type DirectFee,
  type FeeLaneTerms,
  type PaidName,
  type PreparedTransaction,
  type ProveStage,
  type SwapPlan,
  type UsernameStatement,
} from '@moor/shielded';
import {
  KIND,
  PoolAccounts,
  SolanaNodeError,
  TOKEN_ACCOUNT_BYTES,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  TransactionExpiredError,
  WRAPPED_SOL,
  createTokenAccount,
  decodePayload,
  fromBase58,
  isOnCurve,
  legacyMessage,
  loadPool,
  programAddress,
  programError,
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
  type SolanaAddress,
  type SwapRoute,
} from '@moor/shielded/solana';
import { swapFeeOf } from '@moor/circuits';
import { getAddress, hexToBytes, zeroAddress } from 'viem';
import { silentLine, untilAnswered } from '../lib/keepAsking';
import { waitText } from '../lib/catchUp';
import type { SolanaChain } from '../lib/solanaChain';
import { solanaRelayers, writtenByRelayer, type SolanaRelayer } from '../lib/solanaRelayers';
import { solanaWallet, type SolanaWallet } from '../lib/solanaWallet';
import { fromUnits, toUnits } from '../lib/units';
import { SOLANA_ADDRESS_HINT } from '../lib/walletAddress';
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
import { localPlan, paymentPlanner, type PaidFrom } from './paymentPlan';
import { paymentSteps, type Sent, type Way } from './paymentSteps';
import { NotPossibleError, RejectedError, solanaRefusal } from './refusals';
import { scanKernel } from './scanKernel';
import { SIGNATURE_LAMPORTS, sendFromWallet, sol, type Envelope } from './solanaOwnSend';
import { SolanaRelayError, type SolanaJob } from './solanaRelay';
import { SOLANA_ERRORS } from './solanaErrors';
import { stillPaying } from './stillPaying';
import { walletRoot, type Owner } from './walletRoot';

const NAME = 'Solana';
const NATIVE = 'SOL';
const SOL_DECIMALS = 9;
const NOTE_WORKERS = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
const POLL_MS = 500;
/** How long a relayer has to get a transaction onto the chain: longer than the 150 blocks it can land in. */
const LANDED_MS = 90_000;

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

  const tokens: Record<LocalToken, { address: SolanaAddress; decimals: number }> = {
    [NATIVE]: { address: zeroAddress, decimals: SOL_DECIMALS },
    USDC: { address: chain.usdc, decimals: 6 },
  };
  const named = new Map(
    Object.entries(tokens).map(([symbol, { address, decimals }]) => [
      tokenAssetId(ref, address),
      { symbol, decimals },
    ]),
  );
  const storeOptions = { keys, pool: chain.pool };
  const showSeen = newestOf(
    (state) => balancesOf(state, named),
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
  const source = solanaSource(rpc, accounts, { chain: ref, domain });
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
  const paidNames = await PaidNames.open(storeOptions);

  let onStage: (stage: ProveStage) => void = () => {};
  let stageNow: ProveStage = 'loading';
  const prover = workerProver({
    worker: new Worker(new URL('./prover.worker.ts', import.meta.url), { type: 'module' }),
    wasm: '/__moor/proving/joinsplit.wasm',
    zkey: '/__moor/proving/joinsplit.zkey',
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
    onHoldsChange: (holds) => void store.saveHolds(holds).catch(() => undefined),
  });

  const known = (token: LocalToken) => {
    const at = tokens[token];
    if (!at) throw new Error(`${token} is not a token Moor knows on ${NAME}.`);
    return at;
  };
  const tokenAddress = (token: LocalToken) => known(token).address;
  const decimalsOf = (token: LocalToken) => known(token).decimals;
  const assetOf = (token: LocalToken) =>
    token === NATIVE ? feeAsset : tokenAssetId(ref, tokenAddress(token));
  const assets = new Map(Object.keys(tokens).map((token) => [assetOf(token), token]));
  const tokenOf = (address: string): LocalToken | null =>
    Object.keys(tokens).find((t) => tokenAddress(t) === address) ?? null;
  const units = (token: LocalToken, amount: string) => toUnits(amount, decimalsOf(token));
  /** As in the other engine: an amount that reads as the balance means all of it. */
  const spendUnits = (token: LocalToken, amount: string) => {
    const balance = counted.balance(assetOf(token));
    return Number(amount) === fromUnits(balance, decimalsOf(token))
      ? balance
      : units(token, amount);
  };
  const mintOf = (address: SolanaAddress) => (address === zeroAddress ? WRAPPED_SOL : address);
  const lamports = (sol: number) =>
    sol > 0 ? toUnits(sol.toFixed(SOL_DECIMALS), SOL_DECIMALS) : 0n;

  const mainAddress = mainAddressOf(keys);
  const keysChecked = () => root.isChecked(() => scanner.notes({ includeSpent: true }).length > 0);
  const confirmKeys = () => (keysChecked() ? Promise.resolve() : root.confirm(() => closed));

  const settling = (token?: LocalToken) =>
    counted.moves(token && assetOf(token)) ||
    counted
      .notes()
      .some((n) => builder.holds.has(n.nullifier) && (!token || n.note.assetId === assetOf(token)));

  const readable = (e: unknown): Error => {
    if (e instanceof NotPossibleError || e instanceof FeeNoteShort || e instanceof RejectedError)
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
    const refused = e instanceof SolanaRelayError ? Number(e.reason) : programError(e);
    if (refused !== undefined && SOLANA_ERRORS[refused])
      return new Error(SOLANA_ERRORS[refused], { cause: e });
    if (e instanceof SolanaRelayError)
      return new Error(`The relayer did not send it: ${e.message}. Nothing was sent.`, {
        cause: e,
      });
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

  /** What a relayer asks for one transaction, in the units of `token`; null when it takes no fee in it. */
  const feeIn = (token: LocalToken, fee: bigint): DirectFee | null => {
    if (fee === 0n) return null;
    const asked = solanaRelayers()
      .find((r) => r.fees.get(zeroAddress)?.transaction === fee)
      ?.fees.get(tokenAddress(token));
    if (asked) return { direct: asked.transaction };
    return token === NATIVE ? { direct: fee } : null;
  };

  /** Whether a wallet already has what it needs to be paid, by wallet and token; asked before the form is sent. */
  const ready = new Map<string, boolean>();
  const readyKey = (to: string, token: LocalToken) => `${to}:${token}`;
  const readRecipient = async (to: string, token: LocalToken): Promise<string | null> => {
    let address: SolanaAddress;
    try {
      address = fromBase58(to.trim());
    } catch {
      return SOLANA_ADDRESS_HINT.format;
    }
    // Money sent to a token or a program is lost. The system program owns every wallet, and also what a wallet with
    // several owners keeps its money in, whose address has no key. A new wallet is not there yet.
    const holder = await rpc.account(address, { offset: 0, length: 0 });
    if (holder && holder.owner !== SYSTEM_PROGRAM) return SOLANA_ADDRESS_HINT.program;
    if (!holder && !isOnCurve(address)) return SOLANA_ADDRESS_HINT.notWallet;
    if (token === NATIVE) return null;
    const at = tokenAccountOf(address, tokenAddress(token), TOKEN_PROGRAM);
    ready.set(readyKey(to.trim(), token), (await rpc.account(at)) !== null);
    return null;
  };
  /** The relayer makes a missing token account and is paid for it, in the token. */
  const accountFee = (to: string | undefined, token: LocalToken, fee: bigint) => {
    if (fee === 0n || !to || ready.get(readyKey(to.trim(), token)) !== false) return 0n;
    return (
      solanaRelayers()
        .find((r) => r.fees.get(zeroAddress)?.transaction === fee)
        ?.fees.get(tokenAddress(token))?.tokenAccount ?? 0n
    );
  };

  const planPayment = paymentPlanner<DirectFee>({
    builder,
    scanner: counted,
    tokenAddress,
    assetOf,
    decimalsOf,
    settling,
    feeIn,
    takenFor: (_fee, { direct }) => direct,
  });

  /** A relayer's terms, with its fee out of the amount where that is what pays it. */
  const paidFrom = (
    from: PaidFrom,
    token: LocalToken,
    terms: FeeLaneTerms | undefined,
    extra = 0n,
  ): FeeLaneTerms | undefined => {
    if (!terms || from === 'note') return terms;
    const source = feeIn(token, terms.relayerFee);
    if (!source) throw new NotPossibleError(`No relayer takes its fee in ${token} right now.`);
    return { ...terms, fromAmount: { direct: source.direct + extra } };
  };
  const relayerFor = (relay: LocalRelay): SolanaRelayer => {
    const relayers = solanaRelayers();
    for (const { address } of relay.order) {
      const found = relayers.find((r) => r.address === address.toLowerCase());
      if (found) return found;
    }
    throw new Error('No relayer can send this now. Nothing was sent.');
  };
  const firstFee = (relay: LocalRelay | null | undefined) => {
    const first = relay?.order[0]?.address.toLowerCase();
    const listed = solanaRelayers().find((r) => r.address === first);
    return listed?.fees.get(zeroAddress)?.transaction ?? 0n;
  };

  const ahead = aheadSlot();
  type Payment = {
    kind: 'send' | 'withdraw';
    to: string;
    token: LocalToken;
    amount: bigint;
  };
  const buildPayment = (
    { kind, to, token, amount }: Payment,
    from: PaidFrom,
    terms: FeeLaneTerms | undefined,
    signal?: AbortSignal,
  ) => {
    const extra = kind === 'withdraw' ? accountFee(to, token, terms?.relayerFee ?? 0n) : 0n;
    const relay = paidFrom(from, token, terms, extra);
    const params = {
      token: tokenAddress(token),
      amount,
      ...(relay && { relay }),
      ...(signal && { ahead: { signal } }),
    };
    return kind === 'send'
      ? builder.send({ ...params, to })
      : builder.withdraw({ ...params, recipient: to });
  };
  const aheadKey = (p: Payment, from: PaidFrom, terms: FeeLaneTerms | undefined) =>
    [
      p.kind,
      p.to,
      p.token,
      p.amount,
      from,
      terms?.relayerFee ?? 'wallet',
      p.kind === 'withdraw' ? ready.get(readyKey(p.to, p.token)) : '',
    ].join();
  const provePayment = async (p: Payment, from: PaidFrom, terms: FeeLaneTerms | undefined) => {
    const early = ahead.take(aheadKey(p, from, terms));
    if (early) {
      if (!early.ready) onStage(stageNow);
      const tx = await early.tx.catch(() => null);
      if (tx && builder.hold(tx)) return tx;
    }
    return buildPayment(p, from, terms);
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
  /** Whether the pool took a transaction in: its first note is spent. The pool's word, not the relayer's. */
  const isSpent = async (tx: PreparedTransaction) =>
    (await rpc.account(accounts.spent(tx.nullifiers[0]))) !== null;

  /** The route of a swap, with the accounts its payload only counts. */
  const routes = new WeakMap<PreparedTransaction, SwapRoute>();

  /** The payment itself, for a wallet that sends it: a missing token account is made first, and the wallet pays. */
  const ownPayment = async (tx: PreparedTransaction, payer: SolanaAddress) => {
    const payload = hexToBytes(tx.data);
    const read = decodePayload(payload);
    const { swap, mint, recipient } = read;
    const route = routes.get(tx);
    const metas =
      swap && route
        ? swapAccounts(accounts, payer, read, { ...route, mintOut: swap.mintOut })
        : transactAccounts(accounts, payer, read, TOKEN_PROGRAM);
    const paidOut =
      read.kind === KIND.withdraw && mint !== zeroAddress
        ? await rpc.account(tokenAccountOf(recipient, mint, TOKEN_PROGRAM))
        : undefined;
    return {
      payload,
      before: paidOut === null ? [createTokenAccount(payer, recipient, mint)] : [],
      beforeCost: paidOut === null ? await rpc.rent(TOKEN_ACCOUNT_BYTES) : 0n,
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
  const wayOf = (relay: LocalRelay | null | undefined): Way<PayingWallet> =>
    relay ? { relay } : { relay: null, wallet: paying() };
  const fromOwnWallet = async (
    tx: PreparedTransaction,
    { payer, sign }: PayingWallet,
    progress: Progress,
  ) =>
    sendFromWallet(
      {
        rpc,
        pool: accounts,
        payer,
        sign,
        isPaid: () => untilAnswered(() => isSpent(tx), asking),
        ...(await ownPayment(tx, payer)),
      },
      progress,
    );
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

  const runOne = (
    progress: Progress,
    build: (relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    way: Way<PayingWallet>,
  ): Promise<Sent> =>
    throughSilence(progress, async () => {
      if (!way.relay) return sendOwn(progress, build, way.wallet);
      const relayer = relayerFor(way.relay);
      const fee = relayer.fees.get(zeroAddress)!.transaction;
      const { tx, proofSeconds } = await timed(progress, () => build({ relayerFee: fee }));
      const shown = toBase58(relayer.address);
      progress(`Sending through relayer ${shown.slice(0, 6)}…${shown.slice(-4)}`);
      let job: SolanaJob;
      try {
        job = await relayer.relay.send(tx.data, routes.get(tx)?.accounts);
      } catch (e) {
        // An answer that got lost says nothing: the relayer may have sent it. The pool knows.
        if (!(e instanceof SolanaRelayError)) await wait(3_000);
        if (e instanceof SolanaRelayError || !(await isSpent(tx).catch(() => true))) {
          builder.release(tx);
          await counted.sync().catch(() => undefined);
          throw readable(e);
        }
        throw new Error(
          'The relayer went quiet, and your transaction may still go through. Look at your balance in a minute before you try again.',
          { cause: e },
        );
      }
      progress('Waiting for the network');
      const until = Date.now() + LANDED_MS;
      while (job.status === 'sending' && Date.now() < until) {
        await wait(POLL_MS);
        const last = job;
        job = await relayer.relay.job(last.id).catch(() => last);
      }
      if (job.status !== 'landed' && !(await untilAnswered(() => isSpent(tx), asking))) {
        builder.release(tx);
        throw new Error(
          `The network did not take it: ${job.error?.message ?? 'it came too late'}. Nothing was sent.`,
        );
      }
      return {
        proofSeconds,
        // Solana writes both in base58, which is how they are shown and looked up everywhere outside the proof.
        txHash: job.signature ?? '',
        relayer: shown,
        proofs: 1,
        tx,
      };
    });

  const { pay, followUp } = paymentSteps({
    chain: { id: 'solana', name: NAME },
    scanSeconds: 2,
    pollMs: POLL_MS,
    scanner,
    builder,
    runOne,
    planned,
    fromAmount: (token, terms) => Promise.resolve(paidFrom('amount', token, terms)),
    payingNow: paying,
    isClosed: () => closed,
  });

  /**
   * The wallet's own transaction, small enough for every wallet: it points at the deposit the relayer wrote down. When
   * no relayer does, the wallet writes it down itself.
   */
  const sendDeposit = async (tx: PreparedTransaction, from: PayingWallet, progress: Progress) => {
    progress('Preparing the deposit');
    const { payer } = from;
    const envelope = await writtenByRelayer(tx.data);
    if (!envelope) {
      const { signature } = await fromOwnWallet(tx, from, progress);
      return { txHash: signature, sender: from.address };
    }
    const payload = hexToBytes(tx.data);
    const [{ blockhash, lastValidBlockHeight }, holds, rent] = await Promise.all([
      rpc.blockhash(),
      rpc.balance(payer),
      rpc.rent(0),
    ]);
    // The marks of three spent notes, and what the network has every wallet keep.
    const besides = 4n * rent + SIGNATURE_LAMPORTS + DEPOSIT_PRIORITY_LAMPORTS;
    const { mint, amount } = decodePayload(payload);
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
        transactEnvelope(
          accounts,
          transactAccounts(accounts, payer, decodePayload(payload), TOKEN_PROGRAM),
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
    const { signature } = await sendAndConfirm(rpc, signed!, lastValidBlockHeight);
    return { txHash: signature, sender: from.address };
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

  /** What the exchange pays for `amountIn`, at the price it always has. */
  const exchangeOut = (from: LocalToken, to: LocalToken, amountIn: bigint) => {
    const usdcPerSol = toUnits(String(chain.exchange!.usdcPerSol), 6);
    const one = 10n ** BigInt(SOL_DECIMALS);
    if (from === NATIVE && to === 'USDC') return (amountIn * usdcPerSol) / one;
    return (amountIn * one) / usdcPerSol;
  };
  const exchangeRoute = (from: LocalToken, to: LocalToken, amountIn: bigint): SwapRoute => {
    const { program } = chain.exchange!;
    const desk = programAddress(program, ['exchange']).address;
    const [mintIn, mintOut] = [from, to].map((t) => mintOf(tokenAddress(t))) as [
      SolanaAddress,
      SolanaAddress,
    ];
    const plain = (address: SolanaAddress, writable = false) => ({
      address,
      writable,
      signer: false,
    });
    const data = new DataView(new ArrayBuffer(17));
    data.setUint8(0, 1);
    data.setBigUint64(1, amountIn, true);
    data.setBigUint64(9, exchangeOut(from, to, amountIn), true);
    return {
      program,
      accounts: [
        { address: accounts.scratch, writable: false, signer: true },
        plain(accounts.scratchIn, true),
        plain(accounts.scratchOut, true),
        plain(tokenAccountOf(desk, mintIn, TOKEN_PROGRAM), true),
        plain(tokenAccountOf(desk, mintOut, TOKEN_PROGRAM), true),
        plain(desk),
        plain(TOKEN_PROGRAM),
      ],
      data: new Uint8Array(data.buffer),
    };
  };

  /** What reaches the exchange of an amount entered: the Moor fee and the relayer's come out first. */
  const tradedOf = (from: LocalToken, entered: bigint, fee: bigint) =>
    entered - swapFeeOf(entered) - (feeIn(from, fee)?.direct ?? 0n);
  const tradeOf = (p: LocalSwapParams, fee: bigint) => {
    const amount = spendUnits(p.from, p.amount);
    const source = feeIn(p.from, fee);
    const traded = tradedOf(p.from, amount, fee);
    if (traded <= 0n) throw new NotPossibleError('This swap can’t cover the relayer fee');
    const call = exchangeRoute(p.from, p.to, traded);
    return {
      call,
      params: {
        tokenIn: tokenAddress(p.from),
        tokenOut: tokenAddress(p.to),
        amount,
        minOut: p.minOut,
        route: { call },
        recipients: p.recipients.map((r) => ({ to: r.to.trim(), amount: units(p.to, r.amount) })),
        ...(fee > 0n && { relay: { relayerFee: fee, ...(source && { fromAmount: source }) } }),
      },
    };
  };
  const planTrade = (p: LocalSwapParams, fee: bigint): SwapPlan & { mergesFrom: PaidFrom } => ({
    ...builder.planSwap(tradeOf(p, fee).params),
    mergesFrom: feeIn(p.from, fee) ? 'amount' : 'note',
  });

  /** An empty account has to be left with the rent of one, or the network refuses the payment. */
  const checkRecipient = async (to: string, token: LocalToken, received: bigint) => {
    if (token !== NATIVE) return;
    const [least, holds] = await Promise.all([rpc.rent(0), rpc.balance(fromBase58(to))]);
    if (holds + received < least)
      throw new NotPossibleError(
        `A new Solana wallet has to receive at least ${fromUnits(least, SOL_DECIMALS)} SOL.`,
      );
  };

  // Every token here has its name already, so nothing has to be looked up before a change is shown.
  const lookout = lookOut(counted, { readsAhead: true, onChange: () => Promise.resolve() });

  const planOf = (kind: 'send' | 'withdraw', token: LocalToken, amount: string, relayFee: number) =>
    planned(() => planPayment(kind, token, spendUnits(token, amount), lamports(relayFee)));

  opened = true;
  onSilent = () => undefined;
  show();

  return {
    account: owner.kind === 'evm' ? getAddress(owner.address) : owner.address,
    deposits,
    loadProver: deposits.loadProver,
    receipt: deposits.receipt,
    chain: 'solana',
    canSwap: chain.exchange !== null,
    feeFromAmount: true,
    venue: chain.exchange ? 'test' : null,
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
        Object.keys(tokens).map((t) => [t, fromUnits(counted.balance(assetOf(t)), decimalsOf(t))]),
      ),
    sync: async () => {
      const { found: added } = await counted.sync();
      if (closed) throw new Error('This private balance was closed.');
      return added.length;
    },
    watch: async () => {
      const moved = await lookout.look();
      if (closed) throw new Error('This private balance was closed.');
      return moved;
    },
    hasScanned: (block: number) => scanner.next > BigInt(block),
    isCounted: (block: number) => counted.isCounted(BigInt(block)),
    isSettling: () => counted.moves(),
    scannedTo: () => Number(scanner.next) - 1,
    readingOlder: () => scanner.unread > 0,
    head: async () => Number(await rpc.slot()),
    isClosed: () => closed,
    ...accountHistory({
      scanner,
      mainAddress,
      assets: () => assets,
      tokenOf,
      decimalsOf,
      incoming: lookout.incoming,
      incomingCounts: true,
      write: { hash: signatureText, address: toBase58 },
    }),
    priceRelayFee: async () => {},
    readRecipient,
    spendable: (kind, token, relayFee = 0) => {
      if (!tokens[token]) return 0;
      const balance = counted.balance(assetOf(token));
      const count = counted.notes().filter((n) => n.note.assetId === assetOf(token)).length;
      const each = feeIn(token, lamports(relayFee))?.direct ?? 0n;
      const payers = BigInt(Math.max(count - 2, 0) + (kind === 'send' ? 1 : 0));
      // The pool keeps 0.15% of what leaves it, the relayer's part included, so a little more than the fee is left.
      const reserve = (each * payers * 1_002n) / 1_000n + payers;
      return fromUnits(balance > reserve ? balance - reserve : 0n, decimalsOf(token));
    },
    quoteSwap: (from, to, amount, relayFee = 0): Promise<LocalQuote | null> => {
      if (!chain.exchange || from === to) return Promise.resolve(null);
      const entered = spendUnits(from, amount);
      const traded = tradedOf(from, entered, lamports(relayFee));
      if (traded <= 0n) return Promise.resolve(null);
      const amountOut = exchangeOut(from, to, traded);
      return Promise.resolve({
        amountOut,
        out: fromUnits(amountOut, decimalsOf(to)),
        swapFee: fromUnits(swapFeeOf(entered), decimalsOf(from)),
        route: null,
        paysRelayer: feeIn(from, lamports(relayFee)) !== null,
      });
    },
    planSwap: (params, relayFee = 0): LocalSwapPlan =>
      planned(() => {
        const fee = lamports(relayFee);
        const plan = planTrade(params, fee);
        const own = feeIn(params.from, fee);
        const onTop = fromUnits((own?.direct ?? 0n) * BigInt(plan.merges), decimalsOf(params.from));
        return {
          inRoute: own !== null,
          ownFee: own ? { fromPaid: 0, onTop } : null,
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
      const fee = firstFee(relay);
      const { tx, ...done } = await pay(
        progress,
        () => planTrade(params, fee),
        ({ needs, mergesFrom }, terms) => {
          const paid = paidFrom(mergesFrom, params.from, terms);
          return builder.merge({
            token: tokenAddress(params.from),
            amount: needs,
            ...(paid && { relay: paid }),
          });
        },
        async (_plan, terms) => {
          onStep?.({ phase: 'swap', index: 1, total: 1 });
          const trade = tradeOf(params, terms?.relayerFee ?? 0n);
          const made = await builder.swap(trade.params);
          routes.set(made, trade.call);
          return made;
        },
        way,
        onStep,
      );
      return followUp(tx, params.to, done, progress, way, onStep);
    },
    planSend: (token, amount, relayFee = 0): LocalPlan =>
      localPlan(planOf('send', token, amount, relayFee)),
    planWithdraw: (token, amount, relayFee = 0, to?: string): LocalPlan =>
      planned(() => {
        const fee = lamports(relayFee);
        const extra = accountFee(to, token, fee);
        return localPlan(planPayment('withdraw', token, spendUnits(token, amount), fee, extra));
      }),
    proveAhead: (kind, to, token, amount, relay) => {
      ahead.drop();
      if (!relay) return;
      try {
        const payment = { kind, to: to.trim(), token, amount: spendUnits(token, amount) };
        const fee = firstFee(relay);
        const plan = planPayment(kind, token, payment.amount, fee, accountFee(to, token, fee));
        if (plan.merges > 0) return;
        const terms = { relayerFee: fee };
        ahead.start(aheadKey(payment, plan.from, terms), (signal) =>
          buildPayment(payment, plan.from, terms, signal),
        );
      } catch {
        // The form says what is wrong with it, and so does the press.
      }
    },
    dropAhead: () => ahead.drop(),
    send: async (to, token, amount, progress, relay): Promise<Done> => {
      const params = { token: tokenAddress(token), amount: spendUnits(token, amount) };
      const way = wayOf(relay);
      const fee = firstFee(relay);
      const { tx: _tx, ...done } = await pay(
        progress,
        () => planPayment('send', token, params.amount, fee),
        ({ needs, from }, terms) => {
          const paid = paidFrom(from, token, terms);
          return builder.merge({ ...params, amount: needs, ...(paid && { relay: paid }) });
        },
        ({ from }, terms) =>
          provePayment({ kind: 'send', to: to.trim(), token, amount: params.amount }, from, terms),
        way,
      );
      return done;
    },
    withdraw: async (recipient, token, amount, progress, relay): Promise<Done> => {
      const to = recipient.trim();
      const params = { token: tokenAddress(token), amount: spendUnits(token, amount) };
      const way = wayOf(relay);
      const fee = firstFee(relay);
      await throughSilence(progress, async () => {
        const problem = await untilAnswered(() => readRecipient(to, token), asking);
        if (problem) throw new NotPossibleError(problem);
        const plan = planned(() =>
          planPayment('withdraw', token, params.amount, fee, accountFee(to, token, fee)),
        );
        const taken = plan.from === 'amount' ? (feeIn(token, fee)?.direct ?? 0n) : 0n;
        await checkRecipient(to, token, params.amount - taken);
      });
      const { tx, ...done } = await pay(
        progress,
        () => planPayment('withdraw', token, params.amount, fee, accountFee(to, token, fee)),
        ({ needs, from }, terms) => {
          const paid = paidFrom(from, token, terms);
          return builder.merge({ ...params, amount: needs, ...(paid && { relay: paid }) });
        },
        ({ from }, terms) =>
          provePayment({ kind: 'withdraw', to, token, amount: params.amount }, from, terms),
        way,
      );
      const received = -tx.extData.extAmount - (tx.extData.feeFromAmount ?? 0n);
      return { ...done, received: fromUnits(received, decimalsOf(token)) };
    },
    waitingWithdrawals: () => Promise.resolve([]),
    finishWithdrawal: () =>
      Promise.reject(new Error('On Solana a withdrawal arrives in the transaction that makes it.')),
    toSolana: null,
    close: () => {
      closed = true;
      ahead.drop();
      prover.terminate();
      notes.close();
      store.close();
      paidNames.close();
    },
  };
}
