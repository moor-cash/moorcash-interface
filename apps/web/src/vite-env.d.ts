/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The app's version, from package.json (vite.config.ts). Every release has its own. */
  readonly VITE_MOOR_VERSION: string;
  /** RelayerRegistry on Robinhood Chain; empty until it is deployed. */
  readonly VITE_MOOR_REGISTRY?: string;
  /** Moor's own relayer, offered while VITE_MOOR_REGISTRY is empty (ADR-0065): its address and its https origin. */
  readonly VITE_MOOR_RELAYER_ADDRESS?: string;
  readonly VITE_MOOR_RELAYER_URL?: string;
  /** Optional: the registry's deployment block. Set, the relayer pages count each relayer's relays from the chain. */
  readonly VITE_MOOR_REGISTRY_BLOCK?: string;
  /** The usernames server's origin (ADR-0059); unset means the app has no usernames. */
  readonly VITE_MOOR_NAMES_URL?: string;
  /** The ceremony coordinator's origin (ADR-0040); unset means the ceremony has not opened. */
  readonly VITE_MOOR_CEREMONY_URL?: string;
  /** Each chain's pool and its deployment block (ADR-0042); a chain opens in the app when both are set. */
  readonly VITE_MOOR_POOL_ROBINHOOD?: string;
  readonly VITE_MOOR_POOL_ROBINHOOD_BLOCK?: string;
  readonly VITE_MOOR_POOL_ETHEREUM?: string;
  readonly VITE_MOOR_POOL_ETHEREUM_BLOCK?: string;
  readonly VITE_MOOR_POOL_BASE?: string;
  readonly VITE_MOOR_POOL_BASE_BLOCK?: string;
  readonly VITE_MOOR_POOL_OPTIMISM?: string;
  readonly VITE_MOOR_POOL_OPTIMISM_BLOCK?: string;
  readonly VITE_MOOR_POOL_ARBITRUM?: string;
  readonly VITE_MOOR_POOL_ARBITRUM_BLOCK?: string;
  readonly VITE_MOOR_POOL_BNB?: string;
  readonly VITE_MOOR_POOL_BNB_BLOCK?: string;
  /** Each other chain's relay router and the fee forwarder it uses (ADR-0065); without them the wallet sends itself. */
  readonly VITE_MOOR_RELAY_ROUTER_ETHEREUM?: string;
  readonly VITE_MOOR_FEE_FORWARDER_ETHEREUM?: string;
  readonly VITE_MOOR_RELAY_ROUTER_BASE?: string;
  readonly VITE_MOOR_FEE_FORWARDER_BASE?: string;
  readonly VITE_MOOR_RELAY_ROUTER_OPTIMISM?: string;
  readonly VITE_MOOR_FEE_FORWARDER_OPTIMISM?: string;
  readonly VITE_MOOR_RELAY_ROUTER_ARBITRUM?: string;
  readonly VITE_MOOR_FEE_FORWARDER_ARBITRUM?: string;
  readonly VITE_MOOR_RELAY_ROUTER_BNB?: string;
  readonly VITE_MOOR_FEE_FORWARDER_BNB?: string;
  /** Where a list of BNB Chain's pool transactions is served; without one the app searches for them (poolChains.ts). */
  readonly VITE_MOOR_HISTORY_LIST_BNB?: string;
  /** Governance on Robinhood Chain and its deployment block (ADR-0046); unset shows the vote pages' pre-launch state. */
  readonly VITE_MOOR_GOVERNANCE_ROBINHOOD?: string;
  readonly VITE_MOOR_GOVERNANCE_ROBINHOOD_BLOCK?: string;
  /** Governed contracts the vote pages name in proposals; each is checked onchain to answer to Governance. */
  readonly VITE_MOOR_RELAY_ROUTER_ROBINHOOD?: string;
  readonly VITE_MOOR_SWAP_ADAPTER_ROBINHOOD?: string;
  readonly VITE_MOOR_RESERVE_BEACON_ROBINHOOD?: string;
  /** The folder serving the parts `pnpm proving:files` writes: a path on this site, or an https URL. */
  readonly VITE_MOOR_PROVING_URL?: string;
  // Dev only, written by `pnpm dev:chain`; a production build never reads them.
  readonly VITE_MOOR_LOCAL_RPC?: string;
  readonly VITE_MOOR_LOCAL_CHAIN_ID?: string;
  readonly VITE_MOOR_POOL_LOCAL?: string;
  readonly VITE_MOOR_USDC_LOCAL?: string;
  readonly VITE_MOOR_DAI_LOCAL?: string;
  readonly VITE_MOOR_SWAP_ROUTER_LOCAL?: string;
  readonly VITE_MOOR_QUOTER_LOCAL?: string;
  readonly VITE_MOOR_LOCAL_FROM_BLOCK?: string;
  readonly VITE_MOOR_V2_ROUTER_LOCAL?: string;
  readonly VITE_MOOR_V4_QUOTER_LOCAL?: string;
  readonly VITE_MOOR_WETH_LOCAL?: string;
  readonly VITE_MOOR_REGISTRY_LOCAL?: string;
  readonly VITE_MOOR_RELAYER_ADDRESS_LOCAL?: string;
  readonly VITE_MOOR_RELAYER_URL_LOCAL?: string;
  readonly VITE_MOOR_RELAY_ROUTER_LOCAL?: string;
  readonly VITE_MOOR_GOVERNANCE_LOCAL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
