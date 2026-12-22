import type { ChainId, Token } from './market';

export type Listed = { chain: ChainId; token: Token };

export type TokenGroup = Listed & {
  /** Every network that has the token, the one a tap picks first. */
  nets: ChainId[];
};

/**
 * One entry per token instead of one per network, busiest first. `chain` is where a tap goes: the current network when
 * it has the token, otherwise the one that traded most of it. Tokens nothing is known about keep their listed order,
 * after the ones that traded.
 */
export function groupTokens(
  rows: readonly Listed[],
  current: ChainId,
  traded: (r: Listed) => number | undefined,
): TokenGroup[] {
  const groups = new Map<string, { rows: Listed[]; total: number }>();
  for (const row of rows) {
    const group = groups.get(row.token.symbol) ?? { rows: [], total: -1 };
    group.rows.push(row);
    const volume = traded(row);
    if (volume !== undefined) group.total = Math.max(group.total, 0) + volume;
    groups.set(row.token.symbol, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.total - a.total)
    .map((group) => {
      const byVolume = [...group.rows].sort((a, b) => (traded(b) ?? -1) - (traded(a) ?? -1));
      const lead = group.rows.find((r) => r.chain === current) ?? byVolume[0]!;
      return {
        ...lead,
        nets: [lead.chain, ...byVolume.map((r) => r.chain).filter((c) => c !== lead.chain)],
      };
    });
}
