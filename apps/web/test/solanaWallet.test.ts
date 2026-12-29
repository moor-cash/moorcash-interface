import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as SolanaWallet from '../src/lib/solanaWallet';
import { announce, settle, wallet } from './solanaWallets';

vi.mock('../src/dev/solanaTestWallet', () => ({ solanaTestWallet: { features: {} } }));

let lib: typeof SolanaWallet;

beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  lib = await import('../src/lib/solanaWallet');
  lib.lookForWallets();
});

describe('the Solana side of the wallet that is connected', () => {
  it('comes along without a prompt once the wallet allows this site', async () => {
    const phantom = wallet('Phantom', 'PhantomSolana', { allowed: true });
    announce(wallet('Solflare', 'SolflareSolana', { allowed: true }), phantom);
    lib.followWallet('Phantom');
    await settle();
    expect(lib.solanaWallet()?.address).toBe('PhantomSolana');
    expect(phantom.connect.mock.calls).toEqual([[{ silent: true }]]);
  });

  it('comes along when the wallet shows up after the other side has connected', async () => {
    lib.followWallet('Trust Wallet');
    announce(wallet('Trust', 'TrustSolana', { allowed: true }));
    await settle();
    expect(lib.solanaWallet()?.address).toBe('TrustSolana');
  });

  it('stays closed until it is asked for when the wallet does not allow this site yet', async () => {
    const phantom = wallet('Phantom', 'PhantomSolana');
    announce(wallet('Solflare', 'SolflareSolana'), phantom);
    lib.followWallet('Phantom');
    await settle();
    expect(lib.solanaWallet()).toBeNull();

    await lib.connectSolana(lib.solanaSideOf('Phantom')!);
    expect(lib.solanaWallet()?.address).toBe('PhantomSolana');
    expect(phantom.connect).toHaveBeenLastCalledWith(undefined);
  });

  it('changes with the wallet on the other side', async () => {
    announce(
      wallet('Phantom', 'PhantomSolana', { allowed: true }),
      wallet('OKX Wallet', 'OkxSolana', { allowed: true }),
    );
    lib.followWallet('Phantom');
    await settle();
    lib.followWallet('OKX Wallet');
    await settle();
    expect(lib.solanaWallet()?.address).toBe('OkxSolana');
    lib.followWallet('Rabby');
    await settle();
    expect(lib.solanaWallet()).toBeNull();
  });

  it('gives way to one picked by hand, also after a reload', async () => {
    const both = () => [
      wallet('Phantom', 'PhantomSolana', { allowed: true }),
      wallet('Solflare', 'SolflareSolana', { allowed: true }),
    ];
    const [phantom, solflare] = both();
    announce(phantom!, solflare!);
    lib.followWallet('Phantom');
    await settle();
    await lib.connectSolana(solflare!.made);
    lib.followWallet('OKX Wallet');
    await settle();
    expect(lib.solanaWallet()?.address).toBe('SolflareSolana');

    vi.resetModules();
    lib = await import('../src/lib/solanaWallet');
    lib.lookForWallets();
    lib.followWallet('Phantom');
    announce(...both());
    await settle();
    expect(lib.solanaWallet()?.address).toBe('SolflareSolana');
  });

  it('is not taken for another whose name has no Latin letters either', async () => {
    announce(
      wallet('口袋钱包', 'PocketSolana', { allowed: true }),
      wallet('Solflare', 'SolflareSolana'),
    );
    lib.followWallet('比特派');
    await settle();
    expect(lib.solanaWallet()).toBeNull();
    expect(lib.solanaSideOf('比特派')).toBeUndefined();
  });

  it('still takes the yes in an open prompt when another wallet loads meanwhile', async () => {
    let approve = () => {};
    const phantom = wallet('Phantom', 'PhantomSolana');
    announce(phantom);
    lib.followWallet('Phantom');
    await settle();
    phantom.connect.mockImplementation(
      () =>
        new Promise((done) => {
          approve = () =>
            done({
              accounts: [{ address: 'PhantomSolana', features: ['solana:signTransaction'] }],
            });
        }),
    );
    const asked = lib.connectSolana(phantom.made);
    announce(wallet('Solflare', 'SolflareSolana', { allowed: true }));
    approve();
    await asked;
    expect(lib.solanaWallet()?.address).toBe('PhantomSolana');
    expect(phantom.connect).toHaveBeenCalledTimes(2);
  });

  it('leaves with the wallet when that disconnects', async () => {
    announce(wallet('Phantom', 'PhantomSolana', { allowed: true }));
    lib.followWallet('Phantom');
    await settle();
    lib.disconnectSolana();
    announce(wallet('Backpack', 'BackpackSolana', { allowed: true }));
    await settle();
    expect(lib.solanaWallet()).toBeNull();
    // It asks again next time, as after disconnecting anywhere else.
    lib.followWallet('Phantom');
    await settle();
    expect(lib.solanaWallet()).toBeNull();
  });

  it('keeps an answer that comes late from replacing a newer choice', async () => {
    let answer = () => {};
    const slow = wallet('Phantom', 'PhantomSolana');
    slow.connect.mockImplementation(
      () =>
        new Promise((done) => {
          answer = () => done({ accounts: [{ address: 'PhantomSolana', features: [] }] });
        }),
    );
    const solflare = wallet('Solflare', 'SolflareSolana');
    announce(slow, solflare);
    lib.followWallet('Phantom');
    await lib.connectSolana(solflare.made);
    answer();
    await settle();
    expect(lib.solanaWallet()?.address).toBe('SolflareSolana');
  });
});

it('asks the wallet once for all the transactions of one action', async () => {
  const phantom = wallet('Phantom', 'PhantomSolana');
  const signTransaction = vi.fn((...asked: { transaction: Uint8Array }[]) =>
    Promise.resolve(asked.map(({ transaction }) => ({ signedTransaction: transaction }))),
  );
  phantom.made.features['solana:signTransaction'] = { signTransaction };
  announce(phantom);
  await lib.connectSolana(lib.solanaSideOf('Phantom')!);
  const all = [Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of(3)];
  expect(await lib.solanaWallet()!.sign(all)).toEqual(all);
  expect(signTransaction).toHaveBeenCalledOnce();

  signTransaction.mockResolvedValueOnce([{ signedTransaction: all[0]! }]);
  await expect(lib.solanaWallet()!.sign(all)).rejects.toThrow('returned no signature');
});
