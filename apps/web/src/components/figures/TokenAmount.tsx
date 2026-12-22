import { memo } from 'react';
import { fmt, shortAmount, type Symbol } from '../../lib/market';
import { plainSymbol } from '../../lib/tokens';

type Props = {
  amount: number;
  token: Symbol;
  /** Most decimal places shown; without it the figure is rounded for reading (2 places, 4 significant below 1). */
  places?: number | undefined;
};

/**
 * An amount and its token inside a sentence ("You get 1.25 ETH private"), as plain text in the sentence's own type so
 * the digits sit evenly with the words. Memoised on its values, so the form around it can re-render for a keystroke
 * or a balance read without touching the figure.
 */
export const TokenAmount = memo(function TokenAmount({ amount, token, places }: Props) {
  return (
    <>
      {places === undefined ? shortAmount(amount) : fmt(amount, places)} {plainSymbol(token)}
    </>
  );
});
