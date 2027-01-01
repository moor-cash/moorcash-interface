import { Reveal } from '../components/Presence';
import { chainOf, shortAmount } from '../lib/market';
import { useMask, useSession } from '../lib/session';
import { plainSymbol } from '../lib/tokens';
import { fromUnits } from '../lib/units';
import type { OpenCrossing } from '../private/crossings';

/** Swaps between networks that have not ended. Moor finishes them by itself, so there is nothing to press. */
export function UnderWay() {
  const { crossings } = useSession();
  const mask = useMask();
  const list = crossings?.underWay ?? [];

  const words = (one: OpenCrossing): [title: string, text: string] => {
    const there = chainOf(one.to).name;
    const coin = crossings?.swaps.named(one.from, one.token);
    const sold = coin
      ? `${mask(shortAmount(fromUnits(one.amount, coin.decimals)))} ${plainSymbol(coin.token)}`
      : 'Your swap';
    if (one.state === 'arrived')
      return [`Your swap has reached ${there}`, 'Moor is putting it into your private balance.'];
    if (one.state === 'returned')
      return [
        `The swap to ${there} didn’t go through`,
        `Moor is putting ${coin ? sold : 'the money'} back into your private balance.`,
      ];
    return [
      `${sold} is on its way to ${there}`,
      'You can close this page. If anything is left to do, Moor does it the next time you open it.',
    ];
  };

  return (
    <Reveal show={list.length > 0}>
      {list.map((one) => {
        const [title, text] = words(one);
        return (
          <section key={one.id} className="waiting" aria-label="Swap on its way">
            <h3 className="waiting__title">{title}</h3>
            <p className="waiting__text">{text}</p>
          </section>
        );
      })}
    </Reveal>
  );
}
