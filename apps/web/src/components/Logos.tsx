import NetworkRobinhood from '@web3icons/react/icons/networks/NetworkRobinhood';
import WalletMetamask from '@web3icons/react/icons/wallets/WalletMetamask';
import { isListed, type ChainId, type Symbol } from '../lib/market';
import { plainSymbol } from '../lib/tokens';

// Listed tokens wear CoinGecko's images and networks CoinMarketCap's, all stored in /public/logos, so the app never calls
// either at runtime. Base and Robinhood Chain have no coin of their own: Robinhood uses its web3icons mark, Base its own
// square below.
const tokenFile = (symbol: Symbol) =>
  isListed(symbol) ? `tokens/${symbol.toLowerCase()}` : undefined;

const CHAIN_FILE: Partial<Record<ChainId, string>> = {
  ethereum: 'eth',
  arbitrum: 'arb',
  optimism: 'op',
  bnb: 'bnb',
};

function Img({ file, size }: { file: string; size: number }) {
  return (
    <img
      className="logo logo--round"
      src={`/logos/${file}.webp`}
      width={size}
      height={size}
      alt=""
      decoding="async"
    />
  );
}

export function TokenIcon({ symbol, size = 28 }: { symbol: Symbol; size?: number }) {
  const file = tokenFile(symbol);
  return file ? <Img file={file} size={size} /> : <UnlistedMark symbol={symbol} size={size} />;
}

const MARK_HUES = ['sky', 'teal', 'orange', 'green', 'pink', 'blue'];

/**
 * A token MOOR does not list gets no logo, since its contract can claim any name: a pale disc with the start of its
 * symbol, in a colour that stays the same for that symbol.
 */
export function UnlistedMark({ symbol, size }: { symbol: Symbol; size: number }) {
  const name = plainSymbol(symbol);
  const text = name.slice(0, 3).toUpperCase();
  const seed = [...name].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) % 997;
  const hue = MARK_HUES[seed % MARK_HUES.length];
  return (
    <svg
      className="logo logo--round logo--unlisted"
      style={{ color: `var(--hue-${hue})` }}
      viewBox="0 0 40 40"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <circle cx="20" cy="20" r="20" />
      <text x="20" y="20" dy="0.36em" textAnchor="middle" fontSize={text.length > 2 ? 11 : 14}>
        {text}
      </text>
    </svg>
  );
}

/**
 * Every network mark is a rounded square, the same shape across the app. The round logos sit on their own brand colour
 * (set per chain in CSS), so the square's corners are filled rather than left see-through.
 */
export function ChainMark({ id, size = 20 }: { id: ChainId; size?: number }) {
  return (
    <span className="chain-sq" data-chain={id} style={{ width: size, height: size }}>
      <ChainArt id={id} size={size} />
    </span>
  );
}

function ChainArt({ id, size }: { id: ChainId; size: number }) {
  const file = CHAIN_FILE[id];
  if (file) return <Img file={file} size={size} />;
  if (id === 'local') return <LocalMark size={size} />;
  if (id === 'base') return <BaseMark size={size} />;
  return (
    <NetworkRobinhood size={size} variant="background" className="logo logo--round" aria-hidden />
  );
}

/** Base's mark is a solid blue square. Bare, it reads as a missing image, so it sits centred on a white tile. */
function BaseMark({ size }: { size: number }) {
  return (
    <svg
      className="logo logo--round"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <rect width="24" height="24" fill="#ffffff" />
      <rect x="6" y="6" width="12" height="12" rx="2.6" fill="#0000ff" />
    </svg>
  );
}

/** The dev-only local test chain: a plain ring with a dot, nothing that passes for a real network's logo. */
function LocalMark({ size }: { size: number }) {
  return (
    <svg
      className="logo logo--round"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <rect width="24" height="24" fill="#7d8580" />
      <circle
        cx="12"
        cy="12"
        r="6.5"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeDasharray="2.6 2.4"
      />
      <circle cx="12" cy="12" r="2" fill="#fff" />
    </svg>
  );
}

export function MetaMaskMark({ size = 24 }: { size?: number }) {
  return <WalletMetamask size={size} variant="branded" className="logo" aria-hidden />;
}
