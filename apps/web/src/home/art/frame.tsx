export type LogoName =
  | '1inch'
  | 'aave'
  | 'arb'
  | 'bal'
  | 'bnb'
  | 'comp'
  | 'crv'
  | 'dai'
  | 'eth'
  | 'grt'
  | 'link'
  | 'mkr'
  | 'op'
  | 'pepe'
  | 'shib'
  | 'sushi'
  | 'uni'
  | 'usdc'
  | 'usdg'
  | 'usdt'
  | 'wbtc'
  | 'yfi';

/** A token's own logo file, in full colour. */
export function Logo({ name, size = 24 }: { name: LogoName; size?: number }) {
  return (
    <img
      className="art-logo"
      src={`/logos/${name}.webp`}
      width={size}
      height={size}
      alt=""
      decoding="async"
    />
  );
}
