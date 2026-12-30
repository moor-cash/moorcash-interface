/**
 * Stands in for the bridge on this computer: answers the two questions the app asks deBridge, reads the orders its real
 * contract takes on a local copy of a chain, and pays them on the local Solana chain out of play money (ADR-0058).
 *
 *   npx tsx scripts/solana-bridge.ts <EVM node url> <Solana node url> [port]
 *
 * `POST /hold` stops it paying and `POST /pay` starts it again. `POST /return/<order id>` gives an order's money back, as the
 * bridge does once somebody cancels it.
 */
import { createServer } from 'node:http';

import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import {
  createPublicClient,
  createTestClient,
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  parseAbi,
  toBytes,
  type Address,
  type Hex,
} from 'viem';

import { concatBytes, toHex } from '../src/bytes';
import {
  TOKEN_PROGRAM,
  createTokenAccount,
  fromBase58,
  legacyMessage,
  sendAndConfirm,
  signedTransaction,
  accountKeys,
  solanaRpc,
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
  cancelTo: Address;
  fixFee: bigint;
  status: string;
};
const orders = new Map<string, Placed>();
let paying = true;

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
  const left = (usd * (10_000n - MARGIN_BPS)) / 10_000n - COST;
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

/** Sends what an order holds back to where its maker said a cancelled one goes. */
async function giveBack(id: string) {
  const order = orders.get(id);
  if (!order || order.status !== 'Created') throw new Error('no open order of that number');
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
    if (req.method === 'POST') {
      if (id) await giveBack(id);
      else paying = url.pathname !== '/hold';
      return [200, { paying }];
    }
    if (url.pathname.endsWith('/order/quote')) return quote(url.searchParams);
    if (url.pathname.endsWith('/status')) {
      const order = orders.get(id);
      return order
        ? [200, { orderId: id, status: order.status }]
        : [404, { errorCode: 15, errorId: 'UNKNOWN_ORDER' }];
    }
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
      });
      res.end(JSON.stringify(body));
    });
}).listen(Number(port), '127.0.0.1', () => say(`on http://127.0.0.1:${port}`));
void watch();
