/** Short explanations behind the (?) next to governance terms. The numbers live in the rules card, not here. */
export const TIPS = {
  quorum:
    'The share of the Moor supply that has to vote for a proposal. Below it the proposal fails, even with no votes against.',
  held: 'Tokens you voted with stay locked until that proposal could run, whether it passes or not. Tokens you proposed with stay locked until the vote ends. One date covers all of them.',
} as const;
