import { useEffect, useState, type KeyboardEvent, type Ref } from 'react';

import type { Address } from 'viem';

import { chainOf, copiesListed, listedSymbolAt, type ChainId, type Symbol } from '../lib/market';
import { shortAddress } from '../lib/tokenRows';
import { keepAsking } from '../lib/keepAsking';
import { lookupToken, type FoundToken } from '../lib/tokenLookup';
import { customTokenAt, describeSolanaToken, describeToken, type CustomToken } from '../lib/tokens';
import { AutoHeight } from './AutoHeight';
import { DangerCircleBold, MagnifierLinear } from './icons';
import { Swap } from './Presence';
import { TokenOnChain } from './TokenOnChain';

/** What each network said about the address: its token, null for no token there, 'unread' when it did not answer. */
type Answers = Partial<Record<ChainId, FoundToken | null | 'unread'>>;

type Props = {
  address: string;
  /** Networks to read, in the order their answers are listed. */
  networks: ChainId[];
  /** The network the app is on. */
  chain: ChainId;
  /** The current network offers a fixed list, so nothing can be added to it. */
  fixed: boolean;
  exclude: Symbol | undefined;
  rpc: string | undefined;
  /** `found` is a token the list does not have yet. */
  onPick: (symbol: Symbol, chain: ChainId, found?: CustomToken) => void;
  onChooseNetwork: () => void;
  listRef: Ref<HTMLUListElement>;
  /** Arrow keys between the search field and the rows. */
  onRowKey: (e: KeyboardEvent<HTMLElement>) => void;
};

const names = (ids: ChainId[]) =>
  new Intl.ListFormat('en', { type: 'disjunction' }).format(ids.map((id) => chainOf(id).name));

const described = ({ program, address, ...said }: FoundToken): CustomToken =>
  program
    ? describeSolanaToken({ ...said, address: address as Address, program })
    : describeToken({ ...said, address });

const REFUSED: Record<NonNullable<FoundToken['refused']>, (symbol: string) => string> = {
  thin: (symbol) =>
    `${symbol} doesn’t have enough liquidity to swap here. A $1,000 trade would lose more than 5%.`,
  'keeps-part': (symbol) =>
    `${symbol} keeps part of every transfer for its issuer, so it can’t be swapped here.`,
  scaled: (symbol) =>
    `Moor can’t hold ${symbol} yet. Its issuer can change how much every holder’s balance shows, so the amount here would be wrong.`,
};

/** The token at a pasted contract address, on every network that has one there. Remount it for a new address. */
export function PastedToken({
  address,
  networks,
  chain,
  fixed,
  exclude,
  rpc,
  onPick,
  onChooseNetwork,
  listRef,
  onRowKey,
}: Props) {
  const [answers, setAnswers] = useState<Answers>({});
  const asked = networks.join();
  useEffect(() => {
    let live = true;
    for (const id of asked.split(',') as ChainId[]) {
      const say = (answer: Answers[ChainId]) => {
        if (live) setAnswers((all) => ({ ...all, [id]: answer }));
      };
      void keepAsking(() => lookupToken(id, address, rpc).then(say), {
        wanted: () => live,
        onMiss: () => say('unread'),
      });
    }
    return () => {
      live = false;
    };
  }, [address, asked, rpc]);

  const all = networks.flatMap((id) => {
    const token = answers[id];
    return token && token !== 'unread' ? [{ id, token }] : [];
  });
  // One the list has already stays reachable: whoever holds it may want to sell it.
  const isRefused = ({ id, token }: (typeof all)[number]) =>
    !!token.refused && !customTokenAt(id, token.address);
  const hits = all.filter((hit) => !isRefused(hit));
  const refused = all.find(isRefused)?.token;
  const waiting = networks.some((id) => answers[id] === undefined);
  const unread = networks.filter((id) => answers[id] === 'unread');
  const isOnlyOnSolana = networks.length === 1 && networks[0] === 'solana';
  const one = networks.length === 1 ? chainOf(networks[0]!).name : null;
  const state = hits.length ? 'found' : waiting ? 'loading' : 'none';

  return (
    <AutoHeight>
      <Swap k={state} as="div" enter={0.18} exit={0.1}>
        {state === 'loading' && (
          <p className="tpick__none tpick__reading">
            {one ? `Reading the contract on ${one}…` : `Looking on ${networks.length} networks…`}
          </p>
        )}
        {state === 'none' && refused?.refused && (
          <p className="tpick__none">{REFUSED[refused.refused](described(refused).symbol)}</p>
        )}
        {state === 'none' && !refused && (
          <p className="tpick__none">
            {unread.length
              ? `This address couldn’t be checked on ${names(unread)} just now. Trying again…`
              : `No token at this address on ${one ?? 'any network Moor supports'}.`}{' '}
            {one && !isOnlyOnSolana && (
              <button type="button" className="tpick__link" onClick={onChooseNetwork}>
                Try another network
              </button>
            )}
          </p>
        )}
        {state === 'found' && (
          <ul className="tpick__hits" ref={listRef} aria-label="Search results">
            <li className="tpick__heading">
              <MagnifierLinear size={16} aria-hidden="true" />
              Search results
            </li>
            {hits.map(({ id, token }) => (
              <Hit
                key={id}
                network={id}
                token={token}
                fixed={fixed && id === chain}
                taken={id === chain ? exclude : undefined}
                onPick={onPick}
                onRowKey={onRowKey}
              />
            ))}
          </ul>
        )}
      </Swap>
    </AutoHeight>
  );
}

/** A row like any other in the list. A token the list lacks is handed over whole, to be added once it is picked for good. */
function Hit({
  network,
  token,
  fixed,
  taken,
  onPick,
  onRowKey,
}: {
  network: ChainId;
  token: FoundToken;
  fixed: boolean;
  taken: Symbol | undefined;
  onPick: Props['onPick'];
  onRowKey: Props['onRowKey'];
}) {
  // The address of a token the list already has picks that row, so nothing is added twice.
  const listed = listedSymbolAt(network, token.address);
  const added = listed ? null : customTokenAt(network, token.address);
  const known = listed ?? added?.label;
  // What a token says of itself is only shown cleaned, unless Moor checked it.
  const shown = listed ? token : (added ?? described(token));
  return (
    <li>
      <button
        type="button"
        className="tpick__row"
        disabled={fixed || (!!known && known === taken)}
        onClick={() => {
          if (known) onPick(known, network);
          else {
            const found = described(token);
            onPick(found.label, network, found);
          }
        }}
        onKeyDown={onRowKey}
      >
        <TokenOnChain symbol={known ?? shown.symbol} size={40} chain={network} unlisted={!listed} />
        <span className="tpick__text">
          <span className="tpick__sym">
            <span>{shown.name}</span>
            {!listed && copiesListed(token) && (
              <DangerCircleBold
                className="fakemark"
                size={20}
                role="img"
                aria-label="Possible impersonator"
              />
            )}
          </span>
          <span className="tpick__sub">
            <span>{shown.symbol}</span>
            <span className="tpick__addr">{shortAddress(token.address)}</span>
          </span>
        </span>
        <span className="sr-only"> on {chainOf(network).name}</span>
      </button>
    </li>
  );
}
