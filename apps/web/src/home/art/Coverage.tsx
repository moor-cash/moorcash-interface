import { Logo, type LogoName } from './frame';

const TOKENS: LogoName[] = [
  'eth',
  'usdc',
  'uni',
  'wbtc',
  'pepe',
  'usdt',
  'aave',
  'link',
  'grt',
  'shib',
  'dai',
  'yfi',
  'crv',
  'usdg',
  'bnb',
  'sushi',
  'comp',
  '1inch',
];

const ROWS = [TOKENS.slice(0, TOKENS.length / 2), TOKENS.slice(TOKENS.length / 2)];
/** Each row is laid often enough to run without an end across the widest screens. */
const TOKEN_COPIES = [0, 1, 2, 3];

/** The tokens: two rows running opposite ways, from one edge of the screen to the other. */
export function TokenStrip() {
  return (
    <div className="fr-strip" aria-hidden="true">
      {ROWS.map((row, i) => (
        <div key={i} className="fr-run" data-back={i === 1 || undefined}>
          {TOKEN_COPIES.map((copy) => (
            <div key={copy}>
              {row.map((t) => (
                <span key={t}>
                  <Logo name={t} size={34} />
                  {t.toUpperCase()}
                </span>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
