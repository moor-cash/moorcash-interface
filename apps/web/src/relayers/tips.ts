/** Short explanations behind the (?) next to relayer terms. The figures themselves come from the registry. */
export const TIPS = {
  share:
    'This relayer’s stake as a share of all active stake. Among relayers whose fees are within 20% of the cheapest, it is the chance of being picked first.',
  unstake:
    'Stake taken out waits a fixed delay before it can be withdrawn. It stays in the registry until then.',
} as const;
