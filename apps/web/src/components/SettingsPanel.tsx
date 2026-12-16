import { useEffect, useState } from 'react';
import { ArrowRightLinear, ContrastBold, MoonBold, SunBold } from './icons';
import { RELAYERS_PATH } from '../content/pages';
import { useSession, type Settings } from '../lib/session';
import {
  AUTO_RELAYER,
  NETWORK_CHOICES,
  chainOf,
  fmt,
  relayerBand,
  relayerChoices,
  relayerOf,
} from '../lib/market';
import { NETWORKS, rpcChainId } from '../lib/onchain';
import { MOOR_REGISTRY, refreshRegistry, useRegistry } from '../lib/registry';
import { Link } from './Link';
import { Listbox } from './Listbox';
import { Drawer } from './Panels';
import { Shield } from './Shield';
import { m } from 'motion/react';
import { SPRING } from '../lib/motion';
import { Reveal, Swap } from './Presence';
import { useTheme, type ThemePref } from '../theme';

const AUTO_LOCK: { value: Settings['autoLock']; label: string }[] = [
  { value: 15, label: '15 min' },
  { value: 60, label: '1 hour' },
  { value: 0, label: 'Never' },
];

const networkNameOf = (chainId: number) =>
  NETWORK_CHOICES.find((c) => NETWORKS[c.id].chainId === chainId)?.name;

const THEMES: { value: ThemePref; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Match system' },
];

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { settings, setSettings, unlocked, lock, chain } = useSession();
  const [theme, setTheme] = useTheme();
  const registry = useRegistry();
  useEffect(() => {
    void refreshRegistry();
  }, []);
  const native = chainOf(chain).native;
  // Relayers are paid in the chain's native coin, so only those quoting it are listed; the saved one falls back to the cheapest.
  const choices = relayerChoices(chain, native);
  const relayer = relayerOf(chain, settings.relayerId, native);
  const auto = settings.relayerId === AUTO_RELAYER;
  const band = relayerBand(chain, native);
  const low = band[0]?.fee;
  const high = band.at(-1)?.fee;
  const bandFees =
    low === undefined
      ? ''
      : `${fmt(low, 6)}${high !== undefined && high > low ? `–${fmt(high, 6)}` : ''} ${native}`;
  const source =
    chain === 'local'
      ? 'Relayers registered on the local test chain.'
      : 'Relayers staked in the Moor registry on Robinhood Chain.';
  const none =
    chain !== 'local' && !MOOR_REGISTRY
      ? 'The relayer registry is not deployed yet, so no relayer can send for you.'
      : registry.relayers.length || chain === 'local'
        ? `No relayer takes ${native} on ${chainOf(chain).name} yet.`
        : registry.status === 'failed'
          ? 'Couldn’t read the relayer registry.'
          : 'No staked relayers yet.';
  const [rpc, setRpc] = useState(settings.rpc);
  const rpcValid = !rpc.trim() || /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(rpc.trim());
  const [rpcCheck, setRpcCheck] = useState<{ checking: boolean; error: string }>({
    checking: false,
    error: '',
  });
  const [rpcServes, setRpcServes] = useState('');

  useEffect(() => {
    if (!settings.rpc) return;
    let live = true;
    rpcChainId(settings.rpc)
      .then((id) => live && setRpcServes(networkNameOf(id) ?? ''))
      .catch(() => live && setRpcServes(''));
    return () => {
      live = false;
    };
  }, [settings.rpc]);

  // An RPC is kept only if it answers and serves one of Moor's chains; it is then used for that chain alone.
  const saveRpc = () => {
    const url = rpc.trim();
    if (!url) {
      setRpcCheck({ checking: false, error: '' });
      setSettings({ rpc: '' });
      return;
    }
    setRpcCheck({ checking: true, error: '' });
    rpcChainId(url)
      .then((id) => {
        if (!networkNameOf(id)) {
          setRpcCheck({
            checking: false,
            error: `That RPC serves chain ${id}, which Moor doesn’t use.`,
          });
          return;
        }
        setRpcCheck({ checking: false, error: '' });
        setSettings({ rpc: url });
      })
      .catch(() =>
        setRpcCheck({ checking: false, error: 'Couldn’t reach that RPC. Nothing was saved.' }),
      );
  };

  return (
    <Drawer title="Settings" onClose={onClose}>
      <section className="set">
        <h3>Who sends private transactions</h3>
        <div className="set__options" role="radiogroup" aria-label="Who sends private transactions">
          <label className="opt">
            <input
              type="radio"
              name="relay"
              checked={settings.relay === 'network'}
              onChange={() => setSettings({ relay: 'network' })}
            />
            <span className="opt__body">
              <b>
                <Shield kind="private" size={16} />A relayer (recommended)
              </b>
              <span>
                It submits for you for a fixed fee, shown in each review. When a relayer sends, your
                wallet doesn’t show up as the sender.
              </span>
            </span>
          </label>
          <Reveal show={settings.relay === 'network'}>
            <div className="relayers">
              {relayer ? (
                <>
                  <Listbox
                    label="Relayer"
                    value={auto ? AUTO_RELAYER : relayer.id}
                    onChange={(relayerId) => setSettings({ relayerId })}
                    options={[
                      { value: AUTO_RELAYER, label: 'Choose automatically' },
                      ...choices.map((r) => ({
                        value: r.id,
                        label: r.address,
                        detail: `${r.host} · ${fmt(r.fee, 6)} ${native}`,
                      })),
                    ]}
                  />
                  <dl className="costs">
                    <div>
                      <dt>Fee per transaction</dt>
                      <dd>{auto ? bandFees : `${fmt(relayer.fee, 6)} ${native}`}</dd>
                    </div>
                  </dl>
                  <Reveal show={auto} gap={8}>
                    <p className="set__sub">
                      Picks a staked relayer at random for each transaction, among those within 20%
                      of the lowest fee. More stake means more likely. If it fails and the next one
                      costs more, you’re asked first.
                    </p>
                  </Reveal>
                  <p className="set__sub">
                    Each relayer sets a fixed fee per transaction, paid from your private {native},
                    so the fee never shows which token you move. {source}
                  </p>
                </>
              ) : (
                <p className="set__sub">{none} Your wallet will send it.</p>
              )}
              <Link className="set__link" href={RELAYERS_PATH} onClick={onClose}>
                See all relayers
                <ArrowRightLinear size={16} aria-hidden="true" />
              </Link>
            </div>
          </Reveal>
          <label className="opt">
            <input
              type="radio"
              name="relay"
              checked={settings.relay === 'self'}
              onChange={() => setSettings({ relay: 'self' })}
            />
            <span className="opt__body">
              <b>
                <Shield kind="public" size={16} />
                My own wallet
              </b>
              <span>
                For when no relayer is available. Your wallet becomes the sender, so every private
                action is linked to you.
              </span>
            </span>
          </label>
        </div>
      </section>

      <section className="set">
        <h3>RPC endpoint</h3>
        <p className="set__sub">
          The RPC operator sees your IP address and the addresses you look up. Your own node or a
          private RPC shows them less.
        </p>
        <div className="set__row">
          <input
            className="field"
            name="rpc-url"
            type="url"
            inputMode="url"
            placeholder="Default public RPC…"
            spellCheck={false}
            autoComplete="off"
            aria-label="Custom RPC URL"
            value={rpc}
            aria-invalid={!rpcValid}
            onChange={(e) => setRpc(e.target.value)}
          />
          <button
            type="button"
            className="chip chip--solid"
            disabled={!rpcValid || rpcCheck.checking || rpc.trim() === settings.rpc}
            onClick={saveRpc}
          >
            <Swap k={rpcCheck.checking ? 'checking' : 'save'} y={0} enter={0.14} exit={0.1}>
              {rpcCheck.checking ? 'Checking…' : 'Save'}
            </Swap>
          </button>
        </div>
        <Reveal show={!rpcValid} gap={10}>
          <p className="set__err">Use a full https:// address.</p>
        </Reveal>
        <Reveal show={rpcValid && !!rpcCheck.error} gap={10}>
          <p className="set__err" role="alert">
            {rpcCheck.error}
          </p>
        </Reveal>
        <Reveal show={rpcValid && !rpcCheck.error && !!settings.rpc} gap={10}>
          <p className="set__sub">
            Using {settings.rpc}
            {rpcServes ? ` for ${rpcServes}. Other networks use their public RPC.` : '.'}{' '}
            <button
              type="button"
              className="linkbtn"
              onClick={() => {
                setRpc('');
                setRpcCheck({ checking: false, error: '' });
                setSettings({ rpc: '' });
              }}
            >
              Use the default
            </button>
          </p>
        </Reveal>
      </section>

      <section className="set">
        <h3>Screen privacy</h3>
        <label className="toggle">
          <input
            type="checkbox"
            role="switch"
            checked={settings.hideBalances}
            onChange={(e) => setSettings({ hideBalances: e.target.checked })}
          />
          <span className="toggle__track" aria-hidden="true" />
          <span>Hide balances</span>
        </label>
        <p className="set__sub">Lock the private balance after it sits idle for:</p>
        <div className="set__chips" role="group" aria-label="Auto-lock">
          {AUTO_LOCK.map((a) => (
            <button
              key={a.label}
              type="button"
              className="chip"
              aria-pressed={settings.autoLock === a.value}
              onClick={() => setSettings({ autoLock: a.value })}
            >
              {a.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="act act--sm act--quiet"
          disabled={!unlocked}
          onClick={() => {
            lock();
            onClose();
          }}
        >
          {unlocked ? 'Lock private balance now' : 'Private balance is locked'}
        </button>
      </section>

      <section className="set">
        <h3 id="theme-label">Theme</h3>
        <div className="seg" role="radiogroup" aria-labelledby="theme-label">
          {THEMES.map((t) => (
            <label key={t.value} className="seg__opt">
              {theme === t.value && (
                <m.span
                  className="seg__thumb"
                  layoutId="settings-theme"
                  transition={SPRING.snappy}
                  aria-hidden="true"
                />
              )}
              <input
                type="radio"
                name="theme"
                className="sr-only"
                value={t.value}
                checked={theme === t.value}
                onChange={() => setTheme(t.value)}
              />
              <ThemeIcon kind={t.value} />
              {t.label}
            </label>
          ))}
        </div>
        <p className="set__sub">Settings are saved on this device only.</p>
      </section>
    </Drawer>
  );
}

const THEME_ICONS = {
  light: [SunBold, 'amber'],
  dark: [MoonBold, 'indigo'],
  system: [ContrastBold, 'pink'],
} as const;

function ThemeIcon({ kind }: { kind: ThemePref }) {
  const [Glyph, hue] = THEME_ICONS[kind];
  return <Glyph className={`ic-glyph ic--${hue}`} size={16} aria-hidden="true" />;
}
