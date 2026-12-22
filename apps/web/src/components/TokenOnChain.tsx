import type { ChainId, Symbol } from '../lib/market';
import { ChainMark, TokenIcon } from './Logos';

/**
 * A token logo with the network it lives on as a small badge on its corner. The pill in the form goes without, since
 * the network shows beside it, and the local test chain never gets one.
 */
export function TokenOnChain({
  symbol,
  size,
  chain,
  badge = true,
}: {
  symbol: Symbol;
  size: number;
  chain: ChainId;
  badge?: boolean;
}) {
  if (!badge || chain === 'local') return <TokenIcon symbol={symbol} size={size} />;
  return (
    <span className="tchain" style={{ width: size, height: size }}>
      <TokenIcon symbol={symbol} size={size} />
      <span className="tchain__badge">
        <ChainMark id={chain} size={Math.round(size * 0.42)} />
      </span>
    </span>
  );
}
