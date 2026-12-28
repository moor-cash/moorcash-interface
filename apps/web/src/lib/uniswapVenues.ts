import type { ChainId } from './chains';
import type { SwapVenue } from './poolChains';
import { ROBINHOOD_UNISWAP } from './robinhoodVenues';

type UniswapVenue = Omit<Extract<SwapVenue, { kind: 'uniswap' }>, 'kind'>;

/** The same address on every chain. */
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';

/**
 * Uniswap's quoters and routers per chain, from Uniswap's own list (developers.uniswap.org/deployments.json). Checked
 * on chain 2026-12-24: each one names the factory or PoolManager the chain's MoorSwap was deployed with, and the
 * wrapped native coin.
 *
 * SwapRouter02 has no v2 factory on Base and BNB Chain and Ethereum's on OP Mainnet and Arbitrum, so it cannot trade a
 * v2 pool on those four. The leg that pays a relayer (feeRoute.ts) therefore trades v2 pools through `v2Router`, and
 * v3 ones alone through `swapRouter`.
 */
export const UNISWAP: Record<Exclude<ChainId, 'local'>, UniswapVenue> = {
  robinhood: ROBINHOOD_UNISWAP,
  ethereum: {
    weth: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    v2Router: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
    v4Quoter: '0x99bd42B2B22e531f283b7F8a86dFf631EB16A9D1',
    swapRouter: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    universalRouter: '0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85',
    permit2: PERMIT2,
  },
  base: {
    weth: '0x4200000000000000000000000000000000000006',
    quoter: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
    v2Router: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24',
    v4Quoter: '0xE1A6C5803e3c44368b171BD680c7D32dfc92CA47',
    swapRouter: '0x2626664c2603336E57B271c5C0b26F421741e481',
    universalRouter: '0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40',
    permit2: PERMIT2,
  },
  optimism: {
    weth: '0x4200000000000000000000000000000000000006',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    v2Router: '0x4A7b5Da61326A6379179b40d00F57E5bbDC962c2',
    v4Quoter: '0xd673F731EDFe5AaF1bDa7FD43D13Bbb5150B87Ca',
    swapRouter: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    universalRouter: '0xC09255D86DB563cBc11C2fCf4a0C512e160111B4',
    permit2: PERMIT2,
  },
  arbitrum: {
    weth: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    v2Router: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24',
    v4Quoter: '0x8928074CA1b241D8Ec02815881c1Af11E8bC5219',
    swapRouter: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    universalRouter: '0x2d01411773c8C24805306E89A41F7855C3c4Fe65',
    permit2: PERMIT2,
  },
  bnb: {
    weth: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    wrapped: 'WBNB',
    quoter: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077',
    v2Router: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24',
    v4Quoter: '0x95C086d7fE28AdD842ee220fef225a777474d781',
    swapRouter: '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2',
    universalRouter: '0xDc264714F68d84CF29BC605589405E78bDBE7C9f',
    permit2: PERMIT2,
  },
};
