import { AltArrowRightLinear, GlobalBold, ShieldCheckBold } from '../components/icons';
import { Link } from '../components/Link';

/* ---- What stays private ---- */

const SIDES = [
  {
    title: 'Private',
    Icon: ShieldCheckBold,
    items: [
      ['Your private balance', 'Which tokens you hold in Moor, and how much of each.'],
      [
        'Your payments',
        'Who you pay and how much. The person you pay sees the amount and your memo.',
      ],
      ['Where it came from', 'Which deposit is behind a withdrawal or a swap.'],
    ],
  },
  {
    title: 'Seen on chain',
    Icon: GlobalBold,
    items: [
      ['Deposits', 'The wallet you deposit from, the token and the amount.'],
      ['Withdrawals', 'The wallet that receives them, the token and the amount.'],
      [
        'Swaps',
        'The tokens and the amounts. A relayer sends the swap by default, so your wallet isn’t shown.',
      ],
    ],
  },
] as const;

export function Privacy() {
  return (
    <section id="privacy" aria-labelledby="privacy-title" className="fr-section">
      <div className="hm-wrap">
        <h2 id="privacy-title" className="hx-title">
          What stays private, <span>and what the chain shows</span>
        </h2>
        <p className="hx-lede">
          The chain sees tokens enter and leave the shared pool. It doesn’t see what you hold there.
        </p>
        <div className="fr-sides">
          {SIDES.map(({ title, Icon, items }) => (
            <div key={title}>
              <h3>
                <Icon size={24} aria-hidden="true" />
                {title}
              </h3>
              <ul>
                {items.map(([what, detail]) => (
                  <li key={what}>
                    <strong>{what}</strong>
                    <span>{detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <Link
          href="/docs/how-privacy-works#what-that-means-in-practice"
          className="hx-link fr-sides__more"
        >
          What helps your privacy, and what weakens it
          <AltArrowRightLinear size={16} aria-hidden="true" />
        </Link>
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
