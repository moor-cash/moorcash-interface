import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { parseAbi, type PublicClient } from 'viem';

import { chainClient, readMany } from './chainClient';
import { readLending, type VaultLending } from './earnMarkets';
import { EARN_VAULTS, type EarnVault } from './earnVaults';
import { poolLive, setSharePrice } from './market';
import { repriced } from './prices';
import { rpcFor } from './onchain';
import { poolChain } from './poolChains';
import type { Move, PriceHistory } from './portfolioHistory';
import { fromUnits } from './units';

/**
 * What a lending vault is worth and has paid, read from the vault alone over the user's RPC: no rate service learns who
 * is looking. Every visitor reads the same things at the same ages, whatever they hold.
 */
export type SharePoint = {
  /** Unix seconds. */
  t: number;
  /** One share, in the vault's asset. */
  price: number;
};

export type VaultFacts = {
  now: SharePoint;
  /** Everything the vault holds or has lent, in its asset. */
  totalAssets: number;
  /** Past share prices, oldest first; null until read or when the RPC does not serve old logs. */
  past: SharePoint[] | null;
  /** Where the money is and how much can leave now; null until read. */
  lending: VaultLending | null;
};

const VAULT_ABI = parseAbi([
  'function convertToAssets(uint256 shares) view returns (uint256)',
  'function totalAssets() view returns (uint256)',
]);
const VAULT_EVENTS = parseAbi([
  'event Deposit(address indexed sender, address indexed onBehalf, uint256 assets, uint256 shares)',
  'event Withdraw(address indexed sender, address indexed receiver, address indexed onBehalf, uint256 assets, uint256 shares)',
]);

const DAY = 86_400;
const YEAR = 365 * DAY;
const REFRESH_MS = 60_000;
const LENDING_MS = 5 * REFRESH_MS;
/** Past prices are read at fixed ages, so an open tab reads them again before those ages drift. */
const PAST_MS = 4 * 60 * REFRESH_MS;
/** Ages, in days, the past share price is read at. */
const AGES = [150, 90, 60, 30, 14, 7, 1];
/** Seconds of deposits and withdrawals read at each age, and how much more is read when that holds none. */
const WINDOW = 360;
const WIDER = 20;
/** Shares are priced through this many, so an asset with six decimals still gives twelve digits. */
const SHARES_READ = 10n ** 6n;

/** The yearly rate, with interest on interest, that took one share price to the other. */
export function yearlyRate(from: SharePoint, to: SharePoint): number | null {
  const years = (to.t - from.t) / YEAR;
  return years > 0 && from.price > 0 ? (to.price / from.price) ** (1 / years) - 1 : null;
}

/** The yearly rate over about the last `days`, or null when no reading is near that old. */
export function rateOver(facts: VaultFacts, days: number): number | null {
  const start = facts.past?.find((p) => Math.abs((facts.now.t - p.t) / DAY - days) < days * 0.2);
  return start ? yearlyRate(start, facts.now) : null;
}

/** The share price at `t`, from the readings either side of it; before the first, along the first stretch. */
export function sharePriceAt(points: readonly SharePoint[], t: number): number | null {
  const last = points.at(-1);
  if (!last) return null;
  if (t >= last.t) return last.price;
  const after = Math.max(
    1,
    points.findIndex((p) => p.t >= t),
  );
  const [a, b] = [points[after - 1], points[after]];
  if (!a || !b || b.t === a.t) return last.price;
  return a.price * (b.price / a.price) ** ((t - a.t) / (b.t - a.t));
}

/**
 * Interest a balance of shares has earned so far, in the vault's asset: what the shares left are worth, less what every
 * share was worth when it came in, plus what it was worth when it left. Moor's own fees are not in it.
 */
export function interestOf(
  vault: Pick<EarnVault, 'symbol'>,
  moves: readonly Move[],
  facts: VaultFacts,
): number | null {
  const mine = moves.filter((m) => m.symbol === vault.symbol);
  if (mine.length === 0) return 0;
  if (!facts.past?.length) return null;
  const points = [...facts.past, facts.now];
  let interest = 0;
  for (const m of mine) {
    const then = sharePriceAt(points, m.t / 1000);
    if (then === null) return null;
    interest += m.amount * (facts.now.price - then);
  }
  return Math.max(interest, 0);
}

/** Days of interest at `rate` that pay for `fee`, a share of the amount. */
export const daysToEarn = (fee: number, rate: number): number | null =>
  rate > 0 ? (Math.log1p(fee) / Math.log1p(rate)) * 365 : null;

/** A share price out of a window's deposits and withdrawals: the largest one, which rounding touches least. */
export function priceFromFlows(
  flows: readonly { assets: bigint; shares: bigint; blockNumber: bigint }[],
  vault: Pick<EarnVault, 'decimals' | 'assetDecimals'>,
): { price: number; block: bigint } | null {
  const top = flows
    .filter((f) => f.shares > 0n)
    .reduce<(typeof flows)[number] | null>((a, b) => (a && a.assets >= b.assets ? a : b), null);
  if (!top) return null;
  return {
    price: fromUnits(top.assets, vault.assetDecimals) / fromUnits(top.shares, vault.decimals),
    block: top.blockNumber,
  };
}

async function readNow(client: PublicClient, vault: EarnVault) {
  const contract = { address: vault.address, abi: VAULT_ABI };
  const [each, total] = (await readMany(client, { chain: vault.chain, multicall: true }, [
    {
      ...contract,
      functionName: 'convertToAssets',
      args: [SHARES_READ * 10n ** BigInt(vault.decimals)],
    },
    { ...contract, functionName: 'totalAssets' },
  ])) as [bigint, bigint];
  return {
    now: {
      t: Math.floor(Date.now() / 1000),
      price: fromUnits(each, vault.assetDecimals) / Number(SHARES_READ),
    },
    totalAssets: fromUnits(total, vault.assetDecimals),
  };
}

/** Past share prices out of the vault's own events; a public node keeps old logs long after old state is gone. */
async function readPast(client: PublicClient, vault: EarnVault): Promise<SharePoint[]> {
  const perSecond = poolChain(vault.chain)?.blocksPerSecond ?? 1;
  const head = await client.getBlockNumber();
  const at = async (days: number): Promise<SharePoint | null> => {
    const from = head - BigInt(Math.round(days * DAY * perSecond));
    if (from <= 0n) return null;
    for (const seconds of [WINDOW, WINDOW * WIDER]) {
      const logs = await client.getLogs({
        address: vault.address,
        events: VAULT_EVENTS,
        fromBlock: from,
        toBlock: from + BigInt(Math.round(seconds * perSecond)),
        strict: true,
      });
      const found = priceFromFlows(
        logs.map((l) => ({ ...l.args, blockNumber: l.blockNumber })),
        vault,
      );
      if (!found) continue;
      const { timestamp } = await client.getBlock({ blockNumber: found.block });
      return { t: Number(timestamp), price: found.price };
    }
    return null;
  };
  const points = await Promise.all(AGES.map(at));
  return points.filter((p) => p !== null);
}

/**
 * Past prices of the vaults' shares: the asset's, times what a share was worth then. Without past readings today's worth
 * stands for every point, so the line shows no interest rather than a wrong one.
 */
export function withInterest(
  history: PriceHistory,
  known: ReadonlyMap<string, VaultFacts>,
): PriceHistory {
  const out = { ...history };
  for (const { symbol, asset } of EARN_VAULTS) {
    const path = history[asset];
    const vault = known.get(symbol);
    if (!path || !vault) continue;
    const points = [...(vault.past ?? []), vault.now];
    out[symbol] = path.map(({ t, v }) => ({
      t,
      v: v * (sharePriceAt(points, t / 1000) ?? vault.now.price),
    }));
  }
  return out;
}

/** Replaced whole on every change, so a reader can tell by identity that something is new. */
let facts: ReadonlyMap<string, VaultFacts> = new Map();
const pastReadAt = new Map<string, number>();
const listeners = new Set<() => void>();

function publish(vault: EarnVault, next: VaultFacts) {
  facts = new Map(facts).set(vault.symbol, next);
  setSharePrice(vault.symbol, next.now.price);
  repriced();
  listeners.forEach((l) => l());
}

const VAULTS_READ = EARN_VAULTS.filter((v) => poolLive(v.chain));

/**
 * Reads every offered vault now and once a minute while the page is visible; mount once, near the root. Past prices are
 * read every few hours and the vault's loans every five minutes, both only where `history` asks for them. A failed read keeps the
 * last figures.
 */
export function useEarnPolling(on: boolean, history: boolean, rpc: string) {
  useEffect(() => {
    if (!on || VAULTS_READ.length === 0) return;
    let live = true;
    const refresh = async (vault: EarnVault) => {
      const client = chainClient(
        { chain: vault.chain, multicall: true },
        await rpcFor(vault.chain, rpc || undefined),
      );
      const now = await readNow(client, vault);
      if (!live) return;
      const { past = null, lending = null } = facts.get(vault.symbol) ?? {};
      publish(vault, { ...now, past, lending });
      if (!history) return;
      const add = (more: Partial<VaultFacts>) => {
        const latest = facts.get(vault.symbol);
        if (live && latest) publish(vault, { ...latest, ...more });
      };
      await Promise.allSettled([
        past && Date.now() - (pastReadAt.get(vault.symbol) ?? 0) < PAST_MS
          ? null
          : readPast(client, vault).then((read) => {
              if (read.length === 0) return;
              pastReadAt.set(vault.symbol, Date.now());
              add({ past: read });
            }),
        lending && Date.now() - lending.at < LENDING_MS
          ? null
          : readLending(client, vault).then((read) => add({ lending: read })),
      ]);
    };
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      for (const vault of VAULTS_READ) refresh(vault).catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [on, history, rpc]);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Past prices with each vault's interest in them; null stays null. */
export function useWithInterest(history: PriceHistory | null): PriceHistory | null {
  const known = useSyncExternalStore(subscribe, () => facts);
  return useMemo(() => history && withInterest(history, known), [history, known]);
}

/** The latest figures of every vault read so far, by its share token. */
export const useAllVaultFacts = (): ReadonlyMap<string, VaultFacts> =>
  useSyncExternalStore(subscribe, () => facts);

/** The vault's latest figures; null until the first read lands. */
export const useVaultFacts = (vault: Pick<EarnVault, 'symbol'>): VaultFacts | null =>
  useSyncExternalStore(subscribe, () => facts.get(vault.symbol) ?? null);
