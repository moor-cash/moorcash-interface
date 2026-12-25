import { NETWORK_CHOICES, type ChainId } from '../lib/market';
import { ChainMark } from './Logos';

/** A cluster of small network marks: side by side up to two, then in two rows. `cell` is the size of one mark. */
export function NetworksMark({ chains, cell }: { chains: ChainId[]; cell: number }) {
  const columns = chains.length > 2 ? Math.ceil(chains.length / 2) : chains.length;
  return (
    <span
      className="tallnets"
      style={{ gridTemplateColumns: `repeat(${columns}, ${cell}px)` }}
      aria-hidden="true"
    >
      {chains.map((c) => (
        <ChainMark key={c} id={c} size={cell} />
      ))}
    </span>
  );
}

const FIRST_FOUR = NETWORK_CHOICES.slice(0, 4).map((c) => c.id);

/** "All networks": four of them stand for the rest. */
export function AllNetworksMark({ size }: { size: number }) {
  return <NetworksMark chains={FIRST_FOUR} cell={Math.round(size * 0.46)} />;
}
