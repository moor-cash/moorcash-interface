import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAddress, type Address } from 'viem';

import App from '../src/App';
import { SessionProvider } from '../src/lib/session';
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
    expect(screen.getByRole('tab', { name: 'Active' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search relayers' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort relayers: Most stake' })).toBeInTheDocument();
    expect(screen.getByText('No relayers registered yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Run an agent/ })).toHaveAttribute(
      'href',
      '/relayers/join',
    );
    expect(
      screen.getByText(/anyone can run a Relayer Agent on the same terms/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Spend your funds or change the amount or recipient/),
    ).toBeInTheDocument();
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
    // No count beside the filter and nothing but dashes in the summary.
    expect(screen.getByRole('tab', { name: 'All' }).textContent).toBe('All');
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
  const says = (body: object) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(body)))),
    );
  const health = (ready: boolean) => ({
    chains: [{ chainId: 4663, fee: '58000000000000', ready }],
  });
  const showList = () => render(<RelayerList live={null} account={null} first={first} />);
  const working = () => document.querySelector('.rl-tile__value')!.textContent;

  it('is listed with the fee it asks and whether it is sending, and no example beside it', async () => {
    says(health(true));
    showList();
    const row = await screen.findByRole('link', {
      name: 'relay.test, run by Moor, Online, fee 0.000058 ETH',
    });
    expect(row).toHaveAttribute('href', `/relayers/${A}`);
    expect(within(row).getByText('Run by Moor')).toBeInTheDocument();
    expect(await screen.findByText('1')).toBeInTheDocument();
    expect(document.querySelector('.rl-row--example')).toBeNull();
    expect(screen.queryByText('No relayers registered yet')).toBeNull();
  });

  it('is not counted as active while it cannot send', async () => {
    says(health(false));
    showList();
    expect(await screen.findByText('Not sending')).toBeInTheDocument();
    expect(await screen.findByText('0')).toBeInTheDocument();
  });

  it('shows no fee and no count when it does not answer', async () => {
    showList();
    const row = await screen.findByRole('link', { name: 'relay.test, run by Moor, No answer' });
    expect(within(row).getByText('—')).toBeInTheDocument();
    expect(working()).toBe('—');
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
        staked: 300n * UNIT,
        pending: 0n,
        unlockAt: 0,
        index: 0,
      },
      {
        address: B,
        url: 'https://beta.test',
        staked: 100n * UNIT,
        pending: 0n,
        unlockAt: 0,
        index: 1,
      },
      {
        address: C,
        url: 'http://gamma.test',
        staked: 10n * UNIT,
        pending: 90n * UNIT,
        unlockAt: now + 3 * DAY,
        index: 2,
      },
    ],
    minStake,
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
    staked: 100n * UNIT,
    pending: 5n * UNIT,
    unlockAt: now + 2 * DAY,
    wallet: 50n * UNIT,
    allowance: 0n,
  };
  return { live, account };
}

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

  it('shows the summary, active relayers by stake, and the share caveat', () => {
    const { live } = fixture();
    const { container } = render(<RelayerList live={live} account={null} />);
    const summary = within(container.querySelector<HTMLElement>('.rl-summary')!);
    expect(summary.getByText('of 3 registered')).toBeInTheDocument();
    expect(summary.getByText('400 TEST')).toBeInTheDocument();
    expect(summary.getByText('100 TEST')).toBeInTheDocument();
    expect(summary.getByText('7 days')).toBeInTheDocument();
    // No burn tile without a router, and no last-relay column without the relay log.
    expect(screen.queryByText('Burn per relay')).toBeNull();
    expect(screen.queryByText('Last relay')).toBeNull();
    const rows = screen.getAllByRole('link', { name: /TEST staked$/ });
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      'alpha.test, Active, 300 TEST staked',
      'beta.test, Active, 100 TEST staked',
    ]);
    expect(rows[0]).toHaveAttribute('href', `/relayers/${A}`);
    expect(screen.getByText('75% of active stake')).toBeInTheDocument();
    expect(screen.getByText(/A relayer outside that range isn’t picked first/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Run an agent/ })).toHaveAttribute(
      'href',
      '/relayers/join',
    );
  });

  it('shows every registered relayer under All, with its flags, and searches them', async () => {
    const { live } = fixture();
    render(<RelayerList live={live} account={null} />);
    fireEvent.click(screen.getByRole('tab', { name: /All/ }));
    const gamma = await screen.findByRole('link', {
      name: 'gamma.test, Unstaking, 10 TEST staked',
    });
    expect(within(gamma).getByText('Not https')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search relayers' }), {
      target: { value: 'nothing-matches' },
    });
    expect(await screen.findByText(/No relayers match\./)).toBeInTheDocument();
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
    // The example sits above the empty list but is counted nowhere: both filters and the summary say 0.
    expect(screen.getByRole('link', { name: /^Example relayer/ })).toHaveAttribute(
      'href',
      '/relayers/example',
    );
    expect(screen.getByRole('tab', { name: 'Active 0' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All 0' })).toBeInTheDocument();
    expect(screen.getByText('of 0 registered')).toBeInTheDocument();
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

  it('shows stake, share, its own fee claim and what it can’t do', async () => {
    const { live } = fixture();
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
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(probe).toHaveBeenCalledWith('https://alpha.test');
    expect(
      await screen.findByText(/Read from the relayer’s own server just now/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your relayer')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Use this relayer' })).toBeInTheDocument();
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
