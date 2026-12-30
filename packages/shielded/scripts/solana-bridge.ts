/**
 * Stands in for the bridge on this computer: answers the two questions the app asks deBridge, reads the orders its real
 * contract takes on a local copy of a chain, and pays them on the local Solana chain out of play money (ADR-0058). It is
 * also the app's Solana node for the bridge's own program, which the local chain does not have: what that program says of an
 * order, and a cancellation, end here, and everything else is passed on.
 *
 *   npx tsx scripts/solana-bridge.ts <EVM node url> <Solana node url> [port]
 *
 * `POST /hold` stops it paying and `POST /pay` starts it again. `POST /return/<order id>` gives an order's money back, as the
 * bridge does once somebody cancels it. `POST /rate/<percent>` makes it pay that much of what it should.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';

import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { base64 } from '@scure/base';
import {
  createPublicClient,
  createTestClient,
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  hexToBytes,
  http,
  parseAbi,
  toBytes,
  type Address,
  type Hex,
} from 'viem';

import { concatBytes, toHex } from '../src/bytes';
import {
  BRIDGE_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  bridgeOrderAccount,
  createTokenAccount,
  firstSignature,
  fromBase58,
  legacyMessage,
  lookupTables,
  messageOf,
  sendAndConfirm,
  signatureText,
  signedTransaction,
  accountKeys,
  solanaRpc,
  toBase58,
  tokenAccountOf,
  transferSol,
} from '../src/solana/index';
import type { Instruction, SolanaAddress } from '../src/solana/index';

const DLN_SOURCE = getAddress('0xeF4fB24aD0916217251F553c0596F8Edc630EB66');
const SOLANA = 7565164n;
const SOL = '1'.repeat(32);
/** The real USDC, which stands for the play one here. */
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDC_PER_SOL = 60n;
/** What it keeps: 0.12% and five cents. */
const MARGIN_BPS = 12n;
const COST = 50_000n;
const DLN_ABI = parseAbi([
  'struct Order { uint64 makerOrderNonce; bytes makerSrc; uint256 giveChainId; bytes giveTokenAddress; uint256 giveAmount; uint256 takeChainId; bytes takeTokenAddress; uint256 takeAmount; bytes receiverDst; bytes givePatchAuthoritySrc; bytes orderAuthorityAddressDst; bytes allowedTakerDst; bytes allowedCancelBeneficiarySrc; bytes externalCall; }',
  'event CreatedOrder(Order order, bytes32 orderId, bytes affiliateFee, uint256 nativeFixFee, uint256 percentFee, uint32 referralCode, bytes metadata)',
]);

const [evmUrl = 'http://127.0.0.1:8745', solanaUrl = 'http://127.0.0.1:8899', port = '8795'] =
  process.argv.slice(2);
const say = (line: string) => process.stdout.write(`bridge: ${line}\n`);
const evm = createPublicClient({ transport: http(evmUrl) });
const cheats = createTestClient({ mode: 'anvil', transport: http(evmUrl) });
const rpc = solanaRpc(solanaUrl);

const secrets = new Map<SolanaAddress, Uint8Array>();
const keyOf = (name: string) => {
  const seed = sha256(toBytes(`moor local ${name}`));
  const address = toHex(ed25519.getPublicKey(seed));
  secrets.set(address, seed);
  return address;
};
/** Whoever may make play USDC pays the orders. */
const payer = keyOf('creator');
const playUsdc = keyOf('usdc');

type Placed = {
  give: Address;
  /** All that was given: the bridge keeps its own 0.04% out of it, and the order names what is left. */
  giveAmount: bigint;
  take: string;
  takeAmount: bigint;
  receiver: SolanaAddress;
  orderKey: SolanaAddress;
  cancelTo: Address;
  fixFee: bigint;
  status: string;
};
const orders = new Map<string, Placed>();
let paying = true;
/** Percent of the fair price it pays. */
let rate = 100n;

const decimalsAt = new Map<string, number>();
const decimalsOf = async (token: Address) => {
  const known = decimalsAt.get(token);
  if (known !== undefined) return known;
  const read = await evm.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' });
  decimalsAt.set(token, read);
  return read;
};

/** What it pays for `amount` of a stablecoin, in the smallest units of what is bought. */
async function worth(give: Address, amount: bigint, take: string): Promise<bigint> {
  const usd = (amount * 1_000_000n) / 10n ** BigInt(await decimalsOf(give));
  const left = (((usd * (10_000n - MARGIN_BPS)) / 10_000n - COST) * rate) / 100n;
  if (left <= 0n) return 0n;
  return take === SOL ? (left * 1_000n) / USDC_PER_SOL : left;
}

const NAMES: Record<string, { symbol: string; name: string; decimals: number }> = {
  [SOL]: { symbol: 'SOL', name: 'Solana', decimals: 9 },
  [USDC]: { symbol: 'USDC', name: 'USD Coin', decimals: 6 },
};

async function quote(query: URLSearchParams): Promise<[number, unknown]> {
  const take = query.get('dstChainTokenOut') ?? '';
  const token = NAMES[take];
  if (!token) return [400, { errorCode: 152, errorId: 'NOT_A_TOKEN' }];
  const amount = BigInt(query.get('srcChainTokenInAmount') ?? '0');
  const give = getAddress(query.get('srcChainTokenIn') ?? '');
  const out = await worth(give, amount, take);
  if (out === 0n) return [400, { errorCode: 12, errorId: 'ERROR_LOW_GIVE_AMOUNT' }];
  const usd = (Number(out) / 10 ** token.decimals) * (take === SOL ? Number(USDC_PER_SOL) : 1);
  return [
    200,
    {
      estimation: {
        dstChainTokenOut: {
          ...token,
          address: take,
          amount: String(out),
          recommendedAmount: String(out),
          recommendedApproximateUsdValue: usd,
        },
      },
      order: { approximateFulfillmentDelay: 1 },
      fixFee: '1000000000000000',
    },
  ];
}

async function run(...instructions: Instruction[]) {
  const { blockhash, lastValidBlockHeight } = await rpc.blockhash();
  const message = legacyMessage({ payer, instructions, blockhash, limits: { units: 400_000 } });
  const blank = Array.from({ length: message[0]! }, () => new Uint8Array(64));
  const signers = accountKeys(signedTransaction(message, blank)).slice(0, message[0]);
  const signatures = signers.map((key) => ed25519.sign(message, secrets.get(key)!));
  await sendAndConfirm(rpc, signedTransaction(message, signatures), lastValidBlockHeight);
}

async function pay({ take, takeAmount, receiver }: Placed) {
  if (take === SOL) return run(transferSol(payer, receiver, takeAmount));
  const amount = new Uint8Array(8);
  new DataView(amount.buffer).setBigUint64(0, takeAmount, true);
  return run(createTokenAccount(payer, receiver, playUsdc), {
    program: TOKEN_PROGRAM,
    accounts: [
      { address: playUsdc, writable: true },
      { address: tokenAccountOf(receiver, playUsdc), writable: true },
      { address: payer, signer: true },
    ],
    data: concatBytes(Uint8Array.of(7), amount),
  });
}

/** Has the bridge's contract say that an order's money went back, at the place its own answer comes from. */
async function tellSource(id: string) {
  const data = encodeFunctionData({ abi: GIVE_ORDERS, args: [id as Hex] });
  const { accessList } = await evm.createAccessList({ to: DLN_SOURCE, data });
  for (const { address, storageKeys } of accessList) {
    if (address.toLowerCase() !== DLN_SOURCE.toLowerCase()) continue;
    for (const slot of storageKeys) {
      const kept = BigInt((await evm.getStorageAt({ address: DLN_SOURCE, slot })) ?? 0n);
      const value = toHexWord(kept - 1n + 3n);
      if ((kept & 0xffn) !== 1n) continue;
      await cheats.setStorageAt({ address: DLN_SOURCE, index: slot, value });
      if (Number((await stateThere(id as Hex)) & 0xffn) === 3) return;
      await cheats.setStorageAt({ address: DLN_SOURCE, index: slot, value: toHexWord(kept) });
    }
  }
  throw new Error('the bridge has no such order');
}
const GIVE_ORDERS = parseAbi(['function giveOrders(bytes32) view returns (uint8, uint256)']);
const stateThere = async (id: Hex) =>
  BigInt(
    (
      await evm.readContract({
        address: DLN_SOURCE,
        abi: GIVE_ORDERS,
        functionName: 'giveOrders',
        args: [id],
      })
    )[0],
  );
const toHexWord = (value: bigint): Hex => `0x${value.toString(16).padStart(64, '0')}`;

/** A real cancellation from the bridge's server, with another order's number, key and address in it. */
const SAMPLE = readFileSync(
  new URL('../test/fixtures/bridge-cancel.txt', import.meta.url),
  'utf8',
).trim();
const SAMPLE_ORDER = 'ab'.repeat(32);
const SAMPLE_KEY = toHex(ed25519.getPublicKey(new Uint8Array(32).fill(9))).slice(2);
const SAMPLE_REFUND = `${'00'.repeat(19)}a1`;
const [SAMPLE_TABLE] = lookupTables(hexToBytes(`0x${SAMPLE}`));
function cancelTx(id: string): [number, unknown] {
  const order = orders.get(id);
  if (order?.status !== 'Created')
    return [400, { errorCode: 16, errorId: 'ORDER_ALREADY_FULFILLED' }];
  const account = (number: string) => bridgeOrderAccount(`0x${number}`).slice(2);
  const data = SAMPLE.replaceAll(account(SAMPLE_ORDER), account(id.slice(2)))
    .replaceAll(SAMPLE_ORDER, id.slice(2))
    .replaceAll(SAMPLE_KEY, order.orderKey.slice(2))
    .replaceAll(SAMPLE_REFUND, order.cancelTo.slice(2).toLowerCase());
  return [200, { data: `0x${data}` }];
}

const STATES: Record<string, number> = { Fulfilled: 4, SentOrderCancel: 3, ClaimedOrderCancel: 3 };
/** An account of the bridge's program, or its table of addresses. */
function bridgeAccount(address: string) {
  const known = [...orders].find(([id]) => toBase58(bridgeOrderAccount(id as Hex)) === address);
  if (known) {
    const state = STATES[known[1].status];
    if (!state) return { value: null };
    const data = concatBytes(
      hexToBytes('0x2aa95a78469f6f77'),
      Uint8Array.of(state),
      new Uint8Array(97),
    );
    return { value: wire(BRIDGE_PROGRAM, data) };
  }
  if (address !== toBase58(SAMPLE_TABLE!)) return null;
  const table = new Uint8Array(56 + 64 * 32).map((_, i) => (i < 56 ? 0 : (i % 251) + 1));
  return { value: wire(SYSTEM_PROGRAM, table) };
}
const wire = (owner: SolanaAddress, data: Uint8Array) => ({
  owner: toBase58(owner),
  lamports: 1_000_000,
  executable: false,
  data: [base64.encode(data), 'base64'],
});

const cancelled = new Set<string>();
/** Takes a cancellation as the program would: signed by whoever pays and by the order's own key. */
function takeCancel(transaction: Uint8Array): string {
  const message = messageOf(transaction);
  const [payerKey, orderKey] = accountKeys(transaction);
  const valid = [payerKey!, orderKey!].every((key, i) =>
    ed25519.verify(transaction.slice(1 + 64 * i, 65 + 64 * i), message, key.slice(2)),
  );
  const found = [...orders].find(([, o]) => o.orderKey === orderKey && o.status === 'Created');
  if (!valid || !found) throw new Error('this cancellation is not signed by an open order');
  const [id, order] = found;
  order.status = 'SentOrderCancel';
  say(`cancelled ${id.slice(0, 10)}`);
  setTimeout(() => void giveBack(id).catch((e: unknown) => say(String(e))), CANCEL_MS);
  const signature = signatureText(toHex(firstSignature(transaction)));
  cancelled.add(signature);
  return signature;
}
/** How long the money of a cancelled order takes to come back here. The real bridge takes minutes. */
const CANCEL_MS = 6_000;

type Call = { id: unknown; method: string; params: [never, ...unknown[]] };
async function node(call: Call): Promise<unknown> {
  const { id, method, params } = call;
  const result = (value: unknown) => ({ jsonrpc: '2.0', id, result: value });
  if (method === 'getAccountInfo') {
    const own = bridgeAccount(params[0]);
    if (own) return result({ context: { slot: 1 }, ...own });
  }
  if (method === 'getSignatureStatuses' && (params[0] as string[]).every((s) => cancelled.has(s)))
    return result({
      context: { slot: 1 },
      value: [{ slot: 1, err: null, confirmations: 1, confirmationStatus: 'confirmed' }],
    });
  if (method === 'sendTransaction') {
    const transaction = base64.decode(params[0]);
    if (accountKeys(transaction).includes(BRIDGE_PROGRAM)) return result(takeCancel(transaction));
  }
  const passed = await fetch(solanaUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(call),
  });
  return passed.json();
}
async function bodyOf(req: IncomingMessage): Promise<string> {
  let text = '';
  for await (const part of req) text += String(part);
  return text;
}

/** Sends what an order holds back to where its maker said a cancelled one goes. */
async function giveBack(id: string) {
  const order = orders.get(id);
  if (!order || !['Created', 'SentOrderCancel'].includes(order.status))
    throw new Error('no open order of that number');
  await cheats.impersonateAccount({ address: DLN_SOURCE });
  const send = (tx: { to: Address; data?: Hex; value?: bigint }) =>
    evm.request({
      method: 'eth_sendTransaction' as never,
      params: [
        {
          from: DLN_SOURCE,
          to: tx.to,
          data: tx.data ?? '0x',
          value: `0x${(tx.value ?? 0n).toString(16)}`,
        },
      ] as never,
    });
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [order.cancelTo, order.giveAmount],
  });
  for (const tx of [
    { to: order.give, data },
    { to: order.cancelTo, value: order.fixFee },
  ]) {
    const receipt = await evm.waitForTransactionReceipt({ hash: await send(tx) });
    if (receipt.status !== 'success') throw new Error('the money did not go back');
  }
  await tellSource(id);
  order.status = 'ClaimedOrderCancel';
  say(`gave ${id.slice(0, 10)} back`);
}

let next = await evm.getBlockNumber();
async function look() {
  const head = await evm.getBlockNumber({ cacheTime: 0 });
  if (head < next) return;
  const logs = await evm.getLogs({ address: DLN_SOURCE, fromBlock: next, toBlock: head });
  next = head + 1n;
  for (const log of logs) {
    let event;
    try {
      event = decodeEventLog({ abi: DLN_ABI, data: log.data, topics: log.topics });
    } catch {
      continue;
    }
    const { order, orderId, nativeFixFee, percentFee } = event.args;
    if (order.takeChainId !== SOLANA) continue;
    const take = [SOL, USDC].find((mint) => fromBase58(mint) === order.takeTokenAddress);
    orders.set(orderId, {
      give: getAddress(order.giveTokenAddress),
      giveAmount: order.giveAmount + percentFee,
      take: take ?? '',
      takeAmount: order.takeAmount,
      receiver: order.receiverDst,
      orderKey: order.orderAuthorityAddressDst,
      cancelTo: getAddress(order.allowedCancelBeneficiarySrc),
      fixFee: nativeFixFee,
      status: 'Created',
    });
    say(
      `order ${orderId.slice(0, 10)} gives ${order.giveAmount + percentFee}, asks ${order.takeAmount}`,
    );
  }
  if (!paying) return;
  for (const [id, order] of orders) {
    if (order.status !== 'Created' || !order.take) continue;
    if (order.takeAmount > (await worth(order.give, order.giveAmount, order.take))) continue;
    await pay(order);
    order.status = 'Fulfilled';
    say(`paid ${id.slice(0, 10)}`);
  }
}
async function watch() {
  for (;;) {
    await look().catch((e: unknown) =>
      say(e instanceof Error ? e.message.split('\n')[0]! : 'failed'),
    );
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const id = url.pathname.split('/').find((part) => /^0x[0-9a-f]{64}$/.test(part)) ?? '';
  const answer = async (): Promise<[number, unknown]> => {
    if (req.method === 'OPTIONS') return [200, {}];
    if (req.method === 'POST') {
      const body = await bodyOf(req);
      if (body) return [200, await node(JSON.parse(body) as Call)];
      if (id) await giveBack(id);
      else if (url.pathname.startsWith('/rate/')) rate = BigInt(url.pathname.slice(6));
      else paying = url.pathname !== '/hold';
      return [200, { paying, rate: String(rate) }];
    }
    if (url.pathname.endsWith('/order/quote')) return quote(url.searchParams);
    if (url.pathname.endsWith('/cancel-tx')) return cancelTx(id);
    return [404, {}];
  };
  void answer()
    .catch((e: unknown): [number, unknown] => [
      500,
      { errorId: 'INTERNAL_SERVER_ERROR', errorMessage: String(e) },
    ])
    .then(([status, body]) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
      });
      res.end(JSON.stringify(body));
    });
}).listen(Number(port), '127.0.0.1', () => say(`on http://127.0.0.1:${port}`));
void watch();
