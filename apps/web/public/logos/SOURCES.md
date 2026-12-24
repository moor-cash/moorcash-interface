# Token logo sources

Each file is the image the Uniswap web app (app.uniswap.org) renders for that token, downloaded once,
checked as a real PNG/JPEG and re-encoded to PNG. Fetched 2026-12-16.

| File     | Token (chain, address)                                                   | Source URL                                                                                                                                  |
| -------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| eth.png  | ETH (Ethereum, native)                                                   | https://didcmo2jyrnku.cloudfront.net/assets/eth.png                                                                                         |
| usdc.png | USDC (Ethereum, 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48)              | https://coin-images.coingecko.com/coins/images/6319/large/USDC.png                                                                          |
| usdt.png | USDT (Ethereum, 0xdAC17F958D2ee523a2206206994597C13D831ec7)              | https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xdAC17F958D2ee523a2206206994597C13D831ec7/logo.png |
| dai.png  | DAI (Ethereum, 0x6B175474E89094C44Da98b954EedeAC495271d0F)               | https://coin-images.coingecko.com/coins/images/9956/large/Badge_Dai.png                                                                     |
| wbtc.png | WBTC (Ethereum, 0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599)              | https://coin-images.coingecko.com/coins/images/7598/large/WBTCLOGO.png                                                                      |
| usdg.png | USDG (Ethereum, 0xe343167631d89B6Ffc58B88d6b7fB0228795491D)              | https://coin-images.coingecko.com/coins/images/51281/large/GDN_USDG_Token_200x200.png                                                       |
| arb.png  | ARB (Arbitrum, 0x912CE59144191C1204E64559FE8253a0e49E6548)               | https://coin-images.coingecko.com/coins/images/16547/large/arb.jpg                                                                          |
| op.png   | OP (Optimism, 0x4200000000000000000000000000000000000042)                | https://coin-images.coingecko.com/coins/images/25244/large/Token.png                                                                        |
| bnb.png  | BNB (BNB Chain, native)                                                  | https://assets.coingecko.com/coins/images/825/large/bnb-icon2_2x.png                                                                        |
| uni.png  | UNI (Ethereum, 0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984)               | https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984/logo.png |
| link.png | LINK (Ethereum, 0x514910771AF9Ca656af840dff83E8264EcF986CA)              | https://coin-images.coingecko.com/coins/images/877/large/Chainlink_Logo_500.png                                                             |
| aave.png | AAVE (Ethereum, 0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9)              | https://coin-images.coingecko.com/coins/images/12645/large/aave-token-round.png                                                             |
| pepe.png | PEPE (Ethereum, 0x6982508145454Ce325dDbE47a25d4ec3d2311933)              | https://coin-images.coingecko.com/coins/images/29850/large/pepe-token.jpeg                                                                  |
| aapl.png | AAPL stock (Robinhood Chain, 0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9) | https://coin-images.coingecko.com/coins/images/55586/large/Ticker_AAPL__Company_Name_Apple_Inc.__size_200x200_2x.png                        |
| tsla.png | TSLA stock (Robinhood Chain, 0x322F0929c4625eD5bAd873c95208D54E1c003b2d) | https://coin-images.coingecko.com/coins/images/55826/large/Ticker_TSLA__Company_Name_Tesla_Inc.__size_200x200_2x.png                        |
| nvda.png | NVDA stock (Robinhood Chain, 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC) | https://coin-images.coingecko.com/coins/images/55770/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png                       |

Stock tokens: on Robinhood Chain the Uniswap app shows the same Robinhood feather image for every stock, so the
company logo is the one the Uniswap app shows for the same stock in its search results. The Robinhood Chain
addresses above were checked on chain (symbol() via https://rpc.mainnet.chain.robinhood.com).

## Processing

aapl.png, tsla.png, nvda.png and link.png: the square backdrop of the source image was removed and the mark recoloured in the brand colour (Apple #111111, Tesla #E31937, NVIDIA #76B900, Chainlink #2A5ADA), so the logo stands alone on the page. arb.png: the black backdrop around the hexagon was removed. The unprocessed originals are the source URLs above.

## Added 2026-12-16 from the Uniswap token list (https://tokens.uniswap.org, logoURI, large size)

| File      | Token (Ethereum address)                           | Source URL                                                                                                                                  |
| --------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| mkr.png   | MKR (0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2)   | https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2/logo.png |
| crv.png   | CRV (0xD533a949740bb3306d119CC777fa900bA034cd52)   | https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xD533a949740bb3306d119CC777fa900bA034cd52/logo.png |
| shib.png  | SHIB (0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE)  | https://assets.coingecko.com/coins/images/11939/large/shiba.png                                                                             |
| comp.png  | COMP (0xc00e94Cb662C3520282E6f5717214004A7f26888)  | https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xc00e94Cb662C3520282E6f5717214004A7f26888/logo.png |
| grt.png   | GRT (0xc944E90C64B2c07662A292be6244BDf05Cda44a7)   | https://assets.coingecko.com/coins/images/13397/large/Graph_Token.png                                                                       |
| sushi.png | SUSHI (0x6B3595068778DD592e39A122f4f5a5cF09C90fE2) | https://assets.coingecko.com/coins/images/12271/large/512x512_Logo_no_chop.png                                                              |
| 1inch.png | 1INCH (0x111111111117dC0aa78b770fA6A738034120C302) | https://assets.coingecko.com/coins/images/13469/large/1inch-token.png                                                                       |
| yfi.png   | YFI (0x0bc529c00C6401aEF6D220BE8C6Ea1667F6Ad93e)   | https://assets.coingecko.com/coins/images/11849/large/yfi-192x192.png                                                                       |
| bal.png   | BAL (0xba100000625a3754423978a60c9317c58a424e3D)   | https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xba100000625a3754423978a60c9317c58a424e3D/logo.png |
| matic.png | MATIC (0x7D1AfA7B718fb893dB30A3aBc0Cfc608AaCfeBB0) | https://assets.coingecko.com/coins/images/4713/large/matic-token-icon.png                                                                   |

## Served files

The PNGs listed above are the kept originals. The app serves `<name>.webp` next to each one: the same image scaled to
192 px (enough for the largest coin, about 96 px, on a 2x screen) and re-encoded as WebP, about 5 KB each instead of
8-70 KB. The ghost in `/brand` follows the same rule: `moor-ghost.webp` (256 px) and `moor-ghost-96.webp` are built
from the PNGs beside them. To regenerate, resize the original with Lanczos and save WebP at quality 86.

## Background cleanup (2026-12-17)

- crv, usdt, wbtc: the white square around the mark was made transparent (flood fill from the edges, soft edge), so they sit cleanly on the dark theme.
- bal, pepe: cropped to a circle; bal keeps its white disc because the mark itself is black.

The `soft/` folder holds blurred copies of the hero logos, made by `apps/web/scripts/soften-logos.mjs`.

## `tokens/`: the app's token list (2026-12-22, CoinGecko)

Every token the app lists wears CoinGecko's image, 192 px WebP. ETH is the exception: it wears the blue disc of its network (eth.webp above), which stays clear on a white row. USDT is set on a white disc; WBTC is cut to a circle. Robinhood's stock tokens share one image on CoinGecko, so they wear the company or fund logo from CoinGecko's page for the same stock issued by Ondo, cropped to a full disc.

| File         | Token   | Source URL                                                                                   |
| ------------ | ------- | -------------------------------------------------------------------------------------------- |
| aapl.webp    | AAPL    | https://coin-images.coingecko.com/coins/images/68616/large/aaplon_160x160.png                |
| amc.webp     | AMC     | https://coin-images.coingecko.com/coins/images/71400/large/amcon_160x160.png                 |
| amd.webp     | AMD     | https://coin-images.coingecko.com/coins/images/68589/large/amdon_160x160.png                 |
| bnb.webp     | BNB     | https://coin-images.coingecko.com/coins/images/825/large/bnb-icon2_2x.png                    |
| cashcat.webp | CASHCAT | https://coin-images.coingecko.com/coins/images/102174280/large/cashcat-logo.jpg              |
| cbbtc.webp   | cbBTC   | https://coin-images.coingecko.com/coins/images/40143/large/cbbtc.webp                        |
| coin.webp    | COIN    | https://coin-images.coingecko.com/coins/images/68612/large/coinon_160x160.png                |
| crcl.webp    | CRCL    | https://coin-images.coingecko.com/coins/images/68595/large/crclon_160x160.png                |
| dai.webp     | DAI     | https://coin-images.coingecko.com/coins/images/9956/large/Badge_Dai.png                      |
| eth.webp     | ETH     | https://coin-images.coingecko.com/coins/images/279/large/ethereum.png                        |
| gld.webp     | GLD     | https://coin-images.coingecko.com/coins/images/71467/large/gldon_160x160.png                 |
| googl.webp   | GOOGL   | https://coin-images.coingecko.com/coins/images/68606/large/googlon_160x160.png               |
| meta.webp    | META    | https://coin-images.coingecko.com/coins/images/68645/large/metaon_160x160.png                |
| mstr.webp    | MSTR    | https://coin-images.coingecko.com/coins/images/68530/large/mstron_160x160.png                |
| nvda.webp    | NVDA    | https://coin-images.coingecko.com/coins/images/68623/large/nvdaon_160x160.png                |
| pons.webp    | PONS    | https://coin-images.coingecko.com/coins/images/102174571/large/jhitvkisdq8fhxvimdkpcw7y3dx5. |
| qqq.webp     | QQQ     | https://coin-images.coingecko.com/coins/images/68654/large/qqqon_160x160.png                 |
| spcx.webp    | SPCX    | https://coin-images.coingecko.com/coins/images/102173730/large/spcxon.png                    |
| spy.webp     | SPY     | https://coin-images.coingecko.com/coins/images/68655/large/spyon_160x160.png                 |
| tsla.webp    | TSLA    | https://coin-images.coingecko.com/coins/images/68628/large/tslaon_160x160.png                |
| usdc.webp    | USDC    | https://coin-images.coingecko.com/coins/images/6319/large/USDC.png                           |
| usdg.webp    | USDG    | https://coin-images.coingecko.com/coins/images/51281/large/GDN_USDG_Token_200x200.png        |
| usdt.webp    | USDT    | https://coin-images.coingecko.com/coins/images/325/large/Tether.png                          |
| wbtc.webp    | WBTC    | https://coin-images.coingecko.com/coins/images/7598/large/WBTCLOGO.png                       |

## Lending (`lending/`, added 2026-12-24)

Served as the SVG files below, unchanged, after checking that they hold no scripts or outside links. The tokens are the
collateral of the Earn vault on Robinhood Chain and are matched by address, never by name.

| File           | What it marks                                          | Source URL                                             |
| -------------- | ------------------------------------------------------ | ------------------------------------------------------ |
| usde.svg       | USDe (0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34)      | https://cdn.morpho.org/assets/logos/usde.svg           |
| syrupusdg.svg  | syrupUSDG (0x40858070814a57FdF33a613ae84fE0a8b4a874f7) | https://cdn.morpho.org/assets/logos/syrupusdg.svg      |
| mglo.svg       | mGLO (0xFEd493F38c1aAcb4EA4e6A11F8b9287849EE0096)      | https://cdn.morpho.org/assets/logos/mglo.svg           |
| spusdg.svg     | spUSDG (0xde770c84FE66E063336b31737cFE9790f18c4087)    | https://cdn.morpho.org/assets/logos/spusdg.svg         |
| morpho.svg     | Morpho                                                 | https://cdn.morpho.org/assets/logos/morpho.svg         |
| steakhouse.svg | Steakhouse Financial, the vault's curator              | https://cdn.morpho.org/v2/assets/images/steakhouse.svg |
