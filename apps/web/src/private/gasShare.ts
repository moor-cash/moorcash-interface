/** The gas a relayer's published fee is for. A transaction of another size pays the share that its own gas is of it. */
const PUBLISHED_GAS = 2_400_000n;

export const feeForGas = (published: bigint, gas: bigint) =>
  (published * gas + PUBLISHED_GAS - 1n) / PUBLISHED_GAS;
