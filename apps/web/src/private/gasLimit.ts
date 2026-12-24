import type { Address, Hex, PublicClient } from 'viem';

type Call = { to: Address; data: Hex; value: bigint };

/**
 * The gas limit to ask the wallet for: the estimate and half as much again. A swap can need more by the time it lands
 * than when it was estimated, because another trade came first or a lending vault has interest to book, and one that
 * runs out fails and still costs the gas it used. What is not used is not paid for. Undefined, which leaves the limit
 * to the wallet, when the node gives no estimate.
 */
export const gasWithRoom = (
  client: Pick<PublicClient, 'estimateGas'>,
  account: Address,
  call: Call,
): Promise<bigint | undefined> =>
  client.estimateGas({ account, ...call }).then(
    (gas) => (gas * 3n) / 2n,
    () => undefined,
  );
