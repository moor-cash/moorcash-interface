import { useEffect, useRef, useState, type RefObject } from 'react';
import { m } from 'motion/react';
import { SOL, SOLANA_USDC, type BridgeToken } from '../lib/bridge';
import { tween } from '../lib/motion';
import { shortAddress } from '../lib/tokenRows';
import { AutoWidth, Swap } from './Presence';
import { AltArrowDownLinear, CloseLinear, MagnifierLinear } from './icons';
import { ChainMark, TokenIcon, UnlistedMark } from './Logos';
import { Overlay } from './Overlay';

const LISTED = [SOL, SOLANA_USDC];
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function SolanaTokenMark({ token, size }: { token: BridgeToken; size: number }) {
  if (token.mint === SOL.mint)
    return (
      <span className="tchain tchain--coin" style={{ width: size, height: size }}>
        <ChainMark id="solana" size={size} />
      </span>
    );
  const Mark = token.mint === SOLANA_USDC.mint ? TokenIcon : UnlistedMark;
  return (
    <span className="tchain" style={{ width: size, height: size }}>
      <Mark symbol={token.symbol} size={size} />
      <span className="tchain__badge">
        <ChainMark id="solana" size={Math.round(size * 0.4)} />
      </span>
    </span>
  );
}

type Look = (mint: string) => Promise<BridgeToken>;

/** The token button of a side that pays out on Solana, and the short list it opens. */
export function SolanaTokenSelect({
  value,
  onChange,
  lookUp,
}: {
  value: BridgeToken;
  onChange: (token: BridgeToken) => void;
  lookUp: Look;
}) {
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  return (
    <div className="tsel">
      <button
        type="button"
        className="tsel__btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Buy token: ${value.symbol} on Solana`}
        title={value.mint === SOL.mint ? undefined : value.mint}
        onClick={() => setOpen(true)}
      >
        <AutoWidth>
          <Swap k={value.mint} className="tsel__face" y={-6} scale={0.96}>
            <SolanaTokenMark token={value} size={28} />
            <span className="tsel__text">
              <span className="tsel__sym">{value.symbol}</span>
              <span className="tsel__name">{value.name}</span>
            </span>
          </Swap>
        </AutoWidth>
        <AltArrowDownLinear className="tsel__caret" size={20} aria-hidden="true" />
      </button>
      <Overlay
        open={open}
        onClose={() => setOpen(false)}
        label="Select a token on Solana"
        desktop="modal"
        className="tpick"
        initialFocus={search}
      >
        <SolanaTokens
          value={value}
          searchRef={search}
          lookUp={lookUp}
          onClose={() => setOpen(false)}
          onPick={(token) => {
            setOpen(false);
            onChange(token);
          }}
        />
      </Overlay>
    </div>
  );
}

type Found = { mint: string; token: BridgeToken | null; problem: string };

function SolanaTokens({
  value,
  searchRef,
  lookUp,
  onPick,
  onClose,
}: {
  value: BridgeToken;
  searchRef: RefObject<HTMLInputElement | null>;
  lookUp: Look;
  onPick: (token: BridgeToken) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const typed = query.trim();
  const mint = MINT.test(typed) ? typed : '';
  const listed = LISTED.find((t) => t.mint === mint);
  const asks = mint && !listed ? mint : '';
  useEffect(() => {
    if (!asks) return;
    let live = true;
    lookUp(asks).then(
      (token) => live && setFound({ mint: asks, token, problem: '' }),
      (e: unknown) =>
        live &&
        setFound({
          mint: asks,
          token: null,
          problem:
            e instanceof Error && e.name === 'BridgeRefusal'
              ? `${e.message}.`
              : 'The bridge didn’t answer. Paste the address again to retry.',
        }),
    );
    return () => {
      live = false;
    };
  }, [asks, lookUp]);
  const answer = asks && found?.mint === asks ? found : null;
  const words = typed.toLowerCase();
  const rows = mint
    ? [listed ?? answer?.token].filter((t) => !!t)
    : LISTED.filter((t) => `${t.symbol} ${t.name}`.toLowerCase().includes(words));
  // A token picked by its address stays in the list while it is the one on the form.
  if (!typed && !LISTED.some((t) => t.mint === value.mint)) rows.push(value);

  return (
    <>
      <div className="tpick__head">
        <h2>Select a token on Solana</h2>
        <button
          type="button"
          className="tpick__icon tpick__close"
          aria-label="Close"
          onClick={onClose}
        >
          <CloseLinear size={24} aria-hidden="true" />
        </button>
      </div>
      <div className="tpick__bar">
        <div className="tpick__search">
          <MagnifierLinear size={20} aria-hidden="true" />
          <input
            ref={searchRef}
            type="text"
            inputMode="search"
            placeholder="Paste a token’s address"
            name="solana-token-search"
            autoComplete="off"
            spellCheck={false}
            aria-label="Token name or address on Solana"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <m.div
        key={asks || 'list'}
        className="tpick__body"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: tween(0.16) }}
        aria-live="polite"
      >
        {rows.length > 0 ? (
          <ul className="tpick__list" aria-label="Tokens on Solana">
            {rows.map((t) => (
              <li key={t.mint}>
                <button
                  type="button"
                  className="tpick__row"
                  aria-current={t.mint === value.mint || undefined}
                  onClick={() => onPick(t)}
                >
                  <SolanaTokenMark token={t} size={40} />
                  <span className="tpick__text">
                    <span className="tpick__sym">
                      <span>{t.name || t.symbol}</span>
                    </span>
                    <span className="tpick__sub">
                      <span>{t.symbol}</span>
                      {t.mint !== SOL.mint && (
                        <span className="tpick__addr">{shortAddress(t.mint)}</span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tpick__none">
            {answer?.problem ||
              (asks
                ? 'Looking for this token…'
                : 'Paste the token’s address to find it. Its name alone could be a copy.')}
          </p>
        )}
      </m.div>
    </>
  );
}
