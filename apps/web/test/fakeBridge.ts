import {
  accountImplementationOf,
  deriveShieldedKeys,
  evmChain,
  parseSolanaOrderMemos,
  solanaOrderAddress,
  solanaOrderMemos,
  type PreparedTransaction,
  type SolanaOrderTerms,
} from '@moor/shielded';
import { moorPoolAbi, moorSolanaOrdersAbi } from '@moor/contracts';
import {
  BRIDGE_PROGRAM,
  bridgeOrderAccount,
  firstSignature,
  signatureText,
  toBase58,
  type SolanaRpc,
} from '@moor/shielded/solana';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  getAbiItem,
  getAddress,
  hexToBytes,
  maxUint256,
  toHex,
  zeroAddress,
  type AbiParameter,
  type Address,
  type Hex,
} from 'viem';
import { vi } from 'vitest';

import { NoAnswerError } from '../src/lib/keepAsking';
import { solanaOrdering } from '../src/private/solanaOrders';
import type { Route } from '../src/private/route';

/** A chain with the order contract, the bridge's server and its program on Solana, for the engine that swaps to Solana. */
export const at = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '0')}`);
export const [CONTRACT, WETH, USDG, DAI, DLN] = [at(0xc0), at(0xe1), at(0x5d), at(0xda), at(0xd1)];
/** The wallet that is connected. */
export const SENDER = at(0x5e);
export const SOL = '1'.repeat(32);
export const WALLET = 'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs';
export const HASH: Hex = `0x${'77'.repeat(32)}`;
export const ORDER_ID: Hex = `0x${'ab'.repeat(32)}`;
export const ETH = 10n ** 18n;
export const keys = deriveShieldedKeys(new Uint8Array(64).fill(7), evmChain(31337));
export const orders = {
  address: CONTRACT,
  accountImplementation: accountImplementationOf(CONTRACT),
  wrappedNative: WETH,
  stable: USDG,
};

const fresh = {
  /** What became of the order, as the two chains tell it. */
  state: 'arrived' as 'open' | 'arrived' | 'cancelled' | 'returned',
  /** The bought token's smallest units for a million dollars. */
  perMillion: 6_660_000_000_000n,
  decimals: 9,
  /** Its fixed fee. */
  fee: 10n ** 15n,
  /** What the bridge keeps of the amount, in hundredths of a per cent. */
  share: 4,
  stableDecimals: 6,
  /** What a token on Solana is worth by the price feed. */
  worth: 1_000_000 / 6_660,
  /** Its server's answer to a cancellation. */
  cancelTx: null as Hex | null,
  /** The lookup tables, and whoever else has an account on Solana. */
  accounts: new Map<string, { owner: string; data: Uint8Array }>(),
  lamports: 10n ** 9n,
};
export const bridge = { ...fresh };
/** Everything its server was asked. */
export const asked: URL[] = [];
/** What was sent on Solana. */
export const sentThere: Uint8Array[] = [];

const answer = (url: URL): unknown => {
  if (url.pathname.endsWith('/cancel-tx')) return { data: bridge.cancelTx };
  const amount = BigInt(url.searchParams.get('srcChainTokenInAmount')!);
  const unit = 10n ** BigInt(bridge.stableDecimals);
  return {
    estimation: {
      dstChainTokenOut: {
        symbol: 'OUT',
        name: 'Out',
        decimals: bridge.decimals,
        recommendedAmount: String((amount * bridge.perMillion) / unit / 1_000_000n),
        // By its own word it always gives what it takes.
        recommendedApproximateUsdValue: Number(amount) / Number(unit),
      },
    },
    order: { approximateFulfillmentDelay: 3 },
  };
};
export function resetBridge() {
  Object.assign(bridge, fresh, { accounts: new Map() });
  asked.length = 0;
  sentThere.length = 0;
  localStorage.clear();
  vi.stubGlobal('fetch', (text: string) => {
    const url = new URL(text);
    asked.push(url);
    return Promise.resolve(Response.json(answer(url)));
  });
}

const orderAccount = () => {
  const state = { open: null, returned: null, arrived: 4, cancelled: 3 }[bridge.state];
  return (
    state && {
      owner: BRIDGE_PROGRAM,
      data: Uint8Array.from([...hexToBytes('0x2aa95a78469f6f77'), state, ...new Uint8Array(97)]),
    }
  );
};
const solana = {
  account: (address: string) =>
    Promise.resolve(
      address === bridgeOrderAccount(ORDER_ID)
        ? orderAccount()
        : (bridge.accounts.get(address) ?? null),
    ),
  balance: () => Promise.resolve(bridge.lamports),
  blockhash: () =>
    Promise.resolve({ blockhash: new Uint8Array(32).fill(5), lastValidBlockHeight: 100n }),
  blockHeight: () => Promise.resolve(1n),
  send: (transaction: Uint8Array) => {
    if (bridge.state !== 'open') return Promise.reject(new Error('the order is over'));
    sentThere.push(transaction);
    bridge.state = 'cancelled';
    return Promise.resolve(signatureText(toHex(firstSignature(transaction))));
  },
  statuses: (list: string[]) =>
    Promise.resolve(list.map(() => ({ slot: 1, err: null, confirmationStatus: 'confirmed' }))),
} as unknown as SolanaRpc;

const TOKENS = (): Record<string, { address: Address; decimals: number; usd: number }> => ({
  ETH: { address: zeroAddress, decimals: 18, usd: 3_000 },
  USDG: { address: USDG, decimals: bridge.stableDecimals, usd: 1 },
  DAI: { address: DAI, decimals: 18, usd: 1 },
});
/** ETH at 3,000 USDG and DAI at 1, with no fee and no slip. */
const route = (from: Address, to: Address, amountIn: bigint): Route => {
  const scale = 10n ** BigInt(18 - bridge.stableDecimals);
  const usd = from === WETH ? amountIn * 3_000n : from === USDG ? amountIn * scale : amountIn;
  return {
    hops: [{ version: 3, fee: 500 }],
    via: [],
    label: 'Uniswap v3 0.05%',
    amountOut: to === WETH ? usd / 3_000n : to === USDG ? usd / scale : usd,
  };
};

const placedLog = (account: Address, take: bigint) => ({
  address: CONTRACT,
  topics: encodeEventTopics({
    abi: moorSolanaOrdersAbi,
    eventName: 'Placed',
    args: { account, orderId: ORDER_ID, caller: at(9) },
  }),
  data: encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
    [1n, take, 0n],
  ),
});

/** The emptiest value a contract takes for a parameter: what a refund's deposit says inside is no test's business here. */
const blank = (p: AbiParameter): unknown => {
  const list = /^(.*)\[(\d*)\]$/.exec(p.type);
  if (list) return Array.from({ length: Number(list[2]) }, () => blank({ ...p, type: list[1]! }));
  if ('components' in p)
    return Object.fromEntries(p.components.map((c: AbiParameter) => [c.name, blank(c)]));
  if (p.type === 'address') return zeroAddress;
  if (p.type === 'bytes') return '0x';
  return p.type.startsWith('bytes') ? `0x${'00'.repeat(Number(p.type.slice(5)))}` : 0n;
};
const DEPOSIT = encodeFunctionData({
  abi: moorPoolAbi,
  functionName: 'transact',
  args: getAbiItem({ abi: moorPoolAbi, name: 'transact' }).inputs.map(blank) as never,
});

/** `accepted` is the relayer's fee as it was shown, `charged` what the one that sends it asks. */
export function setup({
  placed = true,
  accepted = 0n,
  charged = accepted,
  hops,
  fails,
}: {
  placed?: boolean;
  accepted?: bigint;
  charged?: bigint;
  hops?: Route['hops'];
  /** How the payment ends, after it was made. */
  fails?: Error;
} = {}) {
  const made: SolanaOrderTerms[] = [];
  const held = new Map<string, bigint>();
  /** What a token lets go in one transfer, where it has a limit, or that the node does not answer. */
  const limits = new Map<Address, bigint | 'silent'>();
  const transfers: unknown[] = [];
  const sent: { to: Address; data: Hex }[] = [];
  const deposits: { token: Address; amount: bigint }[] = [];
  const read = {
    readContract: ({ functionName, address, args }: Record<string, unknown>) => {
      if (functionName === 'globalFixedNativeFee') return Promise.resolve(bridge.fee);
      if (functionName === 'globalTransferFeeBps') return Promise.resolve(bridge.share);
      if (functionName === 'orderOf') return Promise.resolve(`0x${'00'.repeat(32)}`);
      if (functionName === 'giveOrders')
        return Promise.resolve(bridge.state === 'returned' ? 3 : 1);
      return Promise.resolve(held.get(`${String(address)}:${String((args as string[])[0])}`) ?? 0n);
    },
    getBalance: ({ address }: { address: Address }) =>
      Promise.resolve(held.get(`${zeroAddress}:${address}`) ?? 0n),
    simulateContract: () => Promise.resolve({}),
    call: ({ to, data }: { to: Address; data: Hex }) => {
      const limit = limits.get(to) ?? maxUint256;
      if (limit === 'silent') return Promise.reject(new NoAnswerError());
      const { args } = decodeFunctionData({ abi: erc20Abi, data });
      return (args[1] as bigint) > limit
        ? Promise.reject(new Error('execution reverted: above the limit'))
        : Promise.resolve({});
    },
  };
  const engine = solanaOrdering({
    chainId: 31337,
    orders,
    dlnSource: DLN,
    read: read as never,
    solana,
    usd: (t) => TOKENS()[t]?.usd ?? null,
    usdOnSolana: () => Promise.resolve(bridge.worth || null),
    keys,
    scanner: { transfers: () => [...transfers] } as never,
    builder: {
      withdrawToSolana: ({ terms }: { terms: SolanaOrderTerms }) => {
        made.push(terms);
        return Promise.resolve({ solanaOrder: { orders, terms } } as PreparedTransaction);
      },
      deposit: (what: { token: Address; amount: bigint }) => {
        deposits.push(what);
        return Promise.resolve({ data: DEPOSIT, extData: { deadline: 99n } });
      },
      release: () => undefined,
      relayedUntil: () => BigInt(Math.floor(Date.now() / 1000) + 600),
    } as never,
    tokenAddress: (t) => TOKENS()[t]!.address,
    tokenOf: (a) => Object.entries(TOKENS()).find(([, t]) => t.address === a)?.[0] ?? null,
    decimalsOf: (t) => TOKENS()[t]!.decimals,
    spendUnits: (t, amount) =>
      BigInt(Math.round(Number(amount) * 1e6)) * 10n ** BigInt(TOKENS()[t]!.decimals - 6),
    wei: (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n,
    quoteRoute: (from, to, amount) =>
      Promise.resolve({ ...route(from, to, amount), ...(hops && { hops }) }),
    planPayment: () => ({}) as never,
    pay: async (_progress, _plan, _merge, build) => {
      const tx = await build({} as never, charged ? { relayerFee: charged } : undefined);
      if (fails) throw fails;
      return { tx, txHash: HASH } as never;
    },
    mergeFor: () => () => Promise.reject(new Error('no merges here')),
    firstFee: () => accepted,
    wayOf: () => ({ relay: null, wallet: null }),
    beforePaying: () => Promise.resolve(),
    callFromWallet: () => ({
      account: SENDER,
      send: (call) => {
        sent.push(call);
        return Promise.resolve(HASH);
      },
    }),
    confirmed: () => {
      const terms = made.at(-1)!;
      const account = solanaOrderAddress(orders, terms);
      return Promise.resolve({ logs: placed ? [placedLog(account, terms.minTake)] : [] } as never);
    },
    isClosed: () => false,
  });
  /** What a later scan finds of the last order, `age` seconds after it was made, and what is at its address by then. */
  const later = ({
    native = 0n,
    usdg = 0n,
    dai = 0n,
    age = 0,
  }: { native?: bigint; usdg?: bigint; dai?: bigint; age?: number } = {}) => {
    const terms = made.at(-1)!;
    const account = solanaOrderAddress(orders, terms);
    held.set(`${zeroAddress}:${account}`, native);
    held.set(`${USDG}:${account}`, usdg);
    held.set(`${DAI}:${account}`, dai);
    transfers.splice(0, transfers.length, {
      kind: 'withdrawal',
      account,
      token: terms.token,
      amount: ETH,
      time: BigInt(Math.floor(Date.now() / 1000) - age),
      transactionHash: HASH,
      // A note's memo is always whole, so the last part of the terms is filled up.
      order: parseSolanaOrderMemos(
        solanaOrderMemos(CONTRACT, terms).map((m) =>
          Uint8Array.from({ length: 64 }, (_, i) => m[i] ?? 0),
        ),
      ),
    });
    return account;
  };
  const quote = (relayFee = 0, amount = '1', from = 'ETH', mint = SOL) =>
    engine.quote(from, amount, mint, 0.005, relayFee).then((q) => q!);
  const swap = (
    quoted: Awaited<ReturnType<typeof quote>>,
    { amount = '1', from = 'ETH', to = WALLET, acceptedLoss = 0 } = {},
  ) =>
    engine.swap(
      { from, amount, to, slippage: 0.005, quote: quoted, acceptedLoss },
      () => undefined,
      null,
    );
  return { engine, made, later, limits, sent, deposits, quote, swap };
}

export async function testWallet() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey('Ed25519', true, ['sign']);
  const key = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));
  return {
    name: 'Test',
    address: toBase58(toHex(key)),
    sign: async ([transaction]: readonly Uint8Array[]) => {
      const signed = Uint8Array.from(transaction!);
      const signature = await crypto.subtle.sign('Ed25519', privateKey, signed.slice(1 + 64 * 2));
      signed.set(new Uint8Array(signature), 1);
      return [signed];
    },
    signMessage: null,
  };
}
