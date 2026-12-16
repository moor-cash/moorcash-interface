/** Short explanations behind the (?) next to relayer terms. The figures themselves come from the registry. */
export const TIPS = {
  stake:
    'Tokens a relayer locks in the registry to be listed. More stake makes it more likely to be picked, and part of it burns with each relay.',
  share:
    'This relayer’s stake as a share of all active stake. Among relayers whose fees are within 20% of the cheapest, it is the chance of being picked first.',
  unstake:
    'Stake taken out waits a fixed delay before it can be withdrawn. It stays in the registry until then.',
  burn: 'The share of each relayer fee that the relay router burns from the relayer’s stake.',
  feeList:
    'The fees a relayer asks, per chain and token, served from its URL plus /fees. The app reads it before picking a relayer.',
} as const;
