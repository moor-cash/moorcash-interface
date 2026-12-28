import { MoorMark } from '../components/Brand';
import { Mark } from '../components/Mark';
import { shortHex } from '../lib/address';

const GRID = 8;
const CELLS = Array.from({ length: GRID * GRID }, (_, i) => ({
  x: i % GRID,
  y: Math.floor(i / GRID),
}));

/**
 * The filled cells of an address's pattern, read off its first digits. It is the same from all four sides and in a
 * mirror, so no address draws a face or a turning figure.
 */
function patternOf(address: string) {
  const digits = address.slice(2);
  const fold = (n: number) => Math.min(n, GRID - 1 - n);
  return CELLS.filter(({ x, y }) => {
    const [near, far] = [fold(x), fold(y)].sort((a, b) => a - b) as [number, number];
    return parseInt(digits[(near * GRID) / 2 + far] ?? '0', 16) % 2 === 1;
  });
}

/** Tells relayers apart at a glance: Moor's mark on its own, a pattern drawn from the address on any other. */
export function RelayerMark({ address, moor }: { address: string; moor: boolean }) {
  return (
    <span className="rl-row__mark" aria-hidden="true">
      {moor ? (
        <MoorMark size={18} />
      ) : (
        <svg viewBox={`0 0 ${GRID} ${GRID}`} width={24} height={24} shapeRendering="crispEdges">
          {patternOf(address).map(({ x, y }) => (
            <rect key={`${x}:${y}`} x={x} y={y} width={1} height={1} />
          ))}
        </svg>
      )}
    </span>
  );
}

export function RowWho({
  name,
  address,
  url,
  moor = false,
  verified,
}: {
  name: string;
  address: string;
  url: string;
  moor?: boolean;
  verified: boolean | undefined;
}) {
  return (
    <span className="rl-row__who">
      <RelayerMark address={address} moor={moor} />
      <span className="rl-row__name">
        <span className="rl-row__host" title={url}>
          {name}
        </span>
        {verified && <Mark tone="ok" size={16} className="rl-row__tick" />}
      </span>
      <span className="rl-row__addr">
        <span>{shortHex(address)}</span>
        {moor && <span className="rl-row__moor">Run by Moor</span>}
      </span>
    </span>
  );
}

/** What a figure is. The column headers say it on wide screens; phones have no header, so it stands over the figure. */
export function RowLabel({ children }: { children: string }) {
  return <span className="rl-row__label">{children}</span>;
}

export function RowFee({ text }: { text: string | null }) {
  return (
    <span className="rl-row__fee">
      <RowLabel>Fee</RowLabel>
      {text ?? <span className="vghost rl-ghost--fee" />}
    </span>
  );
}

/** The Verified column; screens too narrow for it show the same tick beside the name. */
export function RowVerified({ verified }: { verified: boolean | undefined }) {
  return (
    <span
      className="rl-row__verified"
      title={verified ? 'Its server answers with this wallet address' : undefined}
    >
      <RowLabel>Verified</RowLabel>
      {verified === undefined ? (
        <span className="vghost rl-ghost--tick" />
      ) : verified ? (
        <Mark tone="ok" size={20} />
      ) : (
        '—'
      )}
    </span>
  );
}
