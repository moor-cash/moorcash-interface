import { describe, expect, it } from 'vitest';
import { getAddress } from 'viem';

import registrySource from '../../../packages/contracts/src/RelayerRegistry.sol?raw';
import routerSource from '../../../packages/contracts/src/RelayRouter.sol?raw';
import { LINK_GROUPS } from '../src/components/navItems';
import { resolveRoute } from '../src/content/pages';
import { pctText } from '../src/lib/format';
import {
  MAX_SCANNED,
  filterRows,
  relayRouterAbi,
  relayerRegistryAbi,
  relayerStatus,
  scannedOf,
  sortRows,
  toRows,
  unstakeState,
  type RawRelayer,
} from '../src/lib/relayers';
import { REGISTRY_CALLS, REGISTRY_FAILED, relayerRevertText } from '../src/lib/relayersTx';
import { URL_COPY, hostTaken, passesContractRule, urlProblem } from '../src/lib/relayerUrl';
import { relayerWarnings, stakeHint, unstakeWarnings } from '../src/relayers/rules';

// Every relayer, URL and stake below is a made-up fixture for the pure helpers; the pages only show what they read
// from the registry onchain.
const UNIT = 10n ** 18n;
const DAY = 86_400;
const token = {
  address: getAddress('0x1000000000000000000000000000000000000001'),
  symbol: 'TEST',
  decimals: 18,
};
const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, 'a')}`);

const raw = (n: number, over: Partial<RawRelayer> = {}): RawRelayer => ({
  address: addr(n),
  url: `https://relay-${n}.test`,
  staked: 0n,
  pending: 0n,
  unlockAt: 0,
  index: n,
  ...over,
});

describe('the ABI stays in sync with RelayerRegistry.sol and RelayRouter.sol', () => {
  const declared = (source: string, kind: 'function' | 'event' | 'error') =>
    new Set(
      [...source.matchAll(new RegExp(`\\b${kind}\\s+(\\w+)\\s*\\(`, 'g'))]
        .map((m) => m[1]!)
        .filter((name) => !name.startsWith('_')),
    );
  const inAbi = (abi: readonly { type: string }[], type: string) =>
    new Set(abi.filter((e) => e.type === type).map((e) => ('name' in e ? String(e.name) : '')));

  it('has every function, event and error the registry declares', () => {
    for (const kind of ['function', 'event', 'error'] as const)
      for (const name of declared(registrySource, kind))
        expect(inAbi(relayerRegistryAbi, kind), `${kind} ${name}`).toContain(name);
  });

  it('declares every registry function the relayer pages call', () => {
    const functions = declared(registrySource, 'function');
    for (const name of REGISTRY_CALLS) {
      expect(functions, name).toContain(name);
      expect(inAbi(relayerRegistryAbi, 'function'), name).toContain(name);
    }
  });

  it('reads relayerInfo fields in the order the Relayer struct declares them', () => {
    const body = /struct Relayer\s*\{([^}]*)\}/.exec(registrySource)?.[1] ?? '';
    const fields = body
      .split(';')
      .map((l) => l.trim().split(/\s+/).at(-1))
      .filter(Boolean);
    const info = relayerRegistryAbi.find((e) => e.type === 'function' && e.name === 'relayerInfo');
    const components =
      info && 'outputs' in info
        ? ((info.outputs[0] as { components?: readonly { name: string }[] }).components ?? [])
        : [];
    expect(components.map((c) => c.name)).toEqual(fields);
    expect(fields).toEqual(['url', 'staked', 'pending', 'unlockAt', 'registered']);
  });

  it('has the router burn share and the Relayed event the relay log reads', () => {
    expect(declared(routerSource, 'function')).toContain('burnBps');
    expect(inAbi(relayRouterAbi, 'function')).toContain('burnBps');
    const event = /event Relayed\(([^)]*)\)/.exec(routerSource)?.[1] ?? '';
    const names = event.split(',').map((p) => p.trim().split(/\s+/).at(-1));
    const relayed = relayRouterAbi.find((e) => e.type === 'event' && e.name === 'Relayed');
    expect(relayed && 'inputs' in relayed ? relayed.inputs.map((i) => i.name) : []).toEqual(names);
  });

  it('mirrors the URL bounds of _checkUrl', () => {
    expect(registrySource).toMatch(/MIN_URL_LENGTH = 1;/);
    expect(registrySource).toMatch(/MAX_URL_LENGTH = 256;/);
    expect(registrySource).toMatch(/c < 0x21 \|\| c > 0x7e/);
  });
});

describe('status, like isActive', () => {
  const min = 100n * UNIT;

  it('is active at or above the minimum, whatever is pending', () => {
    expect(relayerStatus({ staked: min, pending: 0n }, min)).toBe('active');
    expect(relayerStatus({ staked: min + 1n, pending: 5n }, min)).toBe('active');
  });

  it('is unstaking below the minimum with something pending, else below minimum', () => {
    expect(relayerStatus({ staked: min - 1n, pending: 1n }, min)).toBe('leaving');
    expect(relayerStatus({ staked: 0n, pending: 0n }, min)).toBe('below');
    expect(relayerStatus({ staked: min - 1n, pending: 0n }, min)).toBe('below');
  });
});

describe('unstake countdown', () => {
  it('has nothing pending, waits until unlockAt, then is ready', () => {
    expect(unstakeState({ pending: 0n, unlockAt: 0 }, 1_000)).toBe('none');
    expect(unstakeState({ pending: 1n, unlockAt: 1_001 }, 1_000)).toBe('waiting');
    expect(unstakeState({ pending: 1n, unlockAt: 1_000 }, 1_000)).toBe('ready');
    expect(unstakeState({ pending: 1n, unlockAt: 900 }, 1_000)).toBe('ready');
  });
});

describe('share of stake', () => {
  const min = 10n * UNIT;
  const { rows, totalActiveStake } = toRows(
    [
      raw(1, { staked: 30n * UNIT }),
      raw(2, { staked: 10n * UNIT }),
      raw(3, { staked: 9n * UNIT }),
      raw(4, { staked: 0n, pending: 50n * UNIT, unlockAt: 5 }),
    ],
    min,
    (a) => a === addr(2),
  );

  it('counts only active stake, in bigint', () => {
    expect(totalActiveStake).toBe(40n * UNIT);
    expect(rows.map((r) => r.share)).toEqual([0.75, 0.25, null, null]);
    expect(rows.map((r) => r.status)).toEqual(['active', 'active', 'below', 'leaving']);
    expect(rows[1]!.bypassing).toBe(true);
    expect(rows[0]!.bypassing).toBe(false);
  });

  it('prints shares to two places without float drift on large stakes', () => {
    const huge = 10n ** 30n;
    expect(pctText(huge, huge * 3n)).toBe('33.33');
    expect(pctText(2n, 3n)).toBe('66.66');
    expect(pctText(1n, 0n)).toBe('0');
  });

  it('reads the host and https from the URL', () => {
    const [plain, broken] = toRows(
      [raw(1, { url: 'http://relay.test' }), raw(2, { url: 'not-a-url' })],
      min,
      () => false,
    ).rows;
    expect(plain).toMatchObject({ host: 'relay.test', https: false });
    expect(broken).toMatchObject({ host: null, https: false });
  });
});

describe('list sort, filter and search', () => {
  const { rows } = toRows(
    [
      raw(1, { url: 'https://b.test', staked: 5n }),
      raw(2, { url: 'https://a.test', staked: 9n }),
      raw(3, { url: 'bad', staked: 9n }),
      raw(4, { url: 'https://c.test', staked: 1n }),
    ],
    5n,
    () => false,
  );
  const order = (list: { index: number }[]) => list.map((r) => r.index);

  it('sorts by stake (older first on ties), age and host with unparsable URLs last', () => {
    expect(order(sortRows(rows, 'stake'))).toEqual([2, 3, 1, 4]);
    expect(order(sortRows(rows, 'newest'))).toEqual([4, 3, 2, 1]);
    expect(order(sortRows(rows, 'oldest'))).toEqual([1, 2, 3, 4]);
    expect(order(sortRows(rows, 'host'))).toEqual([2, 1, 4, 3]);
  });

  it('filters to active and searches host or address, case-insensitively', () => {
    expect(order(filterRows(rows, 'active', ''))).toEqual([1, 2, 3]);
    expect(order(filterRows(rows, 'all', ''))).toEqual([1, 2, 3, 4]);
    expect(order(filterRows(rows, 'all', 'C.TEST'))).toEqual([4]);
    expect(order(filterRows(rows, 'all', addr(2).slice(-6).toUpperCase()))).toEqual([2]);
    expect(filterRows(rows, 'active', 'c.test')).toEqual([]);
  });

  it('reads at most 500 entries, as the swap engine does', () => {
    expect(MAX_SCANNED).toBe(500);
    expect(scannedOf(3n)).toBe(3);
    expect(scannedOf(500n)).toBe(500);
    expect(scannedOf(10_000n)).toBe(500);
  });
});

describe('URL checks', () => {
  it('mirrors the contract: 1 to 256 printable ASCII, no spaces', () => {
    expect(passesContractRule('a')).toBe(true);
    expect(passesContractRule('')).toBe(false);
    expect(passesContractRule(`https://${'a'.repeat(248)}`)).toBe(true);
    expect(passesContractRule(`https://${'a'.repeat(249)}`)).toBe(false);
    expect(passesContractRule('https://a b.test')).toBe(false);
    expect(passesContractRule('https://café.test')).toBe(false);
  });

  it('shows the first problem in order, and none for an empty field', () => {
    expect(urlProblem('')).toBeNull();
    expect(urlProblem('https://relay .test')).toBe(URL_COPY.contract);
    expect(urlProblem('relay.test')).toBe(URL_COPY.https);
    expect(urlProblem('http://relay.test')).toBe(URL_COPY.https);
    expect(urlProblem('https://user:pw@relay.test')).toBe(URL_COPY.extras);
    expect(urlProblem('https://relay.test/?a=1')).toBe(URL_COPY.extras);
    expect(urlProblem('https://relay.test/#x')).toBe(URL_COPY.extras);
    expect(urlProblem('https://relay.test', { current: 'https://relay.test' })).toBe(URL_COPY.same);
    expect(urlProblem('https://relay.test/api')).toBeNull();
  });

  it('lets http through only to localhost, and only when asked (the dev chain)', () => {
    expect(urlProblem('http://localhost:8787')).toBe(URL_COPY.https);
    expect(urlProblem('http://localhost:8787', { allowLocalHttp: true })).toBeNull();
    expect(urlProblem('http://127.0.0.1:8787', { allowLocalHttp: true })).toBeNull();
    expect(urlProblem('http://relay.test', { allowLocalHttp: true })).toBe(URL_COPY.https);
  });

  it('warns, without blocking, when another relayer lists the same host', () => {
    const others = [{ address: addr(1), host: 'relay.test' }];
    expect(hostTaken('https://RELAY.test/x', others, null)).toBe(true);
    expect(hostTaken('https://relay.test', others, addr(1))).toBe(false);
    expect(hostTaken('https://other.test', others, null)).toBe(false);
  });
});

describe('revert copy', () => {
  const t = (name: string, args: unknown[] = [], reason?: string) =>
    relayerRevertText(name, args, 'TEST', reason);

  it('turns each registry revert into words', () => {
    expect(t('AlreadyRegistered')).toBe(
      'This wallet is already registered. Manage it from the Relayers page.',
    );
    expect(t('NotRegistered')).toBe("This wallet isn't registered as a relayer.");
    expect(t('InvalidUrl')).toBe(
      'The registry refused this URL. Use 1 to 256 characters with no spaces.',
    );
    expect(t('ZeroAmount')).toBe('Enter an amount above zero.');
    expect(t('NothingReceived')).toBe(
      'No tokens arrived. Check the token allowance and your balance.',
    );
    expect(t('InsufficientStake', [2n, 1n])).toBe('That is more than you have staked.');
    expect(t('NothingPending')).toBe('Nothing is waiting to be withdrawn.');
    expect(t('StillLocked', [86_400n])).toMatch(/^Your stake unlocks on .+\.$/);
    expect(t('Reentrancy')).toBe(REGISTRY_FAILED);
    expect(t('OnlyRouter')).toBe(REGISTRY_FAILED);
  });

  it('says the wallet is short of the token for token reverts', () => {
    expect(t('ERC20InsufficientBalance')).toBe("Your wallet doesn't hold enough TEST.");
    expect(t('TokenCallFailed')).toBe("Your wallet doesn't hold enough TEST.");
    expect(t('', [], 'ERC20: transfer amount exceeds balance')).toBe(
      "Your wallet doesn't hold enough TEST.",
    );
  });

  it('names every error the registry declares that a relayer can hit', () => {
    for (const name of [
      'AlreadyRegistered',
      'NotRegistered',
      'InvalidUrl',
      'ZeroAmount',
      'NothingReceived',
      'InsufficientStake',
      'NothingPending',
      'StillLocked',
    ])
      expect(registrySource).toContain(`error ${name}(`);
  });
});

describe('dialog and form warnings', () => {
  const rules = { minStake: 100n * UNIT, unstakeDelay: 7 * DAY, token };

  it('warns when an unstake drops an active relayer under the minimum', () => {
    const w = unstakeWarnings({ staked: 120n * UNIT, pending: 0n }, rules, 30n * UNIT, 0);
    expect(w.drop).toBe(
      "You'll drop under the minimum and stop being offered from the moment this lands.",
    );
    expect(w.restart).toBeNull();
    expect(w.when).toMatch(
      /^You can withdraw it 7 days after this lands, around .+\. Until then you can cancel\.$/,
    );
    expect(
      unstakeWarnings({ staked: 120n * UNIT, pending: 0n }, rules, 20n * UNIT, 0).drop,
    ).toBeNull();
    // Already under the minimum: nothing new to lose.
    expect(
      unstakeWarnings({ staked: 50n * UNIT, pending: 0n }, rules, 10n * UNIT, 0).drop,
    ).toBeNull();
  });

  it('warns that a new request restarts the wait for everything pending', () => {
    const w = unstakeWarnings({ staked: 120n * UNIT, pending: 5n * UNIT }, rules, 1n, 0);
    expect(w.restart).toBe(
      'You already have 5 TEST waiting. A new request restarts the wait for all of it: 7 days again from when this lands.',
    );
  });

  it('hints at what a stake amount means when registering', () => {
    const hint = (amount: bigint, wallet = 1_000n * UNIT) =>
      stakeHint(amount, rules.minStake, wallet, token);
    expect(hint(100n * UNIT)).toEqual({
      text: "You'll be listed as soon as this lands.",
      block: false,
    });
    expect(hint(10n * UNIT).text).toBe(
      "Below the 100 TEST minimum: you'll be registered but not offered until you add more.",
    );
    expect(hint(0n).text).toBe(
      "You can register now and stake later. You won't be offered until you reach the minimum.",
    );
    expect(hint(5n * UNIT, 1n * UNIT)).toEqual({ text: 'Your wallet holds 1 TEST.', block: true });
  });

  it('warns a relayer below the minimum, near it, or off https', () => {
    const live = { rules: { ...rules, router: addr(9), burnBps: 100 } };
    expect(relayerWarnings({ staked: 40n * UNIT, url: '' }, live, true).below).toBe(
      "Your stake is under the 100 TEST minimum, so the app doesn't offer you. Add 60 TEST to be listed again.",
    );
    expect(relayerWarnings({ staked: 105n * UNIT, url: '' }, live, true).headroom).toBe(
      "Each relay burns part of your stake. You're within 10% of the minimum.",
    );
    expect(relayerWarnings({ staked: 110n * UNIT, url: '' }, live, true).headroom).toBeNull();
    const noBurn = { rules: { ...rules, router: null, burnBps: null } };
    expect(relayerWarnings({ staked: 105n * UNIT, url: '' }, noBurn, true).headroom).toBeNull();
    expect(relayerWarnings({ staked: 105n * UNIT, url: '' }, live, false).https).toBe(
      "Your URL isn't https, so the app can't reach you. Change it.",
    );
  });
});

describe('relayer routes and entry points', () => {
  it('maps the list, a relayer, the join page and anything else under /relayers', () => {
    expect(resolveRoute('/relayers')).toEqual({ kind: 'relayers', view: 'list' });
    expect(resolveRoute('/relayers/join')).toEqual({ kind: 'relayers', view: 'join' });
    const lower = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
    expect(resolveRoute(`/relayers/${lower}`)).toEqual({
      kind: 'relayers',
      view: 'relayer',
      address: getAddress(lower),
    });
    expect(resolveRoute('/relayers/0x123')).toEqual({ kind: 'relayers', view: 'missing' });
    expect(resolveRoute('/relayers/abc')).toEqual({ kind: 'relayers', view: 'missing' });
    expect(resolveRoute('/relayersx')).toEqual({ kind: 'notFound' });
  });

  it('points the Protocol menu at the relayers page', () => {
    const protocol = LINK_GROUPS.find((g) => g.title === 'Protocol');
    expect(protocol?.links).toContainEqual({ label: 'Relayers', href: '/relayers' });
  });
});
