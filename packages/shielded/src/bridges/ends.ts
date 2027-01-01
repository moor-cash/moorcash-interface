import { isAddressEqual, pad, parseAbi, parseEventLogs, zeroHash } from 'viem';
import type { Hex, Log } from 'viem';

import type { BridgeName } from './ask';
import { DEBRIDGE_SOURCE } from './debridge';

/** Where the money of an order can end once the bridge has it. */
export interface BridgeEnds {
  /** What may arrive on the other chain, the most first. */
  arrives: bigint[];
  /** What the account the order left gets back when nobody fills it. Empty when the chain does not tell. */
  returns: { token: Hex; amount: bigint }[];
}

/** What the chain logged in the transaction that placed the order. */
type OrderLog = Pick<Log, 'address' | 'topics' | 'data'>;

const placed = parseAbi([
  'struct Order { uint64 makerOrderNonce; bytes makerSrc; uint256 giveChainId; bytes giveTokenAddress; uint256 giveAmount; uint256 takeChainId; bytes takeTokenAddress; uint256 takeAmount; bytes receiverDst; bytes givePatchAuthoritySrc; bytes orderAuthorityAddressDst; bytes allowedTakerDst; bytes allowedCancelBeneficiarySrc; bytes externalCall; }',
  'event CreatedOrder(Order order, bytes32 orderId, bytes affiliateFee, uint256 nativeFixFee, uint256 percentFee, uint32 referralCode, bytes metadata)',
]);

/** An order that is called back gives back its amount, the share taken from that and the fixed part. */
function debridgeEnds(logs: readonly OrderLog[]): BridgeEnds | null {
  const own = logs.filter(({ address }) => isAddressEqual(address, DEBRIDGE_SOURCE));
  const [found] = parseEventLogs({ abi: placed, logs: own as Log[] });
  if (!found) return null;
  const { order, nativeFixFee, percentFee } = found.args;
  const given = { token: pad(order.giveTokenAddress), amount: order.giveAmount + percentFee };
  const fixed = { token: zeroHash, amount: nativeFixFee };
  return {
    arrives: [order.takeAmount],
    returns:
      given.token === zeroHash
        ? [{ ...given, amount: given.amount + nativeFixFee }]
        : [given, fixed].filter(({ amount }) => amount > 0n),
  };
}

export function bridgeEnds(
  bridge: BridgeName,
  { logs, arrives, least }: { logs: readonly OrderLog[]; arrives: bigint; least: bigint },
): BridgeEnds {
  const read = bridge === 'debridge' ? debridgeEnds(logs) : null;
  return read ?? { arrives: arrives > least ? [arrives, least] : [least], returns: [] };
}
