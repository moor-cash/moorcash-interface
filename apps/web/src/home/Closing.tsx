import { AltArrowRightLinear, GlobalBold, ShieldCheckBold } from '../components/icons';
import { Link } from '../components/Link';

/* ---- What stays private ---- */

const SIDES = [
  {
    title: 'Private',
    Icon: ShieldCheckBold,
    items: ['Your balance', 'Which swaps are yours', 'Who you pay, and how much'],
  },
  {
    title: 'Public',
    Icon: GlobalBold,
    items: ['Your deposits', 'Your withdrawals', 'The size of each swap'],
  },
];

export function Privacy() {
  return (
    <section id="privacy" aria-labelledby="privacy-title" className="fr-section">
      <div className="hm-wrap">
        <h2 id="privacy-title" className="hx-title">
          What stays private, <span>and what doesn’t</span>
        </h2>
        <div className="fr-sides">
          {SIDES.map(({ title, Icon, items }) => (
            <div key={title}>
              <h3>
                <Icon size={24} aria-hidden="true" />
                {title}
              </h3>
              <ul>
                {items.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---- Where to read more ---- */

const READS = [
  ['Docs', 'How Moor works, how to use it, and what it costs.', '/docs'],
  ['Security', 'What the contracts can and cannot do, and who can change them.', '/docs/security'],
  ['Fees', 'Every fee, worked out on an example.', '/docs/fees'],
] as const;

export function Explore() {
  return (
    <section aria-labelledby="explore-title" className="fr-section fr-section--last">
      <div className="hm-wrap fr-shelf">
        <h2 id="explore-title" className="hx-title">
          Read before <span>you trust it</span>
        </h2>
        <ul className="fr-reads">
          {READS.map(([title, body, href]) => (
            <li key={title}>
              <Link href={href}>
                <strong>{title}</strong>
                <span>{body}</span>
                <AltArrowRightLinear size={20} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
