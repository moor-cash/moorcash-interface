import { base58 } from '@scure/base';

import { toHex } from '../bytes';
import type { SolanaAddress } from './address';
import type { VenueName } from './venues/venue';

/** A token Moor lists on Solana besides SOL, with the pools its swaps go through. */
export interface ListedToken {
  symbol: string;
  name: string;
  mint: SolanaAddress;
  /** The mint as people and price feeds write it. */
  base58: string;
  decimals: number;
  tokenProgram: SolanaAddress;
  pools: readonly { venue: VenueName; address: SolanaAddress }[];
}

// This list is in the first download of the app, so it takes nothing from the modules that know the curve.
const at = (text: string): SolanaAddress => toHex(base58.decode(text));
const CLASSIC = at('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const NEWER = at('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');

const listed = (
  symbol: string,
  name: string,
  mint: string,
  decimals: number,
  pools: readonly [VenueName, string][],
  tokenProgram = CLASSIC,
): ListedToken => ({
  ...{ symbol, name, decimals, tokenProgram },
  mint: at(mint),
  base58: mint,
  pools: pools.map(([venue, address]) => ({ venue, address: at(address) })),
});

/**
 * The top coins of Solana: worth over $100M, traded for over $5M a day, and losing under 1% on a $1,000 swap through
 * Raydium when they were picked (2026-12-31). Each has its pools against SOL and USDC that held over $10,000.
 * They are written down because the address of an AMM v4 pool does not follow from its tokens, and because a server that
 * is asked about a pair learns what somebody is about to swap.
 */
export const LISTED_TOKENS: readonly ListedToken[] = [
  listed('USDC', 'USD Coin', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 6, [
    ['amm4', '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2'],
    ['clmm', '3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv'],
    ['clmm', '2QdhepnKRTLjjSqPL1PtKNwqrUkoLee5Gqs8bvZhRdMv'],
    ['clmm', '8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj'],
  ]),
  listed('USDT', 'Tether USD', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 6, [
    ['amm4', '7XawhbbxtsRcQA8KTkHT9f9nc6d69UwqCDh6U5EEbEmX'],
    ['clmm', '3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF'],
    ['clmm', '6kT4MhDqKrkWikaGpFCvYsk45BUKXEe2gTpNGAR1YcjS'],
    ['clmm', 'BZtgQEyS6eXUXicYPHecYQ7PybqodXQMvkjUbP4R8mUU'],
    ['amm4', '7TbGqz32RsuwXbXY7EyBCiAnMbJq1gm1wKmfjQjuwoyF'],
  ]),
  listed('USD1', 'World Liberty Financial USD', 'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB', 6, [
    ['clmm', 'AQAGYQsdU853WAKhXM79CgNdoyhrRwXvYHX6qrDyC1FS'],
    ['clmm', 'BCDdHonby65iduz3Ev3c9v5XjNkzyu5e56KRFHpBM4T9'],
  ]),
  listed('EURC', 'Euro Coin', 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr', 6, [
    ['clmm', 'AwaVyGAF3N6K4YRUJk55Ui1GquKhKdD6vTCmVvCzXpKf'],
    ['clmm', '2zVV22uNWdJNmkXpj5vCrMzwHGBoJdsyV7qACh29sK1w'],
  ]),
  listed('WBTC', 'Wrapped Bitcoin', '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', 8, [
    ['clmm', 'HCfytQ49w6Dn9UhHCqjNYTZYQ6z5SwqmsyYYqW4EKDdA'],
    ['clmm', '4nFbdT7DeXATvaRZfR3WqALGJnogMjqe9vf2H6C1WXBr'],
  ]),
  listed('JitoSOL', 'Jito Staked SOL', 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', 9, [
    ['clmm', '2uoKbPEidR7KAMYtY4x7xdkHXWqYib5k4CutJauSL3Mc'],
  ]),
  listed('JUP', 'Jupiter', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', 6, [
    ['clmm', 'EZVkeboWeXygtq8LMyENHyXdF5wpYrtExRNH9UwB1qYw'],
  ]),
  listed('RAY', 'Raydium', '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', 6, [
    ['amm4', 'AVs9TA4nWDzfPJE9gGVNJMVhcQy3V9PGazuz33BfG2RA'],
    ['clmm', '2AXXcN6oN9bBT5owwmTH53C7QHUXvhLeu718Kqt8rvY2'],
    ['clmm', 'Enfoa5Xdtirwa46xxa5LUVcQWe7EUb2pGzTjfvU7EBS1'],
    ['amm4', '6UmmUiYoBjSrhakAobJw8BvkmJtDVxaeBtbt7rxWo1mg'],
    ['clmm', '61R1ndXxvsWXXkWSyNkCxnzwd3zUNB8Q2ibmkiLPC8ht'],
    ['clmm', '7DFVkReyQT52W1ocZ6Xuva1QSqa6KeGuk9boGALi9C4H'],
  ]),
  listed(
    'PUMP',
    'Pump',
    'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn',
    6,
    [
      ['clmm', '45ssPkUQs1ssbeDqxD2mZrMdJYAXF7GyQyhS5xDXuWC5'],
      ['clmm', 'Dwgaka8QiSkFQ3bGXhZpmncM63DwhjK5zzQRiqt9WA8K'],
    ],
    NEWER,
  ),
  listed('PYTH', 'Pyth Network', 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', 6, [
    ['clmm', '9n3dSLrERZQp95dHXywft7xV8D8xnGFLaUHtEhQVaXaC'],
  ]),
  listed('WIF', 'dogwifhat', 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', 6, [
    ['amm4', 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx'],
  ]),
  listed('TRUMP', 'Official Trump', '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', 6, [
    ['clmm', 'CRoTdDUM3NJGbuvB7Vr9rhmRxnSswMjnTLC1ANjhwsdq'],
    ['clmm', 'GQsPr4RJk9AZkkfWHud7v4MtotcxhaYzZHdsPCg9vNvW'],
  ]),
];
