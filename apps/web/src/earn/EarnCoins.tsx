import { ChainMark, TokenIcon } from '../components/Logos';
import { EARN_NEXT, EARN_VAULTS } from '../lib/earnVaults';
import { chainOf, type ChainId, type Symbol } from '../lib/market';

const COINS = [...new Set([...EARN_VAULTS, ...EARN_NEXT].map((x) => x.asset))].slice(0, 3);

/** The coins Earn is about, as a picture only: the Earn list says which of them take deposits. */
export function EarnCoins({ size }: { size: number }) {
  return (
    <span className="earn-coins" aria-hidden="true">
      {COINS.map((symbol) => (
        <span key={symbol} className="earn-coins__one">
          <TokenIcon symbol={symbol} size={size} />
        </span>
      ))}
    </span>
  );
}

/** One coin with the network it is lent on. */
export function EarnCoin({ asset, chain }: { asset: Symbol; chain: ChainId }) {
  return (
    <span className="pfd__coin">
      <span className="tchain">
        <TokenIcon symbol={asset} size={36} />
        <span className="tchain__badge">
          <ChainMark id={chain} size={14} />
        </span>
      </span>
      <span className="pfd__name">
        <b>{asset}</b>
        <small>{chainOf(chain).name}</small>
      </span>
    </span>
  );
}
