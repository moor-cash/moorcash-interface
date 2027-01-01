import { chainOf } from '../lib/market';
import { useSession } from '../lib/session';
import { useRelay } from '../swap/privacy';
import { ChainMark } from './Logos';
import type { Tab } from './navItems';
import { Reveal } from './Presence';

/** The wallet signs on its own network. Only what the wallet sends itself needs it on the one shown. */
export function NetworkBanner({ tab }: { tab: Tab }) {
  const { wrongNetwork, switchNetwork, chain } = useSession();
  const isWalletNeeded = useRelay().relay === 'self' || tab === 'deposit';
  return (
    <Reveal show={wrongNetwork && isWalletNeeded}>
      <div className="netbar" role="alert">
        <ChainMark id={chain} size={22} />
        <p>Your wallet is on another network. Switch to {chainOf(chain).name} to trade here.</p>
        <button type="button" className="chip chip--solid" onClick={switchNetwork}>
          Switch network
        </button>
      </div>
    </Reveal>
  );
}
