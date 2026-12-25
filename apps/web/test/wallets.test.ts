import { describe, expect, it } from 'vitest';

import type { Eip1193 } from '../src/lib/onchain';
import {
  WALLETS,
  cleanName,
  legacyWallet,
  safeIcon,
  signsAlike,
  walletNamed,
  walletRows,
  type Announced,
} from '../src/lib/wallets';

const provider = (flags: Record<string, unknown> = {}): Eip1193 => ({
  request: () => Promise.resolve(null),
  ...flags,
});

const announce = (rdns: string, p = provider(), name = rdns, icon = ''): Announced => ({
  info: { uuid: `uuid-${rdns}`, name, icon, rdns },
  provider: p,
});

describe('legacyWallet', () => {
  it('prefers a wallet flag over the isMetaMask many wallets also set', () => {
    expect(legacyWallet(provider({ isMetaMask: true, isRabby: true }))).toBe('rabby');
    expect(legacyWallet(provider({ isMetaMask: true, isBraveWallet: true }))).toBe('brave');
    expect(legacyWallet(provider({ isMetaMask: true, isTrust: true }))).toBe('trust');
    expect(legacyWallet(provider({ isMetaMask: true }))).toBe('metamask');
  });

  it('returns null for an unknown wallet', () => {
    expect(legacyWallet(provider())).toBeNull();
  });
});

describe('signsAlike', () => {
  const answering = (a: Announced) => {
    const answer = () =>
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: a }));
    window.addEventListener('eip6963:requestProvider', answer);
    const known = signsAlike(a.provider);
    window.removeEventListener('eip6963:requestProvider', answer);
    return known;
  };

  it('knows the wallets that hold their own key by what they announce', () => {
    for (const rdns of ['io.metamask', 'io.metamask.mobile', 'app.phantom', 'com.brave.wallet'])
      expect(answering(announce(rdns)), rdns).toBe(true);
    for (const rdns of ['io.rabby', 'com.okex.wallet', 'com.binance.wallet', 'org.example'])
      expect(answering(announce(rdns)), rdns).toBe(false);
  });

  it('never takes the word of a wallet that only calls itself MetaMask', () => {
    expect(answering(announce('org.example', provider({ isMetaMask: true })))).toBe(false);
    expect(signsAlike(provider({ isMetaMask: true }))).toBe(false);
    expect(signsAlike(provider({ isMetaMask: true, isPhantom: true }))).toBe(true);
  });
});

describe('safeIcon', () => {
  it('keeps data images only', () => {
    expect(safeIcon('data:image/svg+xml;base64,PHN2Zy8+')).toBe(
      'data:image/svg+xml;base64,PHN2Zy8+',
    );
    expect(safeIcon('data:image/png,abc')).toBe('data:image/png,abc');
    expect(safeIcon('https://example.com/icon.png')).toBeNull();
    expect(safeIcon('data:text/html,<script>')).toBeNull();
    expect(safeIcon('javascript:alert(1)')).toBeNull();
    expect(safeIcon(42)).toBeNull();
  });

  it('drops an oversized icon', () => {
    expect(safeIcon(`data:image/png,${'a'.repeat(200_000)}`)).toBeNull();
  });
});

describe('cleanName', () => {
  it('trims, caps and falls back', () => {
    expect(cleanName('  Frame  ')).toBe('Frame');
    expect(cleanName('x'.repeat(50))).toHaveLength(32);
    expect(cleanName('   ')).toBe('Browser wallet');
    expect(cleanName(undefined)).toBe('Browser wallet');
  });
});

describe('walletNamed', () => {
  it('finds a supported wallet by its name, with or without an announcement', () => {
    expect(walletNamed('Phantom', [])).toEqual({ id: 'phantom', name: 'Phantom', icon: null });
  });

  it('takes the icon another wallet announced, and nothing when it announced none', () => {
    const frame = announce('xyz.frame');
    expect(walletNamed(cleanName(frame.info.name), [frame])).toMatchObject({
      id: null,
      icon: safeIcon(frame.info.icon),
    });
    expect(walletNamed('Browser wallet', [])).toMatchObject({ id: null, icon: null });
  });
});

describe('walletRows', () => {
  it('lists every supported wallet as Install when nothing is in the browser', () => {
    const rows = walletRows([], undefined, null);
    expect(rows.map((r) => r.id)).toEqual(WALLETS.map((w) => w.id));
    expect(rows.every((r) => r.status === 'install' && r.site?.startsWith('https://'))).toBe(true);
  });

  it('matches EIP-6963 announcements by rdns and puts them first', () => {
    const rabby = announce('io.rabby', provider(), 'Rabby', 'data:image/png,x');
    const rows = walletRows([rabby], undefined, null);
    expect(rows[0]).toMatchObject({
      id: 'rabby',
      status: 'ready',
      provider: rabby.provider,
      icon: 'data:image/png,x',
    });
    expect(rows).toHaveLength(WALLETS.length);
  });

  it('marks the connected provider and ranks it above the rest', () => {
    const mm = announce('io.metamask');
    const okx = announce('com.okex.wallet');
    const rows = walletRows([mm, okx], undefined, okx.provider);
    expect(rows.slice(0, 2).map((r) => [r.id, r.status])).toEqual([
      ['okx', 'connected'],
      ['metamask', 'ready'],
    ]);
  });

  it('adds an unknown announced wallet with its own name and no install link', () => {
    const other = announce('xyz.frame', provider(), 'Frame', 'https://remote/icon.png');
    const row = walletRows([other], undefined, null).find((r) => r.key === '6963:uuid-xyz.frame');
    expect(row).toMatchObject({ id: null, name: 'Frame', site: null, icon: null, status: 'ready' });
  });

  it('falls back to window.ethereum for a wallet that does not announce', () => {
    const legacy = provider({ isMetaMask: true, isPhantom: true });
    const rows = walletRows([], legacy, null);
    expect(rows.find((r) => r.id === 'phantom')).toMatchObject({
      provider: legacy,
      status: 'ready',
    });
    expect(rows.filter((r) => r.provider)).toHaveLength(1);
  });

  it('does not list window.ethereum twice when it is also announced', () => {
    const p = provider({ isMetaMask: true });
    const rows = walletRows([announce('io.metamask', p)], p, null);
    expect(rows.filter((r) => r.provider === p)).toHaveLength(1);
  });

  it('shows an unrecognised window.ethereum as a plain browser wallet', () => {
    const legacy = provider();
    const rows = walletRows([], legacy, legacy);
    expect(rows[0]).toMatchObject({ key: 'injected', name: 'Browser wallet', status: 'connected' });
  });
});
