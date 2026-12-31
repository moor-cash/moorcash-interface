import {
  deriveShieldedKeys,
  encodeAddress,
  evmChain,
  newPaymentAddress,
  signUsername,
  solanaChain,
  usernameTag,
  type PaidName,
  type UsernameStatement,
} from '@moor/shielded';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';
import type * as Names from '../src/lib/usernames';

const wallet = (seed: number, chainId = 4663) => {
  const keys = deriveShieldedKeys(new Uint8Array(64).fill(seed), evmChain(chainId));
  const address = encodeAddress(newPaymentAddress(keys, new Uint8Array(11)));
  return {
    chain: chainId === 4663 ? ('robinhood' as const) : ('base' as const),
    mainAddress: address,
    signUsername: (statement: UsernameStatement) => signUsername(keys, address, statement),
    confirmKeys: () => Promise.resolve(),
  };
};
type Wallet = ReturnType<typeof wallet>;
const [me, linh, thief] = [wallet(1), wallet(2), wallet(3)];
const entry = (name: string, on: Wallet, by = on) => [
  name,
  usernameTag(on.mainAddress),
  signUsernameBy(name, by),
];
const signUsernameBy = (name: string, by: Wallet) => by.signUsername({ action: 'claim', name });

/** The server of one test: its lists, and what it was asked. */
let listed: Record<number, unknown[]>;
let asked: { url: string; body: Record<string, unknown> | null }[];
let refuse: Record<string, string>;
let down: boolean;

const session = {
  connected: true,
  chain: 'robinhood',
  walletShort: '0x70…79C8',
  payer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  moorAddress: me.mainAddress,
  privateBalance: { USDG: 100, ETH: 100 },
  localPool: null as object | null,
  openPools: [] as object[],
  paidNames: {} as Partial<Record<string, PaidName[]>>,
  keepPaidName: vi.fn(),
};
vi.mock('../src/lib/session', async (original) => {
  const actual = await original<typeof Session>();
  return { ...actual, useSession: () => ({ ...actual.useSession(), ...session }) };
});
vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => true,
}));

const pool = (of: Wallet, sent: { to: string; time: number | null }[] = []) => ({
  ...of,
  sent: () => sent,
  spendable: () => 100,
  loadProver: () => undefined,
  proveAhead: () => undefined,
  dropAhead: () => undefined,
  planSend: () => ({ merges: 0, notes: 1, ownFee: null, mixesLabels: false }),
});

let names: typeof Names;
// Loading the app's modules for the first time can take longer than one test is given.
beforeAll(async () => {
  await import('../src/lib/session');
  await import('../src/swap/PrivatePanel');
}, 30_000);
beforeEach(async () => {
  listed = { 4663: [], 8453: [] };
  asked = [];
  refuse = {};
  down = false;
  const mine = pool(me);
  Object.assign(session, {
    localPool: mine,
    openPools: [mine],
    paidNames: {},
    keepPaidName: vi.fn(),
  });
  vi.resetModules();
  vi.stubEnv('VITE_MOOR_NAMES_URL', 'https://names.test/');
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith('https://names.test/')) return Promise.reject(new Error('offline'));
      const { pathname } = new URL(url);
      asked.push({
        url,
        body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null,
      });
      if (down) return Promise.reject(new Error('offline'));
      const error = refuse[pathname];
      if (error) return Promise.resolve(Response.json({ error }, { status: 409 }));
      const chain = /names\/(\d+)$/.exec(pathname)?.[1];
      if (chain)
        return Promise.resolve(
          Response.json({ names: listed[Number(chain)], more: false, open: true, work: 4 }),
        );
      return Promise.resolve(Response.json({ free: true }));
    }),
  );
  names = await import('../src/lib/usernames');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe('a Moor address on Solana', () => {
  it('has its own username, and is not taken for one on a chain with the same number', async () => {
    const { addressKind, nameOf } = await import('../src/lib/usernameCheck');
    const here = solanaChain(104);
    const keys = deriveShieldedKeys(new Uint8Array(64).fill(4), here);
    const address = encodeAddress(newPaymentAddress(keys, new Uint8Array(11)));
    const record = {
      name: 'linh.tran',
      tag: usernameTag(address),
      signature: signUsername(keys, address, { action: 'claim', name: 'linh.tran' }),
    };
    expect(addressKind(address, here)).toBe('here');
    expect(addressKind(address, evmChain(104))).toBe('elsewhere');
    expect(nameOf([record], address, here)).toBe('linh.tran');
  });
});

// A button's old label is still fading out beside the new one, so names are matched from the end.
async function send(address: string) {
  const { SessionProvider } = await import('../src/lib/session');
  const { PrivateSend } = await import('../src/swap/PrivatePanel');
  const view = render(
    <SessionProvider>
      <PrivateSend />
    </SessionProvider>,
  );
  const type = (name: string, value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
  type('Send amount', '5');
  type('To', address);
  return { ...view, type };
}
const shown = (text: string | RegExp) =>
  waitFor(() =>
    expect(document.querySelector('.xfer-hint__text')?.textContent ?? '').toMatch(text),
  );

describe('the wallet button in the header', () => {
  const button = async (status: object) => {
    const { StatusCtx } = await import('../src/lib/session');
    const { Header } = await import('../src/components/Header');
    const noop = () => {};
    render(
      <StatusCtx.Provider
        value={{
          connected: true,
          walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
          walletShort: '0x70…79C8',
          unlocked: true,
          deposits: null,
          moorAddress: me.mainAddress,
          chain: 'robinhood',
          switchingTo: null,
          connectError: '',
          hideBalances: false,
          newMoney: false,
          ...status,
        }}
      >
        <Header
          connected
          page="swap"
          tab="swap"
          openTab={noop}
          showPage={noop}
          onPanel={noop}
          onWallet={noop}
          onConnect={noop}
        />
      </StatusCtx.Provider>,
    );
    return screen.getByRole('button', { name: /^Wallet 0x70…79C8/ });
  };

  it('shows the username in place of the address once there is one', async () => {
    listed[4663] = [entry('linh.tran', me)];
    const wallet = await button({});
    await waitFor(() => expect(wallet).toHaveTextContent('@linh.tran'));
    expect(wallet).not.toHaveTextContent('0x70');
    expect(wallet).toHaveAccessibleName('Wallet 0x70…79C8 @linh.tran');
  });

  it('keeps the address without a username, and asks for nothing while locked', async () => {
    listed[4663] = [entry('linh.tran', me)];
    const wallet = await button({ unlocked: false, moorAddress: '' });
    expect(wallet).toHaveTextContent('0x70…79C8');
    expect(asked).toHaveLength(0);
  });
});

describe('who an address belongs to, in Send', () => {
  const sendingTo = () => document.querySelector('.sending-to')?.textContent ?? '';

  it('says so under the field, which keeps the address', async () => {
    listed[4663] = [entry('linh.tran', linh)];
    await send(linh.mainAddress);
    await waitFor(() => expect(sendingTo()).toBe('You’re sending to @linh.tran'));
    expect(document.querySelector('.addr__short')).toHaveTextContent(linh.mainAddress.slice(-4));
    expect(document.querySelector('.addr__short')).not.toHaveTextContent('@');
    expect(document.querySelector('.payout')).toHaveTextContent(/^@linh\.tran will receive/);
    expect(screen.getByRole('button', { name: /Send( privately)?$/ })).toBeEnabled();
  });

  it('never tells the server which address it is about', async () => {
    listed[4663] = [entry('linh.tran', linh)];
    await send(linh.mainAddress);
    await waitFor(() => expect(sendingTo()).toContain('@linh.tran'));
    expect(asked.map((a) => a.url)).toEqual(['https://names.test/v1/names/4663?page=0']);
  });

  it('says nothing about an address without one', async () => {
    await send(linh.mainAddress);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Send( privately)?$/ })).toBeEnabled(),
    );
    expect(sendingTo()).toBe('');
    expect(document.querySelector('.xfer-hint__text')).toBeNull();
    expect(document.querySelector('.payout')).toHaveTextContent(/^moor1…\w{4} will receive/);
  });

  it('ignores a name the address did not sign', async () => {
    listed[4663] = [entry('linh.tran', thief, linh)];
    await send(thief.mainAddress);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Send( privately)?$/ })).toBeEnabled(),
    );
    expect(screen.queryByText(/linh\.tran/)).toBeNull();
  });

  it('says when the list could not be read, and still lets the payment go', async () => {
    down = true;
    await send(linh.mainAddress);
    await shown('Usernames are unavailable right now.');
    expect(screen.getByRole('button', { name: /Send( privately)?$/ })).toBeEnabled();
  });

  it('stops a name paid before at another address until the person confirms', async () => {
    listed[4663] = [entry('linh.tran', thief)];
    const time = Date.UTC(2026, 11, 25, 9) / 1000;
    session.paidNames = { robinhood: [{ address: linh.mainAddress, name: 'linhtran', time }] };
    await send(thief.mainAddress);
    await shown(/Not the address you paid on Dec 25.* Ask them first\./);
    expect(screen.getByRole('button', { name: /Check who gets it first$/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /I asked them/ }));
    expect(screen.getByRole('button', { name: /Send( privately)?$/ })).toBeEnabled();
  });

  it('catches a mistyped address, and one for another network', async () => {
    const { type } = await send(`${linh.mainAddress.slice(0, -1)}q`);
    await shown('This address has a mistake in it.');
    expect(screen.getByRole('button', { name: /Check the Moor address$/ })).toBeDisabled();
    type('To', wallet(2, 8453).mainAddress);
    await shown('This address is for another network, not Robinhood');
    expect(screen.getByRole('button', { name: /Check the Moor address$/ })).toBeDisabled();
  });

  it('does not decide by a list read hours ago', async () => {
    await names.readNames('robinhood');
    listed[4663] = [entry('linh.tran', linh)];
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    await send(linh.mainAddress);
    expect(screen.getByRole('button', { name: /Checking the address…$/ })).toBeDisabled();
    await waitFor(() => expect(sendingTo()).toContain('@linh.tran'));
    vi.useRealTimers();
  });

  it('is not there at all without a server', async () => {
    vi.stubEnv('VITE_MOOR_NAMES_URL', '');
    await send(linh.mainAddress);
    await shown('Private. Who got it and how much stay hidden.');
    expect(asked).toEqual([]);
  });
});

async function settings() {
  const { SessionProvider } = await import('../src/lib/session');
  const { UsernameSetting } = await import('../src/components/UsernameSetting');
  return render(
    <SessionProvider>
      <UsernameSetting />
    </SessionProvider>,
  );
}

describe('after a payment', () => {
  it('keeps the name the address had', async () => {
    localStorage.setItem('moor.settings', JSON.stringify({ relay: 'self' }));
    listed[4663] = [entry('linh.tran', linh)];
    const engine = {
      ...pool(me),
      send: vi.fn(() => Promise.resolve({ txHash: '0x1', relayer: null, received: 5 })),
      receipt: () => Promise.resolve(null),
      head: () => Promise.resolve(1),
      hasScanned: () => true,
      isSettling: () => false,
      isCounted: () => true,
    };
    session.localPool = engine;
    await send(linh.mainAddress);
    await screen.findByText('@linh.tran', { selector: '.sending-to b' });
    fireEvent.click(screen.getByRole('button', { name: /Send$/ }));
    await waitFor(() =>
      expect(session.keepPaidName).toHaveBeenCalledWith(engine, linh.mainAddress, 'linh.tran'),
    );
    // The payment goes to the address, whatever the name says.
    expect((engine.send.mock.calls as unknown[][])[0]![0]).toBe(linh.mainAddress);
  });
});

describe('Send to a Moor address in Swap', () => {
  async function fanout(address: string) {
    const { SessionProvider } = await import('../src/lib/session');
    const { Fanout } = await import('../src/swap/PrivatePanel');
    const { moorAddressCheck } = await import('../src/lib/localAction');
    const onChecked = vi.fn();
    render(
      <SessionProvider>
        <Fanout
          on
          onToggle={() => undefined}
          to="ETH"
          recipients={[{ address, amount: '1' }]}
          setRecipients={() => undefined}
          placeholder="moor1…"
          isValid={moorAddressCheck('robinhood')}
          onChecked={onChecked}
          sum={null}
        />
      </SessionProvider>,
    );
    return onChecked;
  }

  it('shows the name in the field and passes it on', async () => {
    listed[4663] = [entry('linh.tran', linh)];
    const onChecked = await fanout(linh.mainAddress);
    await waitFor(() =>
      expect(onChecked).toHaveBeenLastCalledWith(linh.mainAddress, { ok: true, name: 'linh.tran' }),
    );
    expect(document.querySelector('.sending-to')).toHaveTextContent('@linh.tran');
  });

  it('holds the swap back until a doubt about a name is settled', async () => {
    listed[4663] = [entry('linh.tran', thief)];
    session.paidNames = {
      robinhood: [{ address: linh.mainAddress, name: 'linh.tran', time: 1_700_000_000 }],
    };
    const onChecked = await fanout(thief.mainAddress);
    const vouch = await screen.findByRole('checkbox', { name: /I asked them/ });
    // The box is on screen one step before the swap hears about it.
    await waitFor(() =>
      expect(onChecked).toHaveBeenLastCalledWith(thief.mainAddress, {
        ok: false,
        name: 'linh.tran',
      }),
    );
    fireEvent.click(vouch);
    expect(onChecked).toHaveBeenLastCalledWith(thief.mainAddress, { ok: true, name: 'linh.tran' });
  });
});

describe('Username in Settings', () => {
  it('sets a free name, signed by the address itself, and shows it', async () => {
    await settings();
    const field = await screen.findByRole('textbox', { name: 'Username' });
    fireEvent.change(field, { target: { value: '@Linh.Tran' } });
    await screen.findByText('@linh.tran is free.');
    fireEvent.click(screen.getByRole('button', { name: 'Set username' }));
    expect(screen.getByText('You can’t change or remove it later.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Go back' })).toHaveFocus();
    expect(asked.some((a) => a.url.endsWith('/v1/claim'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Set @linh.tran for good' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull());
    expect(screen.getByText('@linh.tran', { selector: 'b' })).toBeVisible();
    // Nothing is left to press: a name is for good.
    expect(screen.queryByRole('button', { name: /username|remove|change/i })).toHaveAccessibleName(
      'Who sees my username?',
    );
    const claim = asked.find((a) => a.url.endsWith('/v1/claim'))!.body!;
    expect(Object.keys(claim).sort()).toEqual(['address', 'name', 'signature', 'work']);
    expect(claim).toMatchObject({ name: 'linh.tran', address: me.mainAddress });
    // Read again from a copy that does not have it yet, the name stays.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await act(() => names.readNames('robinhood'));
    expect(screen.getByText('@linh.tran', { selector: 'b' })).toBeVisible();
    vi.useRealTimers();
  });

  it('says what is wrong with a name before asking anyone', async () => {
    await settings();
    const field = await screen.findByRole('textbox', { name: 'Username' });
    for (const [value, line] of [
      ['li', 'Use 3 to 20 characters.'],
      ['9lives', 'Start with a letter.'],
      ['linh_tran', 'Use letters a to z, numbers and dots.'],
      ['linh..tran', 'Put single dots between characters, not at the end.'],
      ['moor.team', 'This username is reserved.'],
    ] as const) {
      fireEvent.change(field, { target: { value } });
      expect(screen.getByText(line)).toBeVisible();
      expect(screen.getByRole('button', { name: 'Set username' })).toBeDisabled();
    }
    expect(asked.some((a) => a.url.includes('/free/'))).toBe(false);
  });

  it('passes on the server’s reason, and keeps what was typed', async () => {
    refuse['/v1/claim'] = 'taken';
    await settings();
    const field = await screen.findByRole('textbox', { name: 'Username' });
    fireEvent.change(field, { target: { value: 'linh' } });
    await screen.findByText('@linh is free.');
    fireEvent.click(screen.getByRole('button', { name: 'Set username' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set @linh for good' }));
    await screen.findByText('Taken, or too close to one that is.');
    expect(screen.getByRole('textbox', { name: 'Username' })).toHaveValue('linh');
  });

  it('adds the name of another chain with both addresses signing', async () => {
    const base = wallet(1, 8453);
    listed[8453] = [entry('linh.tran', base)];
    session.openPools = [session.localPool!, pool(base)];
    await settings();
    fireEvent.click(await screen.findByRole('button', { name: 'Use @linh.tran here too' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set @linh.tran for good' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull());
    expect(await screen.findByText('@linh.tran', { selector: 'b' })).toBeVisible();
    const claim = asked.find((a) => a.url.endsWith('/v1/claim'))!.body!;
    expect(claim).toMatchObject({ from: base.mainAddress, address: me.mainAddress });
    expect(claim.fromSignature).toEqual(expect.any(String));
  });

  it('asks a locked account to open its balance first', async () => {
    Object.assign(session, { localPool: null, openPools: [] });
    await settings();
    expect(screen.getByRole('button', { name: 'Sign to open' })).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('the name in History', () => {
  const history = async (paidNames: typeof session.paidNames) => {
    const time = Date.UTC(2026, 11, 20) / 1000;
    Object.assign(session, {
      paidNames,
      unlocked: true,
      allActivity: [
        {
          id: 'sent-1',
          chain: 'robinhood',
          scope: 'private',
          kind: 'Send',
          title: 'To moor1',
          amount: '5 USDG',
          status: 'Completed',
          time,
          from: 'private',
          to: linh.mainAddress,
        },
      ],
    });
    const { SessionProvider } = await import('../src/lib/session');
    const { HistoryPanel } = await import('../src/components/Panels');
    render(
      <SessionProvider>
        <HistoryPanel onClose={() => undefined} />
      </SessionProvider>,
    );
    fireEvent.click(screen.getByText('5 USDG'));
    return time;
  };

  it('shows who was paid, over the address', async () => {
    listed[4663] = [entry('new.name', linh)];
    await history({ robinhood: [{ address: linh.mainAddress, name: 'linh.tran', time: 4e9 }] });
    expect(await screen.findByText('@linh.tran')).toBeInTheDocument();
    expect(screen.queryByText('@new.name')).toBeNull();
  });

  it('shows the name of today when this device kept none', async () => {
    listed[4663] = [entry('new.name', linh)];
    await history({});
    expect(await screen.findByText('@new.name')).toBeInTheDocument();
  });

  it('is the one the address had when it was paid', async () => {
    const { nameWhenPaid } = await import('../src/lib/recipient');
    const kept = [
      { address: 'a', name: 'new', time: 200 },
      { address: 'a', name: 'old', time: 100 },
      { address: 'b', name: 'other', time: 50 },
    ];
    expect(nameWhenPaid(kept, 'a', 99)).toBe('old');
    expect(nameWhenPaid(kept, 'a', 150)).toBe('new');
    expect(nameWhenPaid(kept, 'a', 300)).toBe('new');
    expect(nameWhenPaid(kept, 'c', 99)).toBeNull();
  });
});
