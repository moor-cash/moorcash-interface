import { NETWORK_CHOICES } from '../lib/market';
import { ChainMark } from './Logos';

/** "All networks": four chain marks in a 2x2 grid. */
export function AllNetworksMark({ size }: { size: number }) {
  const cell = Math.round(size * 0.46);
  return (
    <span className="tallnets" style={{ width: size, height: size }} aria-hidden="true">
      {NETWORK_CHOICES.slice(0, 4).map((c) => (
        <ChainMark key={c.id} id={c.id} size={cell} />
      ))}
    </span>
  );
}
