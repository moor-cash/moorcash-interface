import { Link } from '../components/Link';
import { AgentArt } from './art/AgentArt';
import { RelayArt } from './art/RelayArt';

const FACTS = [
  ['Your wallet isn’t the sender.', 'A relayer submits the transaction and pays its gas.'],
  ['Nobody is preferred.', 'Anyone can run a Relayer Agent, and the app picks one at random.'],
  ['You can skip it.', 'Sending from your own wallet always stays an option.'],
];
const DUTIES = [
  'Restarts the relayer if it stops answering.',
  'Pauses it while gas is above the limit, or when something looks wrong.',
  'Alerts a person when the gas wallet or the stake runs low.',
  'Can never move funds.',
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
              Relayer agent <span>checks every minute</span>
            </h3>
            <p>
              Moor runs one relayer, on the same terms as everyone else’s. An agent looks after it.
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
