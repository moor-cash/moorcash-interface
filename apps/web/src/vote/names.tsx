import { useContext } from 'react';

import { Addr } from '../components/chain/parts';
import { shortHex } from '../lib/address';
import type { ChainId } from '../lib/market';
import { AddressNames } from './addressNames';

const useName = (address: string) => useContext(AddressNames)?.get(address.toLowerCase()) ?? null;

/** An address with its explorer link and copy button, or its stand-in name. */
export function Who({ address, chain }: { address: string; chain: ChainId }) {
  const name = useName(address);
  return name ? <span className="vname">{name}</span> : <Addr address={address} chain={chain} />;
}

/** A short address as plain text, or its stand-in name. */
export function ShortWho({ address }: { address: string }) {
  const name = useName(address);
  return <>{name ?? shortHex(address)}</>;
}

/** The voter row's code element, which shows the full address on hover. */
export function VoterName({ address }: { address: string }) {
  const name = useName(address);
  return name ? (
    <span className="vname">{name}</span>
  ) : (
    <code title={address}>{shortHex(address)}</code>
  );
}
