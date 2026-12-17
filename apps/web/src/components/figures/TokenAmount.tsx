import { memo } from 'react';
import { fmt, type Symbol } from '../../lib/market';
import { RollingNumber } from '../RollingNumber';

type Props = {
  amount: number;
  token: Symbol;
  /** Most decimal places shown; `fmt`'s default when left out. */
  places?: number | undefined;
};

/**
 * An amount and its token inside a sentence ("You get 1.25 ETH private"). Memoised on its values, so the form around
 * it can re-render for a keystroke or a balance read without touching the figure, and a new quote rolls only the
 * digits that changed.
 */
export const TokenAmount = memo(function TokenAmount({ amount, token, places }: Props) {
  return (
    <>
      <RollingNumber value={fmt(amount, places)} /> {token}
    </>
  );
});
