import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAddress, type Hex } from 'viem';

import App from '../src/App';
import {
  encodeRules,
  encodeUpgrade,
  type AccountGov,
  type LiveGov,
  type ProposalData,
} from '../src/lib/governance';
import { ProposalDetail } from '../src/vote/ProposalDetail';
import { ProposeFlow } from '../src/vote/ProposeFlow';
import { DEMO_STEP_MS } from '../src/vote/example';
import type { GovActions } from '../src/vote/useGovernance';

// Everything below the App test is a made-up fixture, fed straight into the component; the real page only ever shows
// what it reads from Governance onchain.
const GOV = getAddress('0x1000000000000000000000000000000000000001');
const POOL = getAddress('0x2000000000000000000000000000000000000002');
const OLD_IMPL = getAddress('0x3000000000000000000000000000000000000003');
const NEW_IMPL = getAddress('0x4000000000000000000000000000000000000004');
const ME = getAddress('0xa000000000000000000000000000000000000001');
const OTHER = getAddress('0xb000000000000000000000000000000000000002');
const DAY = 86_400;
const UNIT = 10n ** 18n;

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

describe('vote page before Governance exists', () => {
  it('shows the full page, empty, with one line saying why nothing can be sent yet', async () => {
    window.history.replaceState(null, '', '/vote');
    render(<App />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Governance' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Not live yet')).toBeNull();
    expect(
      screen.getByText(/Voting opens once Governance is deployed with the Moor token/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /How voting works/ })).toHaveAttribute(
      'href',
      '/docs/governance',
    );
    expect(screen.getByRole('button', { name: 'New proposal' })).toBeEnabled();
    expect(screen.getByRole('tablist', { name: 'Filter proposals' })).toBeInTheDocument();
    expect(screen.getByText('No proposals yet')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Your voting power/ })).toBeInTheDocument();
    // The rules are Governance's starting values while there is no contract to read them from.
    const rules = screen.getByRole('region', { name: 'The rules' });
    for (const [k, v] of [
      ['To propose', '0.1% of supply locked'],
      ['Quorum', '10% of supply'],
      ['Voting', '5 days'],
      ['Wait after passing', '7 days'],
      ['Window to run it', '7 days'],
    ] as const) {
      const dt = [...rules.querySelectorAll('dt')].find(
        (d) => d.textContent === k || d.textContent?.startsWith(`${k}\u00a0`),
      );
      expect(dt?.nextElementSibling).toHaveTextContent(v);
    }
    expect(screen.getByText(/even with code that takes funds/)).toBeInTheDocument();
    expect(document.title).toBe('Governance');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('button', { name: 'Governance' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('says why Lock cannot run yet next to the button, and pressing it opens nothing', async () => {
    window.history.replaceState(null, '', '/vote');
    render(<App />);
    const lock = await screen.findByRole('button', { name: 'Lock' });
    expect(lock).toHaveAttribute('aria-disabled', 'true');
    expect(lock).toHaveAccessibleDescription(/Opens once the Moor token is set/);
    fireEvent.click(lock);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the example apart from real proposals: badged, and never counted', async () => {
    window.history.replaceState(null, '', '/vote');
    render(<App />);
    const example = await screen.findByRole('link', { name: /Upgrade the Pool to a new version/ });
    expect(example).toHaveAttribute('href', '/vote/example');
    expect(within(example).getByText('Example')).toBeInTheDocument();
    expect(within(example).getByText('Not a real proposal')).toBeInTheDocument();
    // The real list is still empty, and the example stays out of every filter.
    expect(screen.getByText('No proposals yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Active' }));
    expect(screen.getByText('No proposals yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Upgrade the Pool/ })).toHaveLength(1);
  });

  it('walks through the propose flow, then says the proposal cannot be sent yet', async () => {
    window.history.replaceState(null, '', '/vote/new');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'New proposal' })).toBeInTheDocument();
    expect(screen.getByText(/Voting opens once/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('radio', { name: 'Voting rules' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^Quorum/ }), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Raise quorum' } });
    fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'More votes.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const submit = await screen.findByRole('button', { name: 'Submit proposal' });
    expect(screen.getByText(/can’t be sent until voting opens/)).toBeInTheDocument();
    fireEvent.click(submit);
    expect(await screen.findByText(/Nothing was sent\./)).toBeInTheDocument();
  });

  it('shows a not-found message inside the vote layout for a proposal or a bad id', async () => {
    for (const path of ['/vote/3', '/vote/abc']) {
      window.history.replaceState(null, '', path);
      const { unmount } = render(<App />);
      expect(await screen.findByRole('heading', { name: 'No proposal here' })).toBeInTheDocument();
      unmount();
    }
  });
});

describe('the example proposal', () => {
  it('is labelled as an example everywhere it shows', async () => {
    window.history.replaceState(null, '', '/vote/example');
    render(<App />);
    expect(
      await screen.findByText('This is an example, not a real proposal. Nothing here is onchain.'),
    ).toBeInTheDocument();
    expect(document.title).toBe('Example proposal');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Upgrade the Pool to a new version' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Example proposal · by/)).toBeInTheDocument();
    expect(screen.getByText(/by proposer\.example/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Replace the Pool logic' })).toBeInTheDocument();
    expect(screen.getByText('pool-v2.example')).toBeInTheDocument();
    expect(screen.getByText('ana.example')).toBeInTheDocument();
    // No made-up account shows as an address someone could copy or look up.
    expect(screen.queryByRole('button', { name: /^Copy 0x/ })).toBeNull();
    expect(screen.queryByText(/0x0000/)).toBeNull();
  });

  it('walks through a vote and sends nothing', async () => {
    window.history.replaceState(null, '', '/vote/example');
    render(<App />);
    const fetchMock = vi.mocked(fetch);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Try voting' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Vote on the example' });
    expect(within(dialog).getByText(/Nothing is sent and no wallet opens/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'For' }));
    const send = await within(dialog).findByRole('button', { name: 'Vote for' });
    const before = fetchMock.mock.calls.length;
    vi.useFakeTimers();
    try {
      fireEvent.click(send);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DEMO_STEP_MS * 3);
      });
      // A moment for the button's check to draw in before the summary.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    } finally {
      vi.useRealTimers();
    }
    expect(
      await within(dialog).findByText(/In a live vote this would send your vote: For/),
    ).toHaveTextContent('Nothing was sent.');
    expect(fetchMock.mock.calls.length).toBe(before);
    expect((window as { ethereum?: unknown }).ethereum).toBeUndefined();
  });
});

function fakeActions(over: Partial<GovActions> = {}): GovActions {
  return {
    approve: vi.fn(),
    lock: vi.fn(),
    unlock: vi.fn(),
    vote: vi.fn(),
    execute: vi.fn(),
    propose: vi.fn(),
    ...over,
  };
}

function fixture() {
  const now = Math.floor(Date.now() / 1000);
  const parameters = {
    proposalThresholdBps: 100,
    quorumBps: 1_000,
    votingPeriod: 7 * DAY,
    timelockDelay: 14 * DAY,
  };
  const target = {
    kind: 'pool' as const,
    address: POOL,
    label: 'Pool',
    beacon: false,
    implementation: OLD_IMPL,
  };
  const proposal: ProposalData = {
    id: 7n,
    proposer: OTHER,
    token: GOV,
    // The extra 30 s keeps "3 days 5 hours" true if the clock crosses a second before render.
    voteEnd: now + 3 * DAY + 5 * 3600 + 30,
    executableAt: now + 17 * DAY + 5 * 3600 + 30,
    executed: false,
    quorum: 100n * UNIT,
    forVotes: 40n * UNIT,
    againstVotes: 25n * UNIT,
    chainState: 'active',
    title: 'Fixture proposal title',
    body: 'Fixture body text.',
    targets: [POOL, GOV],
    calldatas: [
      encodeUpgrade(target, NEW_IMPL, null),
      encodeRules({ ...parameters, quorumBps: 1_500 }),
    ] as Hex[],
    textOnly: false,
    createdAt: now - 4 * DAY + 5 * 3600,
    executedTx: null,
    voters: [
      { voter: ME, support: true, votes: 40n * UNIT },
      { voter: OTHER, support: false, votes: 25n * UNIT },
    ],
    comments: [],
  };
  const live: LiveGov = {
    config: { chain: 'robinhood', address: GOV, fromBlock: 0n, pageSize: 1_000n, multicall: true },
    parameters,
    executionWindow: 14 * DAY,
    maxActions: 16,
    token: { address: GOV, symbol: 'TEST', decimals: 18, totalSupply: 1_000n * UNIT },
    proposals: [proposal],
    targets: [target],
    earlierTokens: [],
  };
  const account: AccountGov = {
    address: ME,
    locked: 50n * UNIT,
    wallet: 0n,
    allowance: 0n,
    unlockAt: proposal.voteEnd,
    receipts: new Map([['7', { support: true, votes: 40n * UNIT }]]),
    earlier: [],
  };
  return { live, proposal, account };
}

describe('proposal detail, fed a fixture', () => {
  it('shows the tally, the stages, the calls in plain words and who voted', () => {
    const { live, proposal, account } = fixture();
    render(
      <ProposalDetail
        live={live}
        proposal={proposal}
        account={account}
        connected
        actions={null}
        onConnect={() => {}}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Fixture proposal title' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    // 65 of 100 cast: no quorum yet, but more for than against.
    expect(screen.getByText('65 of 100')).toBeInTheDocument();
    expect(screen.getByText('65% of the quorum reached')).toBeInTheDocument();
    expect(screen.getByText('Yes')).toBeInTheDocument();
    expect(screen.getByText('Voting · 7 days')).toBeInTheDocument();
    expect(screen.getByText('Timelock · 14 days')).toBeInTheDocument();
    expect(screen.getByText('3 days 5 hours left')).toBeInTheDocument();
    expect(screen.getByText('Change 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Replace the Pool logic' })).toBeInTheDocument();
    const rules = screen.getByRole('table');
    expect(within(rules).getByRole('row', { name: /Quorum 10% 15%/ })).toHaveAttribute(
      'data-changed',
    );
    expect(screen.getByText(/even with code that takes funds/)).toBeInTheDocument();
    expect(screen.getByText(/You voted/)).toHaveTextContent('You voted For with 40 TEST.');
    expect(screen.getByRole('tab', { name: /For/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the vote dialog with the earlier vote, and sends the new one', async () => {
    const { live, proposal, account } = fixture();
    const vote = vi.fn<GovActions['vote']>((_id, _support, _comment, onStage) => {
      onStage('sending');
      return Promise.resolve();
    });
    const actions = fakeActions({ vote });
    render(
      <ProposalDetail
        live={live}
        proposal={proposal}
        account={account}
        connected
        actions={actions}
        onConnect={() => {}}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Change vote' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Vote on proposal 7' });
    expect(
      within(dialog).getByText('This replaces your earlier vote (For, 40 TEST).'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Pick For or Against' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Against' }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Vote against' }));
      await Promise.resolve();
    });
    expect(vote).toHaveBeenCalledWith(7n, false, '', expect.any(Function));
    expect(await within(dialog).findByText(/Vote counted: Against/)).toBeInTheDocument();
  });

  it('sends a comment with the vote, counting UTF-8 bytes and stopping past 1000', async () => {
    const { live, proposal, account } = fixture();
    const vote = vi.fn<GovActions['vote']>((_id, _support, _comment, onStage) => {
      onStage('sending');
      return Promise.resolve();
    });
    render(
      <ProposalDetail
        live={live}
        proposal={proposal}
        account={account}
        connected
        actions={fakeActions({ vote })}
        onConnect={() => {}}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Change vote' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Vote on proposal 7' });
    const box = within(dialog).getByRole('textbox', { name: /Comment/ });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'For' }));
    // "ồ" is three bytes in UTF-8: 334 of them pass the limit by two bytes while staying under 1000 characters.
    fireEvent.change(box, { target: { value: 'ồ'.repeat(334) } });
    expect(within(dialog).getByText('1002/1000 bytes')).toHaveAttribute('data-over');
    expect(within(dialog).getByRole('button', { name: 'Shorten your comment' })).toBeDisabled();
    fireEvent.change(box, { target: { value: '  Đồng ý với đề xuất này.  ' } });
    expect(within(dialog).getByText('35/1000 bytes')).not.toHaveAttribute('data-over');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Vote for' }));
      await Promise.resolve();
    });
    expect(vote).toHaveBeenCalledWith(7n, true, 'Đồng ý với đề xuất này.', expect.any(Function));
  });

  it("shows each voter's comments as plain text, newest first, with older ones folded", () => {
    const { live, proposal, account } = fixture();
    const markup =
      '<img src=x onerror="alert(1)"> [docs](https://evil.example) https://evil.example';
    proposal.comments = [
      {
        voter: OTHER,
        text: 'First thought',
        support: true,
        blockNumber: 5n,
        logIndex: 1,
        at: null,
      },
      {
        voter: OTHER,
        text: markup,
        support: false,
        blockNumber: 9n,
        logIndex: 0,
        at: 1_700_000_000,
      },
    ];
    render(
      <ProposalDetail
        live={live}
        proposal={proposal}
        account={account}
        connected
        actions={null}
        onConnect={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: /Against/ }));
    const latest = screen.getByText(markup);
    expect(latest.tagName).toBe('P');
    expect(document.querySelector('.vcomments img')).toBeNull();
    expect(document.querySelector('.vcomments a')).toBeNull();
    expect(latest.parentElement?.querySelector('time')).toHaveAttribute(
      'datetime',
      new Date(1_700_000_000_000).toISOString(),
    );
    const more = screen.getByRole('button', { name: '1 earlier comment' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(screen.getByText('First thought')).toBeInTheDocument();
    expect(screen.getByText('voted For then')).toBeInTheDocument();
  });

  it('shows a text-only proposal as changing nothing, with an optional run', () => {
    const { live, proposal, account } = fixture();
    const now = Math.floor(Date.now() / 1000);
    Object.assign(proposal, {
      targets: [],
      calldatas: [],
      textOnly: true,
      voteEnd: now - 10 * DAY,
      executableAt: now - DAY,
      forVotes: 200n * UNIT,
      againstVotes: 0n,
    });
    const execute = vi.fn<GovActions['execute']>(() => Promise.resolve());
    render(
      <ProposalDetail
        live={live}
        proposal={proposal}
        account={account}
        connected
        actions={fakeActions({ execute })}
        onConnect={() => {}}
      />,
    );
    expect(
      screen.getByText('No onchain changes. This is a text-only proposal.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Change 1 of/)).toBeNull();
    expect(screen.getByText(/^Optional\. This changes nothing onchain/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark as executed' })[0]!);
    expect(execute).toHaveBeenCalledWith(proposal, expect.any(Function));
  });

  it('asks to connect before anything else when no wallet is connected', () => {
    const { live, proposal } = fixture();
    const onConnect = vi.fn();
    render(
      <ProposalDetail
        live={live}
        proposal={proposal}
        account={null}
        connected={false}
        actions={null}
        onConnect={onConnect}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(onConnect).toHaveBeenCalled();
    expect(screen.queryByText('Your vote')).toBeNull();
  });
});

describe('propose flow, fed a fixture', () => {
  it('sends a text-only proposal with no targets and no calldata', async () => {
    const { live, account } = fixture();
    const propose = vi.fn<GovActions['propose']>(() => Promise.resolve(8n));
    render(
      <ProposeFlow
        live={live}
        account={account}
        connected
        actions={fakeActions({ propose })}
        codeCheck={() => Promise.resolve(true)}
        onConnect={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Text only' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    fireEvent.change(await screen.findByRole('textbox', { name: /Title/ }), {
      target: { value: 'Ask the team for a quarterly report' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Text' }), {
      target: { value: 'Holders want a short report every quarter.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(await screen.findByText('No onchain changes')).toBeInTheDocument();
    expect(screen.getByText('Holders want a short report every quarter.')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit proposal' }));
      await Promise.resolve();
    });
    expect(propose).toHaveBeenCalledWith(
      [],
      [],
      '# Ask the team for a quarterly report\n\nHolders want a short report every quarter.',
      expect.any(Function),
    );
  });

  it('lists each contract as a two-line option a phone can read in full', () => {
    const { live, account } = fixture();
    const vault = getAddress('0x5000000000000000000000000000000000000005');
    live.targets = [
      ...live.targets,
      { kind: 'vault', address: vault, label: 'Vault', beacon: true, implementation: null },
    ];
    render(
      <ProposeFlow
        live={live}
        account={account}
        connected
        actions={null}
        codeCheck={() => Promise.resolve(true)}
        onConnect={() => {}}
      />,
    );
    const pool = screen.getByRole('radio', { name: /Pool/ });
    expect(pool).toBeChecked();
    expect(screen.getByText('0x2000…0002 · code 0x3000…0003')).toBeInTheDocument();
    expect(screen.getByText('0x5000…0005 · code unknown')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Vault/ }));
    expect(screen.getByRole('radio', { name: /Vault/ })).toBeChecked();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
