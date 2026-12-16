/** Short explanations behind the (?) next to governance terms. The numbers live in the rules card, not here. */
export const TIPS = {
  threshold:
    'How much of the Moor supply a wallet must have locked before it can put a proposal to a vote.',
  quorum:
    'The share of the Moor supply that has to vote, for or against. Below it the proposal fails, however the votes split.',
  voting: 'How long a proposal stays open for votes once it is made.',
  timelock:
    'A passed proposal waits this long before anyone can run it, so you can read the change and withdraw first. After the wait anyone can run it within the window below; if nobody does, it expires and changes nothing.',
  window:
    'After the wait, anyone can run the proposal within this window. If nobody does, it expires and changes nothing.',
  power:
    'Everything you have locked in Governance when you vote. There is no delegation, and voting again while a vote is open uses what you have locked at that moment.',
  held: 'Tokens behind a vote or a proposal that is still open. They can be unlocked once that vote ends; one date covers every vote you made or cast.',
} as const;
