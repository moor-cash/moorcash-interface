import NetworkRobinhood from '@web3icons/react/icons/networks/NetworkRobinhood';
import { useId } from 'react';
import { isListed, type ChainId, type Symbol } from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { markTone } from '../lib/tokenTone';

// Listed tokens wear CoinGecko's images and networks CoinMarketCap's, all stored in /public/logos, so the app never calls
// either at runtime. Base and Robinhood Chain have no coin of their own: Robinhood uses its web3icons mark, Base its own
// square below. Solana's is drawn here too, from the mark in its brand kit.
const tokenFile = (symbol: Symbol) =>
  isListed(symbol) ? `tokens/${symbol.toLowerCase()}` : undefined;

const CHAIN_FILE: Partial<Record<ChainId, string>> = {
  ethereum: 'eth',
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
  if (symbol === 'SOL' && isListed(symbol)) return <SolanaMark size={size} />;
  const file = tokenFile(symbol);
  return file ? <Img file={file} size={size} /> : <UnlistedMark symbol={symbol} size={size} />;
}

/**
 * A token MOOR does not list gets no logo, since its contract can claim any name: a pale disc with the start of its
 * symbol, in a colour that stays the same for that symbol.
 */
export function UnlistedMark({ symbol, size }: { symbol: Symbol; size: number }) {
  const text = plainSymbol(symbol).slice(0, 3).toUpperCase();
  return (
    <svg
      className="logo logo--round logo--unlisted"
      style={{ color: markTone(symbol) }}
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
  if (id === 'solana') return <SolanaMark size={size} />;
  return (
    <NetworkRobinhood size={size} variant="background" className="logo logo--round" aria-hidden />
  );
}

/** Solana's coin and its network share one mark: the three bars, purple to green, on black. */
export function SolanaMark({ size }: { size: number }) {
  // Its own name for every copy: one inside a closed dialog would otherwise take the colour from all the others.
  const paint = useId();
  return (
    <svg
      className="logo logo--round"
      viewBox="0 0 180 180"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <rect width="180" height="180" fill="#000" />
      <path fill={`url(#${paint})`} transform="translate(39.5 46)" d={SOLANA_BARS} />
      <defs>
        <linearGradient
          id={paint}
          x1="48.03"
          y1="136.1"
          x2="128.49"
          y2="42.98"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(-39.5 -46)"
        >
          <stop offset="0.08" stopColor="#9945FF" />
          <stop offset="0.3" stopColor="#8752F3" />
          <stop offset="0.5" stopColor="#5497D5" />
          <stop offset="0.6" stopColor="#43B4CA" />
          <stop offset="0.72" stopColor="#28E0B9" />
          <stop offset="0.97" stopColor="#19FB9B" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** 101 by 88. */
const SOLANA_BARS =
  'M100.48 69.382 83.807 86.802A4 4 0 0 1 80.974 88H1.936A1.92 1.92 0 0 1 .52 84.828l16.686-17.42a4 4 0 0 1 2.824-1.198h79.034a1.92 1.92 0 0 1 1.416 3.172ZM83.807 34.303a4 4 0 0 0-2.833-1.198H1.936A1.92 1.92 0 0 0 .52 36.277l16.686 17.42a4 4 0 0 0 2.824 1.198h79.034a1.92 1.92 0 0 0 1.416-3.172L83.807 34.303ZM1.936 21.79h79.038a4 4 0 0 0 2.833-1.198L100.48 3.172A1.92 1.92 0 0 0 99.064 0H20.03a4 4 0 0 0-2.824 1.198L.525 18.618A1.92 1.92 0 0 0 1.936 21.79Z';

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
