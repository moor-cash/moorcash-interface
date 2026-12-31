import { useEffect, useState, type ReactNode } from 'react';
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
import { alertsAllowed, askForAlerts, canAlert } from '../lib/arrivals';
import { NETWORKS, rpcChainId } from '../lib/onchain';
import { refreshRegistry, useRegistry } from '../lib/registry';
import {
  Bell,
  ClockCircleBold,
  CoinsBold,
  GlobalBold,
  LockClosed,
  MoonBold,
  SendPlaneBold,
  type Icon,
} from './icons';
import { Listbox } from './Listbox';
import { Drawer } from './Panels';
import { InfoTip } from './InfoTip';
import { Reveal, Swap } from './Presence';
import { Segmented } from './Segmented';
import { UsernameSetting } from './UsernameSetting';
import { useTheme, type ThemePref } from '../theme';

const SENDERS: { value: Settings['relay']; label: string }[] = [
  { value: 'network', label: 'Relayer' },
  { value: 'self', label: 'My wallet' },
];

const AUTO_LOCK: { value: Settings['autoLock']; label: string }[] = [
  { value: 0, label: 'Never' },
  { value: 15, label: '15 min' },
  { value: 60, label: '1 hour' },
];

const networkNameOf = (chainId: number) =>
  NETWORK_CHOICES.find((c) => NETWORKS[c.id].chainId === chainId)?.name;

const THEMES: { value: ThemePref; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Auto' },
];

export function SettingsPanel({
  toUsername = false,
  onClose,
}: {
  /** Opened to set a username, so typing can start at once. */
  toUsername?: boolean;
  onClose: () => void;
}) {
  const { settings, setSettings, unlocked, lock, chain } = useSession();
  const [theme, setTheme] = useTheme();
  // Re-reads the relayers below when the registry answers.
  useRegistry();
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
            error: id
              ? `That RPC serves chain ${id}, which Moor doesn’t use.`
              : 'That RPC serves a Solana network Moor doesn’t use.',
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
      <UsernameSetting focus={toUsername} />
      <Group title="Privacy">
        <SettingRow
          icon={SendPlaneBold}
          hue="blue"
          name="Private transactions"
          tip="A relayer sends them for a fixed fee, shown in each review, so your wallet doesn’t show up as the sender. If you send from your own wallet, every private action is linked to you."
        >
          <Segmented
            label="Who sends private transactions"
            value={settings.relay}
            options={SENDERS}
            onChange={(relay) => setSettings({ relay })}
          />
        </SettingRow>
        <Reveal show={settings.relay === 'self'}>
          <p className="setrow__note">Your wallet shows as the sender of every private action.</p>
        </Reveal>
        {relayer && (
          <Reveal show={settings.relay === 'network'}>
            <div className="setrow__block">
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
            </div>
            <SettingRow
              name="Fee per transaction"
              tip={`Paid from your private ${native}, so the fee never shows which token you move. It follows the gas price and is the same for every relayer that takes the going price.${
                auto
                  ? ' Choose automatically picks one of them at random for each transaction, each with the same chance. If it fails and the next one costs more, you’re asked first.'
                  : ''
              }`}
            >
              <b>{auto ? bandFees : `${fmt(relayer.fee, 6)} ${native}`}</b>
            </SettingRow>
          </Reveal>
        )}
        <label className="setrow toggle">
          <span className="setrow__name">
            <CoinsBold size={20} className="setrow__icon" data-hue="teal" aria-hidden="true" />
            Hide balances
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={settings.hideBalances}
            onChange={(e) => setSettings({ hideBalances: e.target.checked })}
          />
          <span className="toggle__track" aria-hidden="true" />
        </label>
        <SettingRow
          icon={ClockCircleBold}
          hue="amber"
          name="Auto-lock"
          tip="Locks the private balance after it sits idle this long. Opening it again takes a signature."
        >
          <Segmented
            label="Auto-lock"
            value={settings.autoLock}
            options={AUTO_LOCK}
            onChange={(autoLock) => setSettings({ autoLock })}
          />
        </SettingRow>
        <SettingRow icon={LockClosed} hue="green" name="Private balance">
          <button
            type="button"
            className="chip"
            disabled={!unlocked}
            onClick={() => {
              lock();
              onClose();
            }}
          >
            {unlocked ? 'Lock now' : 'Locked'}
          </button>
        </SettingRow>
      </Group>

      <Group title="App">
        {canAlert() && <AlertsSetting />}
        <SettingRow icon={MoonBold} hue="orange" name="Theme">
          <Segmented label="Theme" value={theme} options={THEMES} onChange={setTheme} />
        </SettingRow>
        <SettingRow
          icon={GlobalBold}
          hue="sky"
          name="RPC endpoint"
          tip="The RPC operator sees your IP address and the addresses you look up. Your own node or a private RPC shows them less."
        />
        <div className="setrow__block">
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
            {rpc.trim() !== settings.rpc && (
              <button
                type="button"
                className="chip chip--solid"
                disabled={!rpcValid || rpcCheck.checking}
                onClick={saveRpc}
              >
                <Swap k={rpcCheck.checking ? 'checking' : 'save'} y={0} enter={0.14} exit={0.1}>
                  {rpcCheck.checking ? 'Checking…' : 'Save'}
                </Swap>
              </button>
            )}
          </div>
          <Reveal show={!rpcValid}>
            <p className="set__err">Use a full https:// address.</p>
          </Reveal>
          <Reveal show={rpcValid && !!rpcCheck.error}>
            <p className="set__err" role="alert">
              {rpcCheck.error}
            </p>
          </Reveal>
          <Reveal show={rpcValid && !rpcCheck.error && !!settings.rpc}>
            <p className="set__sub">
              {rpcServes
                ? `Used for ${rpcServes}. Other networks use their public RPC.`
                : 'In use.'}{' '}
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
        </div>
      </Group>
    </Drawer>
  );
}

/** Browser notices for payments that arrive while the user is in another tab or app. */
function AlertsSetting() {
  const { settings, setSettings } = useSession();
  const [refused, setRefused] = useState(false);
  const on = settings.alerts && alertsAllowed();
  const change = (want: boolean) => {
    setRefused(false);
    if (!want) {
      setSettings({ alerts: false });
      return;
    }
    void askForAlerts().then((allowed) => {
      setRefused(!allowed);
      setSettings({ alerts: allowed });
    });
  };
  return (
    <>
      <div className="setrow">
        <span className="setrow__name" id="alerts-name">
          <Bell size={20} className="setrow__icon" data-hue="pink" aria-hidden="true" />
          Payment alerts
          <InfoTip label="About Payment alerts">
            Your browser tells you when money arrives and you are in another tab. Moor has to be
            open and unlocked.
          </InfoTip>
        </span>
        <label className="toggle">
          <input
            type="checkbox"
            role="switch"
            aria-labelledby="alerts-name"
            checked={on}
            onChange={(e) => change(e.target.checked)}
          />
          <span className="toggle__track" aria-hidden="true" />
        </label>
      </div>
      <Reveal show={refused}>
        <p className="setrow__note" role="alert">
          Your browser blocks notifications from this site. Allow them in its site settings, then
          turn this on again.
        </p>
      </Reveal>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="setgroup" aria-label={title}>
      <h3>{title}</h3>
      <div className="setgroup__box">{children}</div>
    </section>
  );
}

/** One setting on one line: its mark and name, a tip when it needs explaining, and the control at the right end. */
function SettingRow({
  icon: Mark,
  hue,
  name,
  tip,
  children,
}: {
  icon?: Icon;
  hue?: string;
  name: string;
  tip?: string;
  children?: ReactNode;
}) {
  return (
    <div className="setrow">
      <span className="setrow__name">
        {Mark && <Mark size={20} className="setrow__icon" data-hue={hue} aria-hidden="true" />}
        {name}
        {tip && <InfoTip label={`About ${name}`}>{tip}</InfoTip>}
      </span>
      {children}
    </div>
  );
}
