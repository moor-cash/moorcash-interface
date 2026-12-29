import { useEffect, useState, type KeyboardEvent } from 'react';
import { SOL, SOLANA_LISTED, SOLANA_USDC, type BridgeToken } from '../lib/bridge';
import { shortAddress } from '../lib/tokenRows';
import { ChainMark, SolanaMark, TokenIcon, UnlistedMark } from './Logos';

/** Tokens of Solana beside this network's own: the ones a swap can send to a wallet there (swap/SolanaSwap.tsx). */
export type OnSolana = {
  /** The one on the form, null while the form buys a token of this network. */
  value: BridgeToken | null;
  /** Reads any other token by its address. */
  lookUp: (mint: string) => Promise<BridgeToken>;
  onPick: (token: BridgeToken) => void;
};

export function SolanaTokenMark({ token, size }: { token: BridgeToken; size: number }) {
  return (
    <span className="tchain" style={{ width: size, height: size }}>
      {token.mint === SOL.mint ? (
        <SolanaMark size={size} />
      ) : token.mint === SOLANA_USDC.mint ? (
        <TokenIcon symbol="USDC" size={size} />
      ) : (
        <UnlistedMark symbol={token.symbol} size={size} />
      )}
      <span className="tchain__badge">
        <ChainMark id="solana" size={Math.round(size * 0.4)} />
      </span>
    </span>
  );
}

export function SolanaRow({
  token,
  name = token.name || token.symbol,
  selected,
  onPick,
  onKeyDown,
}: {
  token: BridgeToken;
  name?: string;
  selected: boolean;
  onPick: (token: BridgeToken) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  return (
    <button
      type="button"
      className="tpick__row"
      aria-current={selected || undefined}
      onClick={() => onPick(token)}
      onKeyDown={onKeyDown}
    >
      <SolanaTokenMark token={token} size={40} />
      <span className="tpick__text">
        <span className="tpick__sym">
          <span>{name}</span>
        </span>
        <span className="tpick__sub">
          <span>{token.symbol}</span>
          {token.mint !== SOL.mint && (
            <span className="tpick__addr">{shortAddress(token.mint)}</span>
          )}
        </span>
      </span>
    </button>
  );
}

/** The token at a pasted address, read once. Mounted anew for every address. */
export function PastedOnSolana({
  mint,
  tokens,
  listRef,
  onRowKey,
}: {
  mint: string;
  tokens: OnSolana;
  listRef: (el: HTMLUListElement | null) => void;
  onRowKey: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const { value, lookUp, onPick } = tokens;
  const [token, setToken] = useState(() => SOLANA_LISTED.find((t) => t.mint === mint) ?? null);
  const [problem, setProblem] = useState('');
  const known = !!token;
  useEffect(() => {
    if (known) return;
    let live = true;
    lookUp(mint).then(
      (found) => live && setToken(found),
      (e: unknown) =>
        live &&
        setProblem(
          e instanceof Error && e.name === 'BridgeRefusal'
            ? `${e.message}.`
            : 'The bridge didn’t answer. Paste the address again to retry.',
        ),
    );
    return () => {
      live = false;
    };
  }, [known, mint, lookUp]);
  if (!token) return <p className="tpick__none">{problem || 'Looking for this token…'}</p>;
  return (
    <ul className="tpick__list" aria-label="Tokens on Solana" ref={listRef}>
      <li>
        <SolanaRow
          token={token}
          selected={value?.mint === mint}
          onPick={onPick}
          onKeyDown={onRowKey}
        />
      </li>
    </ul>
  );
}
