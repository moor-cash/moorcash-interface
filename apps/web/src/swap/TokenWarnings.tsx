import { useEffect, useState } from 'react';
import { tokenInfo, type Symbol } from '../lib/market';
import type { CustomToken } from '../lib/tokens';
import { useLocalAction } from '../lib/localAction';
import { useSession } from '../lib/session';
import { Reveal } from '../components/Presence';

/** Below this many deposits and swaps into a token's vault, its private holders are told how small their crowd is. */
const SMALL_CROWD = 25;

const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/**
 * What a user should know before moving a token Moor does not list (ADR-0047): its name proves nothing, and a token
 * few people hold through Moor hides them in a small crowd. Listed tokens and the native coin show nothing.
 */
export function TokenWarnings({ tokens }: { tokens: Symbol[] }) {
  const unlisted = [...new Set(tokens)].flatMap((s) => tokenInfo(s).custom ?? []);
  return (
    <Reveal show={unlisted.length > 0} gap={6}>
      <div className="tokwarn" role="note">
        {unlisted.map((t) => (
          <TokenWarning key={t.address} token={t} />
        ))}
      </div>
    </Reveal>
  );
}

function crowdText(count: number | null): string {
  if (count === null || count >= SMALL_CROWD) return '';
  if (count === 0)
    return ' Nobody holds it privately in Moor yet, so the next one out is easy to link to you.';
  return ` It has come into Moor only ${count === 1 ? 'once' : `${count} times`}, so it hides you less than ETH or USDG.`;
}

function TokenWarning({ token }: { token: CustomToken }) {
  const { pool } = useLocalAction();
  // Counted again once this account's own deposit or swap changes what it holds.
  const held = useSession().privateBalance[token.label] ?? 0;
  const { label, address } = token;
  const [crowd, setCrowd] = useState<{ label: string; count: number | null } | null>(null);
  useEffect(() => {
    if (!pool) return;
    let live = true;
    pool
      .crowd(label)
      .then((count) => live && setCrowd({ label, count }))
      .catch(() => live && setCrowd({ label, count: null }));
    return () => {
      live = false;
    };
  }, [pool, label, held]);

  return (
    <p>
      <strong>Moor doesn’t list {token.symbol}.</strong> Check its contract,{' '}
      <span className="mono" title={address}>
        {shortAddress(address)}
      </span>
      , before you trade: anyone can deploy a token with this name.
      {crowdText(crowd?.label === label ? crowd.count : null)}
    </p>
  );
}
