import type { ReactNode } from 'react';
import NetworkArbitrumOne from '@web3icons/react/icons/networks/NetworkArbitrumOne';
import NetworkBase from '@web3icons/react/icons/networks/NetworkBase';
import NetworkBinanceSmartChain from '@web3icons/react/icons/networks/NetworkBinanceSmartChain';
import NetworkEthereum from '@web3icons/react/icons/networks/NetworkEthereum';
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

type IconComponent = typeof NetworkEthereum;

const NETWORK_ICON: Partial<Record<ChainId, IconComponent>> = {
  robinhood: NetworkRobinhood,
  base: NetworkBase,
  ethereum: NetworkEthereum,
  arbitrum: NetworkArbitrumOne,
  optimism: NetworkOptimism,
  bnb: NetworkBinanceSmartChain,
};

export function NetworkLogo({ id, size = 20 }: { id: ChainId; size?: number }) {
  const Icon = NETWORK_ICON[id];
  return Icon ? <Icon size={size} variant="branded" aria-hidden className="tw:shrink-0" /> : null;
}
