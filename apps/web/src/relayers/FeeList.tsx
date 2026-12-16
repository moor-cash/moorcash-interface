import { Swap } from '../components/Presence';
import { CHAINS, chainOf, fmt, type ChainId, type Symbol } from '../lib/market';
import { feesBySymbol } from '../lib/registry';
import { RELAYER_REGISTRY } from '../lib/relayers';
import type { FeeRead } from './hooks';
import { Card } from '../components/chain/parts';

/** The public chains, plus the local test chain when the registry being read lives there. */
const FEE_CHAINS = RELAYER_REGISTRY?.chain === 'local' ? [...CHAINS, chainOf('local')] : CHAINS;

/** The fees the relayer publishes, for the chains and tokens the app knows; labelled as its own claim. */
export function FeeList({ read, example = false }: { read: FeeRead; example?: boolean }) {
  const rows =
    read.kind === 'ok'
      ? (
          Object.entries(feesBySymbol(read.doc, FEE_CHAINS)) as [
            ChainId,
            Partial<Record<Symbol, number>>,
          ][]
        ).flatMap(([chain, fees]) =>
          (Object.entries(fees) as [Symbol, number][]).map(([symbol, fee]) => ({
            chain,
            symbol,
            fee,
          })),
        )
      : [];
  return (
    <Card title={example ? 'Example fee list' : 'Fees this relayer publishes'} className="rl-fees">
      <Swap k={read.kind} y={3} as="div">
        {read.kind === 'loading' ? (
          <div className="rl-fees__ghost" aria-busy="true" aria-label="Loading fees">
            <span className="vghost vghost--title" />
            <span className="vghost vghost--meta" />
          </div>
        ) : read.kind === 'fail' ? (
          <p className="rl-fees__note">
            Its fee list didn&apos;t answer from this browser, so the app won&apos;t offer this
            relayer right now.
          </p>
        ) : (
          <>
            {rows.length > 0 ? (
              <table className="rl-fees__table">
                <thead>
                  <tr>
                    <th scope="col">Chain</th>
                    <th scope="col">Token</th>
                    <th scope="col">Fee</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.chain}:${r.symbol}`}>
                      <td>{chainOf(r.chain).name}</td>
                      <td>{r.symbol}</td>
                      <td>
                        {fmt(r.fee, 8)} {r.symbol}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="rl-fees__note">
                Its fee list answered, but quotes no chain or token the app uses.
              </p>
            )}
            {example ? (
              <p className="rl-fees__note">
                Sample fees to show the format. They weren&apos;t read from any server and no
                relayer charges them.
              </p>
            ) : (
              <p className="rl-fees__note">
                Read from the relayer&apos;s own server just now. It can change them at any time;
                the fee you agree to is fixed in each transaction&apos;s proof.
              </p>
            )}
          </>
        )}
      </Swap>
    </Card>
  );
}
