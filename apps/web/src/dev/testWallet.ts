import {
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  encodeFunctionData,
  http,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { LocalChain } from '../lib/localChain';

/**
 * Dev only, loaded through a dynamic import behind import.meta.env.DEV, so production builds never contain it.
 * Anvil's first three default accounts: public test keys that every `anvil` start prints. Never fund them anywhere
 * real. A third account lets a swap pay two people other than the sender.
 */
const ANVIL_KEYS: readonly Hex[] = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
];

/**
 * MetaMask's account code, deployed at the same address on every network Moor runs on. The local chain is a copy of
 * one, so an account sends several calls at once here through the very code a real wallet uses.
 */
const ACCOUNT_CODE: Address = '0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B';
/** ERC-7579: a batch in which a failing call undoes the ones before it. */
const ALL_OR_NONE: Hex = `0x01${'00'.repeat(31)}`;

type Listener = (...args: unknown[]) => void;
type Batch = { from?: Hex; calls: { to: Address; data?: Hex; value?: Hex }[] };
type TxRequest = { from?: Hex; to?: Hex; data?: Hex; value?: Hex; gas?: Hex };

export type TestWallet = ReturnType<typeof createTestWallet>;

/** An EIP-1193 provider that signs with a local viem account and sends through the local chain's RPC. */
export function createTestWallet(chain: LocalChain) {
  const network = defineChain({
    id: chain.chainId,
    name: 'Localhost',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [chain.rpc] } },
  });
  const wallets = ANVIL_KEYS.map((key) =>
    createWalletClient({
      account: privateKeyToAccount(key),
      chain: network,
      transport: http(chain.rpc),
    }),
  );
  const listeners = new Map<string, Set<Listener>>();
  const emit = (event: string, ...args: unknown[]) =>
    listeners.get(event)?.forEach((fn) => fn(...args));
  let current = 0;
  const active = () => {
    const wallet = wallets[current];
    if (!wallet) throw new Error('No such test account.');
    return wallet;
  };

  const fail = (code: number, message: string) => Object.assign(new Error(message), { code });

  async function request({
    method,
    params = [],
  }: {
    method: string;
    params?: unknown[];
  }): Promise<unknown> {
    const wallet = active();
    const askNode = (method: string, params: unknown[]): Promise<unknown> =>
      wallet.request({ method, params } as never);
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [wallet.account.address];
      case 'eth_chainId':
        return `0x${chain.chainId.toString(16)}`;
      case 'wallet_switchEthereumChain': {
        const wanted = parseInt((params[0] as { chainId: string }).chainId, 16);
        if (wanted !== chain.chainId)
          throw fail(4902, 'The local test wallet only knows the local test chain.');
        return null;
      }
      case 'wallet_addEthereumChain':
        throw fail(4200, 'The local test wallet only knows the local test chain.');
      case 'personal_sign':
        return wallet.account.signMessage({ message: { raw: (params as [Hex])[0] } });
      case 'eth_sendTransaction': {
        const tx = (params as [TxRequest])[0];
        if (tx.from && tx.from.toLowerCase() !== wallet.account.address.toLowerCase())
          throw fail(4100, 'The requested method and/or account has not been authorized.');
        return wallet.sendTransaction({
          to: tx.to,
          data: tx.data,
          value: tx.value ? BigInt(tx.value) : 0n,
          ...(tx.gas ? { gas: BigInt(tx.gas) } : {}),
        });
      }
      case 'wallet_getCapabilities': {
        const code = await askNode('eth_getCode', [ACCOUNT_CODE, 'latest']);
        return code === '0x' ? {} : { [toHex(chain.chainId)]: { atomic: { status: 'supported' } } };
      }
      case 'wallet_sendCalls': {
        const { calls } = (params as [Batch])[0];
        const { address } = wallet.account;
        const hash = await wallet.sendTransaction({
          to: address,
          data: encodeFunctionData({
            abi: parseAbi(['function execute(bytes32 mode, bytes calls) payable']),
            args: [
              ALL_OR_NONE,
              encodeAbiParameters(
                [
                  {
                    type: 'tuple[]',
                    components: [
                      { type: 'address', name: 'to' },
                      { type: 'uint256', name: 'value' },
                      { type: 'bytes', name: 'data' },
                    ],
                  },
                ],
                [
                  calls.map((c) => ({
                    ...{ to: c.to, value: BigInt(c.value ?? 0), data: c.data ?? '0x' },
                  })),
                ],
              ),
            ],
          }),
          authorizationList: [
            await wallet.signAuthorization({ contractAddress: ACCOUNT_CODE, executor: 'self' }),
          ],
        });
        return { id: hash };
      }
      case 'wallet_getCallsStatus': {
        const [id] = params as [Hex];
        const receipt = (await askNode('eth_getTransactionReceipt', [id])) as {
          status: Hex;
          transactionHash: Hex;
        } | null;
        const status = receipt === null ? 100 : receipt.status === '0x1' ? 200 : 500;
        return { version: '2.0.0', id, atomic: true, status, receipts: receipt ? [receipt] : [] };
      }
      default:
        return askNode(method, params);
    }
  }

  return {
    isMoorTestWallet: true as const,
    request,
    on: (event: string, fn: Listener) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeListener: (event: string, fn: Listener) => {
      listeners.get(event)?.delete(fn);
    },
    get accountIndex() {
      return current;
    },
    address: (i: number) => wallets[i]?.account.address,
    /**
     * Stands in for picking another account in a real wallet: the app hears accountsChanged as it would from one, or
     * nothing with `quiet`, as from a wallet that does not tell the page.
     */
    switchAccount(i: number, { quiet = false } = {}) {
      if (i === current || !wallets[i]) return;
      current = i;
      if (!quiet) emit('accountsChanged', [active().account.address]);
    },
  };
}
