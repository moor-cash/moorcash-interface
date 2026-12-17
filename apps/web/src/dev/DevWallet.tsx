import { injected } from '../lib/onchain';
import { useSession } from '../lib/session';
import type { TestWallet } from './testWallet';

/**
 * Dev-only wallet controls for the local test chain. Rendered only behind import.meta.env.DEV; the test wallet
 * itself (with Anvil's public keys) is a dynamic import from the Connect Wallet dialog, so neither reaches a
 * production build.
 */

const ACCOUNT_NAMES = ['A', 'B', 'C'];

/** Switches the test wallet between Anvil's first three accounts, so a payment can be received and spent by B or C. */
export function TestAccounts() {
  // Subscribes to the session, so the row follows the account the wallet reports.
  useSession();
  const wallet = injected() as Partial<TestWallet> | undefined;
  if (!wallet?.isMoorTestWallet || !wallet.switchAccount) return null;
  const switchAccount = wallet.switchAccount;
  return (
    <details className="wtest">
      <summary>
        Test accounts
        <span className="wtest__now">Account {ACCOUNT_NAMES[wallet.accountIndex ?? 0]}</span>
      </summary>
      <span className="wtest__acts">
        {ACCOUNT_NAMES.map((name, i) => (
          <button
            key={name}
            type="button"
            className="chip chip--xs"
            aria-pressed={wallet.accountIndex === i}
            disabled={wallet.accountIndex === i}
            onClick={() => switchAccount(i)}
          >
            Use {name}
          </button>
        ))}
      </span>
    </details>
  );
}
