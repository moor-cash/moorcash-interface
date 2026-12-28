import { CurrencyDollarIcon as DollarMicro } from '@heroicons/react/16/solid';
import { DollarIcon as SolarDollar } from '@solar-icons/react/bold/dollar';
import { DollarCoinMini } from '../components/boldGlyphs';
import { sized } from '../components/sizedIcon';
import {
  BankBold,
  FireBold,
  HourglassBold,
  LayersMinimalisticBold,
  type Icon,
} from '../components/icons';

import type { Hue } from '../components/IconChip';
import { Swap } from '../components/Presence';
import { amountShort, amountText, bpsText, durationText } from '../lib/format';
import type { LiveRegistry } from '../lib/relayers';
import { Figure } from './Figure';

/** A coin with $ on its face: the smallest stake a relayer must put down. */
const DollarCoin = sized(SolarDollar, DollarCoinMini, DollarMicro);

type Label =
  'Active relayers' | 'Active stake' | 'Minimum stake' | 'Unstake wait' | 'Burn per relay';

/** Each figure keeps the hue of what it measures: relay blue, stake green, rules Robinhood green, waiting amber, burn orange. */
const TILE: Record<Label, { icon: Icon; hue: Hue }> = {
  'Active relayers': { icon: LayersMinimalisticBold, hue: 'blue' },
  // The total stake is a stack of coins; the minimum is the single coin a new relayer has to put down.
  'Active stake': { icon: BankBold, hue: 'green' },
  'Minimum stake': { icon: DollarCoin, hue: 'robin' },
  'Unstake wait': { icon: HourglassBold, hue: 'amber' },
  'Burn per relay': { icon: FireBold, hue: 'orange' },
};
const LABELS = ['Active relayers', 'Active stake', 'Minimum stake', 'Unstake wait'] as const;

function Tile({
  label,
  value,
  unit,
  said,
  roll = false,
  className,
}: {
  label: Label;
  value: string;
  /** The token symbol or a short note, set smaller and lighter after the figure so the digits carry the weight. */
  unit?: string;
  /** The figure in full: read out in its place, and shown on hover. */
  said?: string;
  /** Digits roll to a new value in place; text values like "7 days" crossfade instead. */
  roll?: boolean;
  className?: string;
}) {
  const { icon: Glyph, hue } = TILE[label];
  // Two short lines and a bare coloured glyph at the end of them: a figure, not a button.
  return (
    <div className={`rl-tile tint${className ? ` ${className}` : ''}`}>
      <dt>{label}</dt>
      <dd>
        {roll ? (
          <span className="rl-tile__value" title={said}>
            <Figure value={value} unit={unit} said={said} unitClassName="rl-tile__unit" />
          </span>
        ) : (
          <Swap k={value} y={3} className="rl-tile__value">
            {value}
          </Swap>
        )}
        <span className={`rl-tile__disc ic--${hue}`} aria-hidden="true">
          <Glyph size={20} />
        </span>
      </dd>
    </div>
  );
}

/** The registry at a glance, every figure read from the chain. Before it exists each tile holds a dash. */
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
      <Tile
        label="Active relayers"
        value={`${active}/${total}`}
        said={`${active} of ${total} registered`}
        roll
      />
      <Tile
        label="Active stake"
        value={amountShort(totalActiveStake, decimals)}
        unit={symbol}
        said={`${amountText(totalActiveStake, decimals)} ${symbol}`}
        roll
      />
      <Tile
        label="Minimum stake"
        value={amountShort(rules.minStake, decimals)}
        unit={symbol}
        said={`${amountText(rules.minStake, decimals)} ${symbol}`}
        roll
      />
      <Tile label="Unstake wait" value={durationText(rules.unstakeDelay)} />
      {rules.burnBps !== null && (
        <Tile
          className="rl-tile--burn"
          label="Burn per relay"
          value={`${bpsText(rules.burnBps)}%`}
          unit="of the fee"
          roll
        />
      )}
    </dl>
  );
}

/** Four placeholder tiles while the registry is read, built on the real tile's grid so nothing moves when it lands. */
export function SummaryGhost() {
  return (
    <dl className="rl-summary rl-summary--ghost" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rl-tile tint">
          <dt>
            <span className="vghost rl-ghost--label" />
          </dt>
          <dd>
            <span className="rl-tile__value">
              <span className="vghost rl-ghost--figure" />
            </span>
            <span className="rl-tile__disc rl-tile__disc--ghost" />
          </dd>
        </div>
      ))}
    </dl>
  );
}
