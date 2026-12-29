import { CHAINS } from '../../lib/market';
import { NetworkLogo } from '../kit';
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
/** Rows are laid more than once, so they run without an end; the tokens often enough to cross the widest screens. */
const COPIES = [0, 1];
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

/** The networks as one sentence, set large, with each logo inside the line. */
export function Networks() {
  return (
    <div className="fr-nets">
      <p>One balance across</p>
      <div className="fr-run">
        {COPIES.map((copy) => (
          <ul key={copy} aria-hidden={copy > 0 || undefined}>
            {CHAINS.map((c, i) => (
              <li key={c.id}>
                <NetworkLogo id={c.id} size={34} />
                {c.name}
                {i < CHAINS.length - 1 && <i>,</i>}
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}
