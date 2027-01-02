import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAddress, type Address } from 'viem';

import App from '../src/App';
import { SessionProvider } from '../src/lib/session';
import { setStakedRelayers } from '../src/lib/market';
import { refreshPrices } from '../src/lib/prices';
import { toRows, type LiveRegistry, type RelayerAccount } from '../src/lib/relayers';
import type { FeeDoc } from '../src/lib/registry';
import { FirstRelayerDetail } from '../src/relayers/FirstRelayer';
import { RelayerDetail } from '../src/relayers/RelayerDetail';
import { RelayerList } from '../src/relayers/RelayerList';
import { StakeDialog } from '../src/relayers/StakeDialog';
import type { RelayerActions } from '../src/relayers/useRelayers';

// Everything below the App tests is a made-up fixture, fed straight into the components; the real pages only ever
// show what they read from the registry onchain.
const REGISTRY = getAddress('0x1000000000000000000000000000000000000001');
const TOKEN = getAddress('0x2000000000000000000000000000000000000002');
const A = getAddress('0xa000000000000000000000000000000000000001');
const B = getAddress('0xb000000000000000000000000000000000000002');
const C = getAddress('0xc000000000000000000000000000000000000003');
const UNIT = 10n ** 18n;
const DAY = 86_400;
const now = Math.floor(Date.now() / 1000);

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
  Object.defineProperty(document, 'fonts', {
    value: { ready: Promise.resolve() },
    configurable: true,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('relayer pages before the registry exists', () => {
  it('shows the real layout with a status line, dashes for every figure and no relayer', async () => {
    window.history.replaceState(null, '', '/relayers');
    render(<App />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Relayer Agent' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/The relayer registry isn’t deployed yet, so private transactions/),
    ).toBeInTheDocument();
    const summary = document.querySelector('.rl-summary') as HTMLElement;
    expect(within(summary).getAllByText('—')).toHaveLength(4);
    expect(summary.textContent).not.toMatch(/\d/);
    expect(screen.getByRole('searchbox', { name: 'Search relayers' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort relayers: Random order' })).toBeInTheDocument();
    expect(screen.getByText('No relayers registered yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Run an agent/ })).toHaveAttribute(
      'href',
      '/relayers/join',
    );
    // Nobody can join yet, so the page doesn't say that anyone can.
    expect(screen.getByText(/Each works on the same terms/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/anyone can run/i);
    expect(screen.queryByText(/What a relayer can and can’t do/)).toBeNull();
    expect(screen.getByRole('link', { name: /Read how relayers work/ })).toHaveAttribute(
      'href',
      '/docs/relayers',
    );
    expect(document.title).toBe('Relayer Agent');
  });

  it('sets the example apart: badged, linked to its own page, counted nowhere', async () => {
    window.history.replaceState(null, '', '/relayers');
    render(<App />);
    const example = await screen.findByRole('link', { name: /^Example relayer relayer\.example/ });
    expect(example).toHaveAttribute('href', '/relayers/example');
    expect(within(example).getByText('Example')).toBeInTheDocument();
    expect(document.querySelectorAll('.rl-rows .rl-row')).toHaveLength(0);
    // Nothing but dashes in the summary.
    expect(document.querySelector('.rl-summary')!.textContent).not.toMatch(/25,000|STAKE/);
  });

  it('tells a relayer link it has nothing to look up yet', async () => {
    window.history.replaceState(null, '', `/relayers/${A}`);
    render(<App />);
    expect(
      await screen.findByText(/can’t be looked up until the registry is live/),
    ).toBeInTheDocument();
    expect(screen.getByText(/The relayer registry isn’t deployed yet/)).toBeInTheDocument();
  });

  it('shows the whole join flow and explains at the last step that nothing can be sent', async () => {
    window.history.replaceState(null, '', '/relayers/join');
    render(<App />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Run a Relayer Agent' }),
    ).toBeInTheDocument();
    expect(document.title).toBe('Run a Relayer Agent');
    expect(screen.getByRole('heading', { name: 'Before you register' })).toBeInTheDocument();
    expect(screen.getAllByText('Not set yet')).toHaveLength(3);
    const url = screen.getByRole('textbox', { name: /URL/ });
    fireEvent.change(url, { target: { value: 'http://relay.test' } });
    expect(
      await screen.findByText('Use an https:// address.', { exact: false }),
    ).toBeInTheDocument();
    fireEvent.change(url, { target: { value: 'https://relay.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    expect(
      await screen.findByText(/Nothing was sent: the registry isn’t deployed yet/),
    ).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('rpc'), expect.anything());
  });
});

describe("Moor's own relayer before the registry exists", () => {
  const first = { address: A.toLowerCase(), url: 'https://relay.test' };
  const ETH_PRICE = { coins: { 'coingecko:ethereum': { price: 3000 } } };
  /** The relayer's /health answer, or none at all, with ETH at $3,000. */
  const says = async (body: object | null) => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const answer = url.startsWith('https://coins.llama.fi') ? ETH_PRICE : body;
        return answer
          ? Promise.resolve(new Response(JSON.stringify(answer)))
          : Promise.reject(new TypeError('Failed to fetch'));
      }),
    );
    await refreshPrices();
  };
  const health = (ready: boolean, relayer: string = A) => ({
    relayer,
    chains: [{ chainId: 4663, fee: '58000000000000', ready }],
  });
  const showList = () => render(<RelayerList live={null} account={null} first={first} />);

  it('is listed with its fee in dollars and whether it is sending, and no example beside it', async () => {
    await says(health(true));
    showList();
    const row = await screen.findByRole('link', {
      name: 'relay.test, run by Moor, verified, Online, fee $0.17',
    });
    expect(row).toHaveAttribute('href', `/relayers/${A}`);
    expect(within(row).getByText('Run by Moor')).toBeInTheDocument();
    expect(screen.queryByText(/Robinhood/)).toBeNull();
    expect(document.querySelector('.rl-row--example')).toBeNull();
    expect(screen.queryByText('No relayers registered yet')).toBeNull();
  });

  it('is not verified when its server answers for another address', async () => {
    await says(health(true, B));
    showList();
    const row = await screen.findByRole('link', {
      name: 'relay.test, run by Moor, Online, fee $0.17',
    });
    expect(row.querySelector('.rl-row__verified')).toHaveTextContent('—');
  });

  it('says so while it cannot send', async () => {
    await says(health(false));
    showList();
    expect(await screen.findByText('Not sending')).toBeInTheDocument();
  });

  it('shows what the app pays, not the lower fee it asks for itself', async () => {
    setStakedRelayers(
      [
        {
          address: first.address,
          short: '',
          url: first.url,
          host: 'relay.test',
          staked: 0n,
          fees: { robinhood: { ETH: 0.00007 } },
        },
      ],
      ['robinhood'],
    );
    await says(health(true));
    showList();
    expect(await screen.findByText('$0.21')).toBeInTheDocument();
    setStakedRelayers([]);
  });

  it('shows no fee when it does not answer', async () => {
    await says(null);
    showList();
    const row = await screen.findByRole('link', { name: 'relay.test, run by Moor, No answer' });
    expect(row.querySelector('.rl-row__fee')).toHaveTextContent('—');
    expect(row.querySelector('.rl-row__verified')).toHaveTextContent('—');
  });

  it('has a page that says what happens while it is down', async () => {
    render(<FirstRelayerDetail relayer={first} probe={() => Promise.resolve(null)} />);
    expect(screen.getByRole('heading', { level: 1, name: 'relay.test' })).toBeInTheDocument();
    expect(await screen.findByText(/It didn’t answer from this browser/)).toBeInTheDocument();
    expect(
      screen.getByText(/None yet, because there is no registry to stake in/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'How to run one' })).toHaveAttribute(
      'href',
      '/docs/run-a-relayer',
    );
  });
});

describe('the example relayer page', () => {
  it('carries the banner and the Example label, with sample fees marked as such', async () => {
    window.history.replaceState(null, '', '/relayers/example');
    render(<App />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Example relayer' }),
    ).toBeInTheDocument();
    expect(document.title).toBe('Example relayer');
    expect(
      screen.getByText('This is an example, not a real relayer. Nothing here is onchain.'),
    ).toBeInTheDocument();
    expect(screen.getByText('https://relayer.example')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /^Example fee list/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this relayer' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'View on the explorer' })).toBeNull();
  });

  it('walks the owner actions through their steps and sends nothing', async () => {
    window.history.replaceState(null, '', '/relayers/example');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Example relayer' });
    fireEvent.click(screen.getByRole('tab', { name: 'Ready to withdraw' }));
    const requests = vi.mocked(fetch).mock.calls.length;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(await screen.findByRole('button', { name: /^Withdraw/ }));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(screen.getByRole('button', { name: /Nothing sent/ })).toBeDisabled();
      expect(
        screen.getByText('In a live registry this would send the transaction. Nothing was sent.'),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Add stake' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Example')).toBeInTheDocument();
      fireEvent.change(within(dialog).getByPlaceholderText('0'), { target: { value: '10' } });
      fireEvent.click(within(dialog).getByRole('button', { name: /Allow 10 STAKE/ }));
      // The step, then a moment for the button's check before it turns into the next one.
      await act(() => vi.advanceTimersByTimeAsync(1000));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      // The label crossfades, so the old one can still be fading out beside the new.
      fireEvent.click(await within(dialog).findByRole('button', { name: /^Add stake/ }));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(within(dialog).getByText(/Nothing was sent\./)).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
    // No wallet exists in the test, and the walk-through made no request of any kind.
    expect(vi.mocked(fetch).mock.calls.length).toBe(requests);
  });
});

function fixture(moorRun: Address[] = []): { live: LiveRegistry; account: RelayerAccount } {
  const minStake = 100n * UNIT;
  const { rows, totalActiveStake } = toRows(
    [
      {
        address: A,
        url: 'https://alpha.test',
        active: true,
        staked: 300n * UNIT,
        pending: 0n,
        unlockAt: 0,
        index: 0,
      },
      {
        address: B,
        url: 'https://beta.test',
        active: true,
        staked: 100n * UNIT,
        pending: 0n,
        unlockAt: 0,
        index: 1,
      },
      {
        address: C,
        url: 'http://gamma.test',
        active: false,
        staked: 10n * UNIT,
        pending: 90n * UNIT,
        unlockAt: now + 3 * DAY,
        index: 2,
      },
    ],
    () => false,
  );
  const live: LiveRegistry = {
    config: {
      chain: 'robinhood',
      address: REGISTRY,
      multicall: true,
      fromBlock: null,
      pageSize: 1_000n,
      moorRun,
    },
    rules: {
      token: { address: TOKEN, symbol: 'TEST', decimals: 18 },
      minStake,
      keepStake: (minStake * 9n) / 10n,
      unstakeDelay: 7 * DAY,
      router: null,
      burnBps: null,
    },
    relayers: rows,
    total: 3,
    scanned: 3,
    totalActiveStake,
    relays: null,
  };
  const account: RelayerAccount = {
    address: B,
    registered: true,
    url: 'https://beta.test',
    active: true,
    staked: 100n * UNIT,
    pending: 5n * UNIT,
    unlockAt: now + 2 * DAY,
    wallet: 50n * UNIT,
    allowance: 0n,
  };
  return { live, account };
}

/** The fees the app holds for picking a relayer, in ETH by address. */
const offer = (fees: Record<Address, number>) =>
  setStakedRelayers(
    Object.entries(fees).map(([address, fee]) => ({
      address,
      short: '',
      url: '',
      host: '',
      staked: 1n,
      fees: { robinhood: { ETH: fee } },
    })),
    ['robinhood'],
  );

const noActions: RelayerActions = {
  approve: vi.fn(),
  register: vi.fn(),
  stake: vi.fn(),
  setUrl: vi.fn(),
  requestUnstake: vi.fn(),
  cancelUnstake: vi.fn(),
  withdraw: vi.fn(),
};

describe('relayer list, fed a fixture', () => {
  it('takes over from the relayer the build names', () => {
    const { live } = fixture();
    const first = { address: B, url: 'https://relay.test' };
    render(<RelayerList live={live} account={null} first={first} />);
    expect(screen.queryByText('relay.test')).toBeNull();
    expect(screen.getByRole('searchbox', { name: 'Search relayers' })).toBeInTheDocument();
  });

  it('shows the summary, the active relayers in random order, and what the chance means', () => {
    const { live } = fixture();
    offer({ [A]: 0.001, [B]: 0.001 });
    const { container } = render(<RelayerList live={live} account={null} />);
    const summary = within(container.querySelector<HTMLElement>('.rl-summary')!);
    expect(summary.getByText('2 of 3 registered')).toBeInTheDocument();
    expect(summary.getByText('400 TEST')).toBeInTheDocument();
    expect(summary.getByText('100 TEST')).toBeInTheDocument();
    expect(summary.getByText('7 days')).toBeInTheDocument();
    // No burn tile without a router, and no last-relay column without the relay log.
    expect(screen.queryByText('Burn per relay')).toBeNull();
    expect(screen.queryByText('Last relay')).toBeNull();
    const rows = screen.getAllByRole('link', { name: /TEST staked$/ });
    expect(rows.map((r) => r.getAttribute('aria-label')).sort()).toEqual([
      'alpha.test, Active, fee $3.00, 300 TEST staked',
      'beta.test, Active, fee $3.00, 100 TEST staked',
    ]);
    expect(screen.getByRole('link', { name: /^alpha\.test/ })).toHaveAttribute(
      'href',
      `/relayers/${A}`,
    );
    // Three times the stake, and still the same chance.
    for (const row of rows) expect(within(row).getByText('50%')).toBeInTheDocument();
    expect(screen.getByText(/more stake doesn’t raise it/)).toBeInTheDocument();
    setStakedRelayers([]);
    expect(screen.getByRole('link', { name: /Run an agent/ })).toHaveAttribute(
      'href',
      '/relayers/join',
    );
  });

  it('shortens a large stake on screen and keeps the full number for hover and screen readers', () => {
    const { live } = fixture();
    const relayers = live.relayers.map((r) => ({ ...r, staked: 1_254_321n * 10n ** 18n }));
    const { container } = render(
      <RelayerList
        live={{ ...live, relayers, totalActiveStake: 2_508_642n * 10n ** 18n }}
        account={null}
      />,
    );
    const summary = within(container.querySelector<HTMLElement>('.rl-summary')!);
    expect(summary.getByTitle('2,508,642 TEST')).toHaveTextContent('2,508,642 TEST');
    expect(summary.getByTitle('2 of 3 registered')).toBeInTheDocument();
    for (const row of screen.getAllByRole('link', { name: /, 1,254,321 TEST staked$/ }))
      expect(within(row).getByTitle('1,254,321 TEST')).toHaveTextContent('1.25M TEST');
  });

  it('lists active relayers only, with their flags, and searches among them', async () => {
    const { live } = fixture();
    const relayers = live.relayers.map((r) => (r.address === B ? { ...r, https: false } : r));
    render(<RelayerList live={{ ...live, relayers }} account={null} />);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getAllByRole('link', { name: /TEST staked$/ })).toHaveLength(2);
    expect(screen.queryByRole('link', { name: /^gamma\.test/ })).toBeNull();
    const beta = screen.getByRole('link', { name: /^beta\.test/ });
    expect(within(beta).getByText('Not https')).toBeInTheDocument();

    const search = screen.getByRole('searchbox', { name: 'Search relayers' });
    fireEvent.change(search, { target: { value: 'gamma' } });
    expect(await screen.findByText(/No active relayers match\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() =>
      expect(screen.getAllByRole('link', { name: /TEST staked$/ })).toHaveLength(2),
    );
  });

  it('says so when relayers are registered and none of them is active', () => {
    const { live } = fixture();
    const relayers = live.relayers.filter((r) => r.status !== 'active');
    render(
      <RelayerList live={{ ...live, relayers, total: 1, totalActiveStake: 0n }} account={null} />,
    );
    expect(screen.getByText('No active relayers right now')).toBeInTheDocument();
    expect(screen.getByText('0 of 1 registered')).toBeInTheDocument();
    expect(screen.queryByText('No relayers registered yet')).toBeNull();
    expect(screen.queryByRole('link', { name: /^Example relayer/ })).toBeNull();
  });

  it('shows ten relayers a page, and starts over when the order changes', async () => {
    const { live } = fixture();
    const relayers = Array.from({ length: 23 }, (_, i) => {
      const host = `relay-${i}.test`;
      const address: Address = `0x${String(i + 1).padStart(40, '0')}`;
      return { ...live.relayers[0]!, address, host, url: `https://${host}`, index: i };
    });
    // The last one asks the least, and the first names no fee at all.
    setStakedRelayers(
      relayers.slice(1).map((r) => ({
        address: r.address,
        short: '',
        url: r.url,
        host: r.host,
        staked: r.staked,
        fees: { robinhood: { ETH: 0.001 - r.index * 0.00001 } },
      })),
    );
    render(<RelayerList live={{ ...live, relayers, total: 23, scanned: 23 }} account={null} />);
    Element.prototype.scrollIntoView = vi.fn();
    const pages = screen.getByRole('navigation', { name: 'Relayer pages' });
    const hosts = () =>
      screen.getAllByRole('link', { name: /TEST staked$/ }).map((r) => r.ariaLabel!.split(',')[0]);
    expect(hosts()).toHaveLength(10);
    expect(within(pages).getByText('1–10 of 23')).toBeInTheDocument();

    fireEvent.click(within(pages).getByRole('button', { name: 'Page 3' }));
    expect(within(pages).getByText('21–23 of 23')).toBeInTheDocument();
    await waitFor(() => expect(hosts()).toHaveLength(3));

    fireEvent.click(screen.getByRole('button', { name: /Sort relayers/ }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Lowest fee' }));
    expect(within(pages).getByText('1–10 of 23')).toBeInTheDocument();
    await waitFor(() => expect(hosts()[0]).toBe('relay-22.test'));
    fireEvent.click(within(pages).getByRole('button', { name: 'Page 3' }));
    await waitFor(() => expect(hosts().at(-1)).toBe('relay-0.test'));
    setStakedRelayers([]);
  });

  it('says so when the registry is live but empty', () => {
    const { live } = fixture();
    render(
      <RelayerList
        live={{ ...live, relayers: [], total: 0, scanned: 0, totalActiveStake: 0n }}
        account={null}
      />,
    );
    expect(screen.getByText('No relayers registered yet')).toBeInTheDocument();
    expect(screen.getByText(/The first relayers to stake show up here/)).toBeInTheDocument();
    // The example sits above the empty list but is counted nowhere: the summary says 0.
    expect(screen.getByRole('link', { name: /^Example relayer/ })).toHaveAttribute(
      'href',
      '/relayers/example',
    );
    expect(screen.getByText('0 of 0 registered')).toBeInTheDocument();
  });

  it('links a registered wallet to its own page instead of the join page', () => {
    const { live, account } = fixture();
    render(<RelayerList live={live} account={account} />);
    expect(screen.getByRole('link', { name: /Your relayer/ })).toHaveAttribute(
      'href',
      `/relayers/${B}`,
    );
    expect(screen.getByRole('link', { name: /Manage/ })).toBeInTheDocument();
  });
});

describe('relayer detail, fed a fixture', () => {
  const doc: FeeDoc = { '1': {} };

  it('shows its stake, its chance and its own fee claim', async () => {
    const { live } = fixture();
    offer({ [A]: 0.001, [B]: 0.002 });
    const probe = vi.fn(() => Promise.resolve(doc));
    render(
      <SessionProvider>
        <RelayerDetail
          live={live}
          row={live.relayers[0]!}
          account={null}
          actions={null}
          probe={probe}
        />
      </SessionProvider>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'alpha.test' })).toBeInTheDocument();
    expect(screen.getByText('https://alpha.test')).toBeInTheDocument();
    expect(screen.getByText('Registered #1')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(probe).toHaveBeenCalledWith('https://alpha.test');
    expect(
      await screen.findByText(/Read from the relayer’s own server just now/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your relayer')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Use this relayer' })).toBeInTheDocument();
    setStakedRelayers([]);
  });

  it('says when its fee list doesn’t answer, and offers no pin', async () => {
    const { live } = fixture();
    render(
      <SessionProvider>
        <RelayerDetail
          live={live}
          row={live.relayers[2]!}
          account={null}
          actions={null}
          probe={() => Promise.resolve(null)}
        />
      </SessionProvider>,
    );
    expect(
      await screen.findByText(/Its fee list didn’t answer from this browser/),
    ).toBeInTheDocument();
    expect(screen.getByText('Not active, so never picked')).toBeInTheDocument();
    expect(screen.getByText('Below minimum by')).toBeInTheDocument();
    expect(screen.getByText(/Unlocks in 3 days|Unlocks in 2 days 23 hours/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this relayer' })).toBeNull();
  });

  it('gives the owner its panel, with the unstake countdown and cancel', () => {
    const { live, account } = fixture();
    render(
      <SessionProvider>
        <RelayerDetail
          live={live}
          row={live.relayers[1]!}
          account={account}
          actions={noActions}
          probe={() => Promise.resolve(null)}
        />
      </SessionProvider>,
    );
    const panel = screen.getByRole('heading', { name: 'Your relayer' }).closest('section')!;
    expect(within(panel).getByText('Unstaking 5 TEST')).toBeInTheDocument();
    expect(within(panel).getByText(/^Unlocks in /)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Cancel unstake' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^Withdraw/ })).toBeNull();
    expect(within(panel).getByRole('button', { name: 'Add stake' })).toBeInTheDocument();
  });

  it('offers withdraw once the wait is over', () => {
    const { live, account } = fixture();
    render(
      <SessionProvider>
        <RelayerDetail
          live={live}
          row={live.relayers[1]!}
          account={{ ...account, unlockAt: now - 60 }}
          actions={noActions}
          probe={() => Promise.resolve(null)}
        />
      </SessionProvider>,
    );
    expect(screen.getByRole('button', { name: 'Withdraw 5 TEST' })).toBeInTheDocument();
    expect(screen.getAllByText('Ready to withdraw').length).toBeGreaterThan(0);
  });
});

describe('relayers Moor runs', () => {
  it('labels a listed relayer in the list and leaves the others plain', () => {
    // Listed in lowercase, to show the match does not depend on the checksum case.
    const { live } = fixture([A.toLowerCase() as Address]);
    render(<RelayerList live={live} account={null} />);
    const alpha = screen.getByRole('link', { name: /^alpha\.test/ });
    const beta = screen.getByRole('link', { name: /^beta\.test/ });
    expect(within(alpha).getByText('Run by Moor')).toBeInTheDocument();
    expect(alpha).toHaveAccessibleName('alpha.test, run by Moor, Active, 300 TEST staked');
    expect(within(beta).queryByText('Run by Moor')).toBeNull();
    expect(beta).toHaveAccessibleName('beta.test, Active, 100 TEST staked');
  });

  it('labels a listed relayer on its own page, and only that one', () => {
    const { live } = fixture([A]);
    const probe = () => Promise.resolve(null);
    const { unmount } = render(
      <SessionProvider>
        <RelayerDetail
          live={live}
          row={live.relayers[0]!}
          account={null}
          actions={null}
          probe={probe}
        />
      </SessionProvider>,
    );
    expect(screen.getByText('Run by Moor')).toBeInTheDocument();
    unmount();
    render(
      <SessionProvider>
        <RelayerDetail
          live={live}
          row={live.relayers[1]!}
          account={null}
          actions={null}
          probe={probe}
        />
      </SessionProvider>,
    );
    expect(screen.queryByText('Run by Moor')).toBeNull();
  });

  it('labels nobody when the chain lists no Moor relayer', () => {
    const { live } = fixture();
    render(<RelayerList live={live} account={null} />);
    expect(screen.queryByText('Run by Moor')).toBeNull();
  });
});

describe('stake dialog, fed a fixture', () => {
  it('warns about dropping under the minimum and the restarted wait, then requests the unstake', async () => {
    const { live, account } = fixture();
    const requestUnstake = vi.fn<RelayerActions['requestUnstake']>((_a, onStage) => {
      onStage('sending');
      return Promise.resolve();
    });
    render(
      <StakeDialog
        open
        onClose={() => {}}
        mode="unstake"
        rules={live.rules}
        account={account}
        actions={{ ...noActions, requestUnstake }}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Unstake' });
    expect(
      within(dialog).getByText(
        'You already have 5 TEST waiting. A new request restarts the wait for all of it: 7 days again from when this lands.',
      ),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '1' } });
    expect(
      await within(dialog).findByText(
        'You’ll drop under the minimum and stop being offered from the moment this lands.',
      ),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Request unstake' }));
      await Promise.resolve();
    });
    expect(requestUnstake).toHaveBeenCalledWith(UNIT, expect.any(Function));
    expect(await within(dialog).findByRole('button', { name: 'Requested' })).toBeDisabled();
  });

  it('asks to allow the token before adding stake', async () => {
    const { live, account } = fixture();
    render(
      <StakeDialog
        open
        onClose={() => {}}
        mode="stake"
        rules={live.rules}
        account={account}
        actions={noActions}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Add stake' });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '20' } });
    expect(within(dialog).getByRole('button', { name: 'Allow 20 TEST' })).toBeEnabled();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '60' } });
    expect(
      await within(dialog).findByText('That is more than your wallet holds.'),
    ).toBeInTheDocument();
  });
});
