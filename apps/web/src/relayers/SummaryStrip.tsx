import { Swap } from '../components/Presence';
import { amountText, bpsText, durationText } from '../lib/format';
import type { LiveRegistry } from '../lib/relayers';

function Tile({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
}) {
  return (
    <div className={`rl-tile${className ? ` ${className}` : ''}`}>
      <dt>{label}</dt>
      <dd>
        <Swap k={value} y={3}>
          {value}
        </Swap>
        {sub && <span className="rl-tile__sub">{sub}</span>}
      </dd>
    </div>
  );
}

const NOT_DEPLOYED = 'Not deployed yet';

/** The registry at a glance, every figure read from the chain; before it exists, a dash in each tile. */
export function SummaryStrip({ live }: { live: LiveRegistry | null }) {
  if (!live)
    return (
      <dl className="rl-summary rl-summary--off">
        {['Active relayers', 'Active stake', 'Minimum stake', 'Unstake wait'].map((label) => (
          <Tile key={label} label={label} value="—" sub={NOT_DEPLOYED} />
        ))}
      </dl>
    );
  const { rules, relayers, total, totalActiveStake } = live;
  const { symbol, decimals } = rules.token;
  const active = relayers.filter((r) => r.status === 'active').length;
  return (
    <dl className="rl-summary" data-burn={rules.burnBps !== null || undefined}>
      <Tile label="Active relayers" value={String(active)} sub={`of ${total} registered`} />
      <Tile label="Active stake" value={`${amountText(totalActiveStake, decimals)} ${symbol}`} />
      <Tile label="Minimum stake" value={`${amountText(rules.minStake, decimals)} ${symbol}`} />
      <Tile label="Unstake wait" value={durationText(rules.unstakeDelay)} />
      {rules.burnBps !== null && (
        <Tile
          className="rl-tile--burn"
          label="Burn per relay"
          value={`${bpsText(rules.burnBps)}%`}
          sub="of the fee"
        />
      )}
    </dl>
  );
}

/** Four placeholder tiles while the registry is read. */
export function SummaryGhost() {
  return (
    <div className="rl-summary" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rl-tile">
          <span className="vghost vghost--meta" />
          <span className="vghost vghost--title" />
        </div>
      ))}
    </div>
  );
}
