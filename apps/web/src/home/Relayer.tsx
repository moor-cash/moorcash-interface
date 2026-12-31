import { Link } from '../components/Link';
import { AgentArt } from './art/AgentArt';
import { RelayArt } from './art/RelayArt';

const FACTS = [
  [
    'Your wallet isn’t the sender.',
    'A relayer submits the transaction and pays its gas, for a fee you see first.',
  ],
  [
    'Nobody is preferred.',
    'The app draws one from the relayers on the list, each with the same chance.',
  ],
  ['You can skip it.', 'Your own wallet can send instead. The chain then shows it as the sender.'],
];
const DUTIES = [
  'Restarts itself if it stops answering.',
  'Pauses while gas is above the limit, or when something looks wrong.',
  'Alerts its owner when gas money or stake runs low.',
  'Can’t change where your money goes.',
];
const LINKS = [
  ['See relayers', '/relayers'],
  ['Run a Relayer Agent', '/relayers/join'],
] as const;

export function Relayer() {
  return (
    <section aria-labelledby="relayer-title" className="fr-section">
      <div className="hm-wrap">
        <h2 id="relayer-title" className="hx-title">
          Send without <span>your wallet showing up</span>
        </h2>
        <RelayArt />
        <div className="fr-relay">
          <ul>
            {FACTS.map(([lead, rest]) => (
              <li key={lead}>
                <b>{lead}</b> {rest}
              </li>
            ))}
          </ul>
          <p>
            {LINKS.map(([label, href]) => (
              <Link key={href} href={href} className="hx-link">
                {label}
              </Link>
            ))}
          </p>
        </div>
        <div className="fr-agent">
          <div>
            <h3>
              Relayer Agent <span>sends your transactions</span>
            </h3>
            <p>
              An agent that sends private transactions for people, pays the gas and earns the fee.
              It also looks after itself, day and night, so nobody has to sit and watch it.
            </p>
            <ul>
              {DUTIES.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </div>
          <AgentArt />
        </div>
      </div>
    </section>
  );
}
