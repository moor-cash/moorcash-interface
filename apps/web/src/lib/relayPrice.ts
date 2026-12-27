/**
 * What a relayer is paid for one transaction: one price for all of them, worked out from the chain's gas price
 * (ADR-0067). The fee a relayer publishes is only the least it takes, so asking for less wins it nothing.
 */

/** Gas the one fee has to carry, whatever is relayed. The Relayer Agent figures its own fee on the same amount. */
const RELAY_GAS = 2_000_000n;
/** Room for a gas limit a fifth above the gas used, and for a gas price that rises by a fifth before it is mined. */
const HEADROOM_PERCENT = 144n;
const BPS = 10_000n;

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Two significant digits, up: a fee people can read, and the same one for everybody. */
function roundUp(value: bigint): bigint {
  const step = 10n ** BigInt(Math.max(0, value.toString().length - 2));
  return ceilDiv(value, step) * step;
}

/**
 * The common price at `gasPrice`, in wei. The burn comes out of the relayer's stake, so the price carries it as well.
 * A node that names a gas price far too high would raise it for everybody, so it stays within one and a half times the
 * highest of the relayers' own `quotes`. The lowest has no say: one relayer could otherwise push the others out.
 */
export function commonPrice(
  gasPrice: bigint,
  burnBps: number,
  quotes: readonly bigint[],
): bigint | undefined {
  if (gasPrice <= 0n || burnBps >= Number(BPS) || quotes.length === 0) return undefined;
  const price = roundUp(
    ceilDiv(RELAY_GAS * gasPrice * HEADROOM_PERCENT * BPS, 100n * (BPS - BigInt(burnBps))),
  );
  const most = (quotes.reduce((high, q) => (q > high ? q : high)) * 3n) / 2n;
  return price < most ? price : most;
}
