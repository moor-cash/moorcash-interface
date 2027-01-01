import { erc20Abi, isAddressEqual, pad, parseAbi, parseEventLogs, zeroHash } from 'viem';
import type { Hex, Log } from 'viem';

import type { BridgeName } from './ask';
import { DEBRIDGE_SOURCE } from './debridge';
import { MAYAN_SWIFT, mayanGivesBack, mayanLeast } from './mayan';

/** Where the money of an order can end once the bridge has it. */
export interface BridgeEnds {
  /** What may arrive on the other chain, the most first. */
  arrives: bigint[];
  /** Whoever fills the order may bring more than that, because they bid for it. */
  mayBringMore?: boolean;
  /**
   * What the account the order left gets back when nobody fills it: of each coin one of the amounts, the most first.
   * Empty when nobody can tell.
   */
  returns: { token: Hex; amounts: bigint[] }[];
}

/** What the chain logged in the transaction that placed the order. */
export type BridgeLogs = readonly Pick<Log, 'address' | 'topics' | 'data'>[];

const placed = parseAbi([
  'struct Order { uint64 makerOrderNonce; bytes makerSrc; uint256 giveChainId; bytes giveTokenAddress; uint256 giveAmount; uint256 takeChainId; bytes takeTokenAddress; uint256 takeAmount; bytes receiverDst; bytes givePatchAuthoritySrc; bytes orderAuthorityAddressDst; bytes allowedTakerDst; bytes allowedCancelBeneficiarySrc; bytes externalCall; }',
  'event CreatedOrder(Order order, bytes32 orderId, bytes affiliateFee, uint256 nativeFixFee, uint256 percentFee, uint32 referralCode, bytes metadata)',
]);

/** An order that is called back gives back its amount, the share taken from that and the fixed part. */
function debridgeEnds(logs: BridgeLogs): BridgeEnds | null {
  const own = logs.filter(({ address }) => isAddressEqual(address, DEBRIDGE_SOURCE));
  const [found] = parseEventLogs({ abi: placed, logs: own as Log[] });
  if (!found) return null;
  const { order, nativeFixFee, percentFee } = found.args;
  const token = pad(order.giveTokenAddress);
  const given = order.giveAmount + percentFee;
  return {
    arrives: [order.takeAmount],
    returns:
      token === zeroHash
        ? [{ token, amounts: [given + nativeFixFee] }]
        : [
            { token, amounts: [given] },
            ...(nativeFixFee > 0n ? [{ token: zeroHash, amounts: [nativeFixFee] }] : []),
          ],
  };
}

/** The order as it was written, for a bridge whose logs do not say what it keeps. */
export interface WrittenOrder {
  data: Hex;
  giveDecimals: number;
  takeDecimals: number;
}

function mayanEnds(
  logs: BridgeLogs,
  { data, giveDecimals, takeDecimals }: WrittenOrder,
): BridgeEnds | null {
  const moved = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: logs as Log[] });
  const paid = moved.find(({ args }) => isAddressEqual(args.to, MAYAN_SWIFT));
  if (!paid) return null;
  const given = paid.args.value;
  const amounts = mayanGivesBack(data, given, giveDecimals);
  return {
    arrives: [mayanLeast(data, given, takeDecimals)],
    mayBringMore: true,
    returns: amounts.length > 0 ? [{ token: pad(paid.address), amounts }] : [],
  };
}

export function bridgeEnds(
  bridge: BridgeName,
  {
    logs,
    arrives,
    least,
    order,
  }: { logs: BridgeLogs; arrives: bigint; least: bigint; order?: WrittenOrder },
): BridgeEnds {
  const read =
    bridge === 'debridge'
      ? debridgeEnds(logs)
      : bridge === 'mayan' && order
        ? mayanEnds(logs, order)
        : null;
  return read ?? { arrives: arrives > least ? [arrives, least] : [least], returns: [] };
}
