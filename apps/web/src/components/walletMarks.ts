import type { ComponentType } from 'react';
import WalletCoinbase from '@web3icons/react/icons/wallets/WalletCoinbase';
import WalletMetamask from '@web3icons/react/icons/wallets/WalletMetamask';
import WalletOkx from '@web3icons/react/icons/wallets/WalletOkx';
import WalletPhantom from '@web3icons/react/icons/wallets/WalletPhantom';
import WalletRabby from '@web3icons/react/icons/wallets/WalletRabby';
import WalletTrust from '@web3icons/react/icons/wallets/WalletTrust';
import TokenBNB from '@web3icons/react/icons/tokens/TokenBNB';
import type { WalletId } from '../lib/wallets';

type IconProps = {
  size?: number;
  variant?: 'branded';
  className?: string;
  'aria-hidden'?: boolean;
};

// Bundled marks for the wallets web3icons covers. Binance Wallet and Brave Wallet use the icon they announce, or a letter.
export const MARKS: Partial<Record<WalletId, ComponentType<IconProps>>> = {
  metamask: WalletMetamask,
  rabby: WalletRabby,
  coinbase: WalletCoinbase,
  phantom: WalletPhantom,
  okx: WalletOkx,
  trust: WalletTrust,
  // Binance Wallet's mark is the Binance logo.
  binance: TokenBNB,
};
