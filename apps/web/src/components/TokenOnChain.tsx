import type { ChainId, Symbol } from '../lib/market';
import { ChainMark, TokenIcon, UnlistedMark } from './Logos';

/**
 * A token logo with the network it lives on as a small badge on its corner. The local test
 * chain never gets one.
 */
export function TokenOnChain({
  symbol,
  size,
  chain,
  unlisted = false,
}: {
  symbol: Symbol;
  size: number;
  chain: ChainId;
  /** A contract nobody has added yet: it can claim a listed symbol, so it never gets that symbol's logo. */
  unlisted?: boolean;
}) {
  const Mark = unlisted ? UnlistedMark : TokenIcon;
  if (chain === 'local') return <Mark symbol={symbol} size={size} />;
  return (
    <span className="tchain" style={{ width: size, height: size }}>
      <Mark symbol={symbol} size={size} />
      <span className="tchain__badge">
        <ChainMark id={chain} size={Math.round(size * 0.4)} />
      </span>
    </span>
  );
}
