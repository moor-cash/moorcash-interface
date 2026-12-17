import { memo } from 'react';
import { usd, usdOf, type Symbol } from '../../lib/market';
import { usePrices } from '../../lib/prices';

type Props = {
  amount: number;
  token: Symbol;
  /** Text before the figure, such as "up to ". */
  prefix?: string | undefined;
  className?: string | undefined;
};

/**
 * The dollar value of an amount, subscribed to the price feed on its own: a price refresh repaints this span and
 * nothing around it. Renders nothing while the token has no price, rather than a guess.
 */
export const UsdAmount = memo(function UsdAmount({ amount, token, prefix = '', className }: Props) {
  usePrices();
  const dollars = usdOf(amount, token);
  if (dollars === null) return null;
  return (
    <span className={className}>
      {prefix}
      {dollars < 0.01 ? '<$0.01' : usd(dollars)}
    </span>
  );
});
