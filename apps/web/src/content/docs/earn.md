---
title: Earn
description: How lending from the private balance works, what it costs and how it can go wrong.
slug: earn
group:
order: 3.5
updated: 2026-12-24
---

# Earn

Earn puts USDG from your private balance into a Morpho vault on Robinhood Chain, which lends it out. Borrowers pay the interest. You find it in Portfolio. Moor does not set the rate or run the vault.

## How it works

1. Open Portfolio, go to Earn and press Deposit next to USDG. You can pay with USDG or ETH; ETH is swapped to USDG on Uniswap in the same transaction.
2. The vault gives its own share token for the deposit. Your private balance holds those shares as a note, like any other token.
3. Each share is worth a little more USDG as borrowers pay. There is nothing to claim.
4. Withdraw any part whenever you like, as long as the vault has the cash. It returns to your private balance as USDG.

Depositing and withdrawing are both Private Swaps, so they use the same contracts, the same proofs and the same relayer choice.

## The vault

Earn offers one vault: Steakhouse USDG, at `0xBeEff033F34C046626B8D0A041844C5d1A5409dd`. Steakhouse Financial picks the markets it lends to. When Moor checked it on December 24, 2026, the vault charged no fee of its own.

Portfolio also lists two more Steakhouse vaults: Steakhouse Prime USDC on Base and Steakhouse Prime USDT on Ethereum. They take no deposits through Moor yet, and the rates and totals shown for them are from 24 December 2026.

The rate shown for USDG is what the vault's share price did over the last 7 days, as a yearly figure. It covers the past and promises nothing about the future. Exposure lists what borrowers put up for their loans, and Liquidity is about what the vault can pay out right now. Your browser reads all of it from the chain through your RPC. Until the first reading arrives, Portfolio lists the USDG vault with its rate and total from 24 December 2026 too. Some apps add rewards for their own customers on top of a vault's rate. Those rewards are not part of the figure here and you do not receive them through Moor.

## Fees

Moor takes 0.20% when you deposit and 0.20% when you withdraw, the normal Private Swap fee. A relayer or network fee comes on top. At the rates of December 2026 the two Moor fees equal about seven weeks of interest, so short stays lose money.

## Risks

- **Loans that go bad.** Borrowers put up collateral. If its price falls too fast and a loan is not repaid, everyone in the vault shares the loss.
- **No cash on hand.** Most of the vault's money is out on loan. If you ask for more than it has, the transaction is refused whole and your private balance stays as it was. Wait, or withdraw less.
- **A falling rate.** The rate follows what borrowers pay and can drop to zero.
- **Code.** Morpho and the vault are contracts Moor did not write. A bug in them could cost you what you deposited.

## What others can see

The amount, the vault and the time are public. The private balance behind them is not. An unusual amount, or depositing and withdrawing the same amount soon after, can still be matched by someone watching. Round amounts are harder to match. If your own wallet sends the transaction, that wallet is visible too.

## Leaving without Moor's Earn

The shares are an ordinary token. You can withdraw them to a wallet and redeem them at the vault directly.
