import type { ReactNode } from 'react';
import NetworkArbitrumOne from '@web3icons/react/icons/networks/NetworkArbitrumOne';
import NetworkBase from '@web3icons/react/icons/networks/NetworkBase';
import NetworkBinanceSmartChain from '@web3icons/react/icons/networks/NetworkBinanceSmartChain';
import NetworkOptimism from '@web3icons/react/icons/networks/NetworkOptimism';
import NetworkRobinhood from '@web3icons/react/icons/networks/NetworkRobinhood';

import type { ChainId } from '../lib/market';

/** The section opener: an outcome-led line whose second half sits in the quiet tone. */
export function SectionTitle({
  id,
  lead,
  tail,
  children,
}: {
  id: string;
  lead: string;
  tail: string;
  children?: ReactNode;
}) {
  return (
    <header className="tw:mb-10 tw:max-w-[46rem] tw:md:mb-14">
      <h2
        id={id}
        className="tw:text-h2 tw:font-medium tw:tracking-[-0.03em] tw:text-fg tw:md:text-h2-lg"
      >
        {lead} <span className="tw:text-mute">{tail}</span>
      </h2>
      {children}
    </header>
  );
}

type IconComponent = typeof NetworkBase;

const NETWORK_ICON: Partial<Record<ChainId, IconComponent>> = {
  robinhood: NetworkRobinhood,
  base: NetworkBase,
  arbitrum: NetworkArbitrumOne,
  optimism: NetworkOptimism,
  bnb: NetworkBinanceSmartChain,
};

/** Ethereum's diamond in the blue of its coin, padded like the icons it stands beside. */
function EthereumMark({ size }: { size: number }) {
  return (
    <svg
      viewBox="-150 -69.5 556 556"
      width={size}
      height={size}
      className="tw:shrink-0"
      aria-hidden="true"
    >
      <path fill="#8a9ff2" d="M127.9 0 0 212.3l127.9 75.6zM127.9 416.9V312.2L0 236.6z" />
      <path fill="#4a67d6" d="M127.9 0v287.9l127.9-75.6zM127.9 312.2v104.7l128-180.3z" />
      <path fill="#627eea" d="m0 212.3 127.9 75.6V154.2z" />
      <path fill="#3350bd" d="m127.9 287.9 127.9-75.6-127.9-58.1z" />
    </svg>
  );
}

export function NetworkLogo({ id, size = 20 }: { id: ChainId; size?: number }) {
  if (id === 'ethereum') return <EthereumMark size={size} />;
  const Icon = NETWORK_ICON[id];
  return Icon ? <Icon size={size} variant="branded" aria-hidden className="tw:shrink-0" /> : null;
}
