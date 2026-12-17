import { CurrencyDollarIcon as DollarMicro } from '@heroicons/react/16/solid';
import { DollarIcon as SolarDollar } from '@solar-icons/react/bold/dollar';
import { DollarCoinMini } from '../components/boldGlyphs';
import { sized } from '../components/sizedIcon';
import {
  CoinsBold,
  FireBold,
  HourglassBold,
  LayersMinimalisticBold,
  type Icon,
} from '../components/icons';

import type { Hue } from '../components/IconChip';
import { Swap } from '../components/Presence';
import { amountText, bpsText, durationText } from '../lib/format';
import type { LiveRegistry } from '../lib/relayers';

/** A coin with $ on its face: the smallest stake a relayer must put down. */
const DollarCoin = sized(SolarDollar, DollarCoinMini, DollarMicro);

type Label =
  'Active relayers' | 'Active stake' | 'Minimum stake' | 'Unstake wait' | 'Burn per relay';

/** Each figure keeps the hue of what it measures: relay blue, stake green, rules violet, waiting amber, burn orange. */
const TILE: Record<Label, { icon: Icon; hue: Hue }> = {
  'Active relayers': { icon: LayersMinimalisticBold, hue: 'blue' },
  // The total stake is a stack of coins; the minimum is the single coin a new relayer has to put down.
  'Active stake': { icon: CoinsBold, hue: 'green' },
  'Minimum stake': { icon: DollarCoin, hue: 'violet' },
  'Unstake wait': { icon: HourglassBold, hue: 'amber' },
  'Burn per relay': { icon: FireBold, hue: 'orange' },
};
const LABELS = ['Active relayers', 'Active stake', 'Minimum stake', 'Unstake wait'] as const;

function Tile({
  label,
  value,
  sub,
  className,
}: {
  label: Label;
  value: string;
  sub?: string;
  className?: string;
}) {
  const { icon: Glyph, hue } = TILE[label];
  // The action tile's shape (label top-left, solid round glyph bottom-right) on the calm surface: a figure, not a button.
  return (
    <div className={`rl-tile tint${className ? ` ${className}` : ''}`}>
      <dt>{label}</dt>
      <dd>
        <Swap k={value} y={3} className="rl-tile__value">
          {value}
        </Swap>
        {sub && <span className="rl-tile__sub">{sub}</span>}
        <span className={`rl-tile__disc ic--${hue}`} aria-hidden="true">
          <Glyph size={20} />
        </span>
      </dd>
    </div>
  );
}

/** The registry at a glance, every figure read from the chain; a dash in each tile before it exists. */
export function SummaryStrip({ live }: { live: LiveRegistry | null }) {
  if (!live)
    return (
      <dl className="rl-summary">
        {LABELS.map((label) => (
          <Tile key={label} label={label} value="—" />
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
        <div key={i} className="rl-tile tint">
          <span className="vghost vghost--meta" />
          <span className="vghost vghost--title" />
        </div>
      ))}
    </div>
  );
}
