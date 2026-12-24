# Privacy Policy

Last Updated: December 24, 2026

## Introduction

This Privacy Policy explains what happens to information about you when you use the Moor app (the "Interface"), including the documentation, Privacy Policy and Terms of Use pages inside it (together, the "Services"). "Moor", "we", "us" and "our" mean the Moor contributors, the people who write and publish the Moor software. Moor is not a company and has no legal entity.

The Moor smart contracts that run on public blockchains (the "Protocol") are not part of the Services. Once deployed, nobody runs them, us included, so this policy does not cover them. It does explain what the Protocol makes public, because that matters to your privacy.

Moor is live on Robinhood Chain. The other chains are not open yet. This policy describes the Interface as it is built today, and we will update it before anything changes.

## Summary

- The Interface runs in your browser and keeps what it needs on your device. The only server we plan to run is one relayer, which has not started yet. Once it does, it will see the IP address and timing of the requests it serves and keep no logs of them.
- We have no accounts, no sign-up, no email list, no analytics in the app, no advertising and no cookies.
- Your browser also talks directly to services we do not run: blockchain nodes, a price feed, a trading volume feed, other relayers and the web host that serves the files. Each of them can see your IP address.
- Anything you do on a blockchain is public and permanent. Moor hides some links between transactions, not all of them.
- Because we hold no personal data, there is nothing for us to sell, share, hand over or delete.

## 1.0 What information we collect

### 1.1 Information you provide

The Services have no forms, no sign-up and no contact address that sends information to us. If you open an issue or a discussion on GitHub at https://github.com/moor-cash, what you write is public on GitHub and handled under GitHub's own terms and privacy statement. Do not post wallet addresses, transaction details or anything else you want to keep private there.

### 1.2 Information collected automatically

We collect nothing automatically. The Interface does not send your wallet address, balances, keys or transaction history to us. The one server we plan to run is a relayer, and it will receive only what section 1.3 describes, when the Interface picks it to send a transaction for you.

The Interface does keep some information in your own browser so it works after a reload. It stays on your device and never reaches us:

| What                                                                                                                                         | Where                | Why                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------- |
| Your settings: price protection, who sends private transactions, a pinned relayer, a custom RPC address, hidden balances, the auto-lock time | `localStorage`       | So your choices survive a reload                                                                      |
| Light or dark theme, and whether you have seen the intro                                                                                     | `localStorage`       | Display only                                                                                          |
| Your private balance cache: the notes you own, the parts of the pool's record the Interface has read, what you have sent and swapped         | IndexedDB, encrypted | So the Interface does not have to read the whole chain again each time                                |
| While your private balance is open: its key root, sealed under a browser key that cannot be exported                                         | `sessionStorage`     | So a reload of the tab opens it without a new signature; deleted when the tab closes or the app locks |
| Tokens you added by address, and tokens found in the pool: each one's address, symbol, name and decimals                                     | `localStorage`       | So those tokens stay in your lists after a reload                                                     |
| Trading volume of the listed tokens, the same for everyone                                                                                   | `localStorage`       | So the token list opens in order without asking again                                                 |
| For transactions sent from this device: the hash, block and fees, and who sent it                                                            | `localStorage`       | So History still shows them after a reload                                                            |
| The name of the wallet that connected last, and for each wallet address that signed in, a tag of its signature that cannot rebuild any key   | `localStorage`       | So a reload reconnects, and a later sign-in asks for one signature instead of two                     |
| Which notices you have read or closed                                                                                                        | `localStorage`       | So they do not come back                                                                              |
| Public addresses of relayers that skipped their stake burn                                                                                   | `localStorage`       | So the Interface stops offering them                                                                  |

The private balance cache is encrypted with a key derived from your viewing keys. Someone who copies the database file without your keys sees only ciphertext.

The web host that serves the Interface can see your IP address and which files your browser asked for, like any web server. The host is Cloudflare ([privacy policy](https://www.cloudflare.com/privacypolicy/)). It shows us traffic totals counted on its own servers, such as the number of requests per country. Nothing is added to the page for that.

### 1.3 Information seen by third-party services

The Interface contacts other parties to do its job. Apart from our own relayer, none of them is run by Moor, and each follows its own privacy practices. The Interface sends no cookies with these requests and tells your browser not to pass on the page address.

- **Blockchain nodes (RPC providers).** To show balances, read the private pool, look up a token you add by address and get swap quotes, the Interface calls a public node for the chain you picked. If that node does not answer within a few seconds, the Interface asks a second public node run by someone else, and that node then sees what the first one would have seen. The Docs name these nodes under Supported chains. Swap quotes come from Uniswap's quoter contracts read through that node, so the node sees which pair and amount you are pricing; no Uniswap or other price service is asked. You can replace the default node with any `https://` node in Settings. The node sees your IP address and every request. When the Interface reads your public wallet balance, the request contains your wallet address. When you send a private transaction, the Interface checks it with the node first and then asks whether it landed, so the node can link your IP address to that transaction even when a relayer sends it. While no node answers, the Interface keeps asking until one does or you close the page.
- **Your wallet.** Your browser wallet (MetaMask, Rabby, Coinbase Wallet or another extension) is separate software with its own policy. When you deposit, or send a private transaction yourself, your wallet sends it through whatever node it is set up to use.
- **The price feed.** About every 30 seconds the Interface asks DefiLlama (`coins.llama.fi`) for token prices in USD. The request names only the tokens Moor lists, never your address and never a token you added. When you open the token list with a mouse, it also asks for the last day of prices of that same whole list, to draw the small charts. DefiLlama sees your IP address.
- **The trading volume feed.** When you open the token list, the Interface asks GeckoTerminal (`api.geckoterminal.com`) how much each listed token traded in the last 24 hours and how much its pools hold. It asks for the whole list, never for what you hold, search for or pick, and keeps the answer in your browser so it asks at most every five minutes. GeckoTerminal sees your IP address.
- **Relayers.** Relayers send private transactions to the chain for you. Anyone can run one. No relayer is running yet, so for now your own wallet sends them. We plan to run one on the same terms as the rest: the Interface will pick it by the same random draw and give it no preference. The Interface asks each listed relayer for its fee list, a request that is the same for every visitor. When you use a relayer, it receives your finished proof and the transaction data, and it sees your IP address. It never receives your keys. Our relayer will see the IP address and timing of each request it serves and keep no logs of them. The relayer list will mark it "Run by Moor"; to avoid it, pin another relayer or send from your own wallet in Settings.
- **Block explorers.** If you open a transaction link, your browser goes to that chain's explorer. We do not open these for you.

We use no analytics service, no advertising pixel, no session recording and no chat or support widget. Fonts and icons are bundled with the Interface and served with it, so no font or icon service is contacted.

### 1.4 Blockchain data

Blockchains are public records that anyone can read, forever. Neither Moor nor anyone else can change or delete them. When you use the Protocol, everyone can see:

- **Deposits:** your wallet address, the token and the amount.
- **Withdrawals:** the receiving address, the token, the amount and the Moor fee.
- **Private Swaps:** the token pair and the amounts in and out.
- **Every pool transaction:** that it used the Moor pool, when it happened, and the relayer's address and fee.
- **Self-sent transactions:** if you send a private transaction from your own wallet instead of through a relayer, your wallet address as the sender.
- **Governance:** tokens you lock, your votes, and the text of any proposal or vote comment you write, each with your wallet address.

These stay hidden inside the pool: who sent to whom, the amount of a Private Send, and which deposit a withdrawal came from. How well they stay hidden depends on how many people use the pool and how you use it. The [How privacy works](/docs/how-privacy-works) page explains this in detail.

## 2.0 How we use your information

### 2.1 Running the Interface

Everything the Interface needs, it handles in your browser: your settings, your encrypted balance cache and your keys while unlocked. We do not receive or use any of it.

### 2.2 Your keys

When you unlock your private balance, your wallet asks you to sign a message called "Moor account key" (in the wallet it reads "Moor account key v1"). It is not a transaction and costs nothing. The Interface turns that signature into the keys that can see and spend your private balance on that chain. Each chain has its own message and its own keys.

Those keys exist only in the page's memory. They are never written to storage and never sent anywhere. They are dropped when you lock the Interface, close the tab, or when auto-lock runs, which is after 15 minutes by default.

### 2.3 Security

The Interface encrypts your local balance cache and keeps your keys out of storage. We do not monitor how you use the Services, and we have no logs of our own to review.

### 2.4 Analytics and improvements

There are no analytics in the Interface. Beyond the traffic totals from our web host (section 1.2), we learn what to improve from public GitHub issues and from people who choose to tell us.

### 2.5 Communications

We do not send emails, newsletters or notifications, and we have no list to send them to. Announcements are posted publicly at https://github.com/moor-cash.

### 2.6 Legal requests

We hold no personal data, so we have none to hand over in response to a legal request. We also cannot freeze, move or reveal funds in the Protocol, because the contracts give nobody that power. Changing the contracts takes a vote of Moor token holders and a 5-day wait, which a legal request to us cannot shortcut.

Nobody from Moor will ever ask you for your wallet's recovery phrase, your private keys or your "Moor account key" signature. Anyone who asks is trying to steal from you.

### 2.7 Legal bases for processing (EEA, UK and Switzerland)

We keep no personal data on our servers. Our relayer, once it runs, handles your IP address only while it sends a transaction you asked for, and keeps no record of it. The items stored in your browser are kept on your own device, only because the Interface cannot work without them, and you can delete them at any time. Where a third party such as an RPC node, relayer, price feed or web host processes your data, it does so as a separate controller under its own policy.

## 3.0 How we share your information

### 3.1 Service providers

We have no service providers that receive your data. The parties your browser contacts are listed in section 1.3. They are not our processors, and we do not pass them anything about you.

### 3.2 Blockchain networks

When you deposit, send, swap or withdraw, the transaction is broadcast to a public blockchain and recorded there permanently. What becomes public is listed in section 1.4. Once a transaction is broadcast, nobody can recall it.

### 3.3 Legal requirements

We have no user data to disclose. If we are asked for information, the honest answer is that we do not have it.

### 3.4 With your consent

We do not share information with anyone, with or without consent, because we do not receive any.

### 3.5 Aggregated data

We do not build aggregated or anonymised statistics about users. Anyone can study the public blockchain, and we cannot stop that.

### 3.6 No sale of personal information

We do not sell personal information. We have none to sell.

## 4.0 Cookies and browser storage

### 4.1 Tracking technologies

The Services use no tracking technologies: no tracking cookies, pixels, web beacons, fingerprinting or session recording.

### 4.2 Browser storage we use

The Interface sets no cookies. The Interface uses `localStorage` and IndexedDB only for the items in the table in section 1.2. That data stays on your device and is never sent to us.

### 4.3 Clearing browser storage

You can delete everything the Interface stores by clearing the Moor app's site data in your browser settings. Your private balance is not lost when you do this. It lives on the blockchain, and the Interface rebuilds the cache the next time you unlock with the same wallet.

## 5.0 Data retention

### 5.1 Retention periods

- **Keys:** in memory only, until you lock, close the tab or auto-lock runs.
- **Settings and the encrypted balance cache:** on your device until you clear them.
- **Web host logs:** kept by Cloudflare under its own policy.
- **Our relayer:** nothing. It keeps no logs of the requests it serves.
- **Third-party services:** kept by each service under its own policy.
- **Blockchain data:** permanent. Nobody can delete it.

## 6.0 International data transfers

We do not transfer your data anywhere, because we keep none of it. The RPC nodes, other relayers, price feed and web host your browser contacts may be in any country, and their own policies apply.

## 7.0 Data security

### 7.1 Security measures

What the Interface does:

- Keeps your keys in memory only, never in storage.
- Encrypts your local balance cache with a key derived from your viewing keys.
- Locks itself after 15 minutes by default, which you can change in Settings.
- Builds every proof in your browser, so your keys never leave your device.
- Bundles its fonts and icons and sets no cookies.

What you need to do:

- Keep your wallet, its recovery phrase and your device secure.
- Only sign the "Moor account key" message in the Moor Interface. Anyone with that signature can see and spend your private balance on that chain.
- Lock the Interface or close the tab when you are done, especially on a shared computer.
- Use your own RPC node or a VPN if you do not want public nodes to see your IP address.

No software is perfectly secure. The [Security](/docs/security) page explains how Moor is built and what it depends on.

## 8.0 Your privacy rights

### 8.1 General rights

Depending on where you live, you may have the right to access, correct, delete or move personal data held about you. We hold none, so there is nothing for us to give you, correct or delete. The data in your browser is under your control: clear the Moor app's site data to remove it. For data held by an RPC node, relayer, the price feed, your wallet or the web host, contact that party.

If you think we hold something about you, open an issue at https://github.com/moor-cash and we will look into it.

### 8.2 California residents

We do not sell or share personal information as the California Consumer Privacy Act defines those terms, and we do not collect the categories of personal information the Act covers. You will not be treated differently for asking about your rights.

### 8.3 EEA, UK and Swiss residents

The rights in section 8.1 apply. Because we keep no personal data on any system we run, our relayer included, we are not able to act on a request beyond confirming that we hold nothing. You may also contact your local data protection authority.

### 8.4 Residents of other U.S. states

Residents of states with their own privacy laws have rights similar to those in section 8.1. Our answer is the same: we hold no personal data about you. If you disagree with how we answered a request, reply on the same GitHub issue and we will review it again.

## 9.0 Marketing communications

We send no marketing of any kind, so there is nothing to opt out of.

## 10.0 Third-party links and services

The Services link to and rely on services we do not run, such as block explorers, RPC nodes, the price feed, relayers other than ours, Uniswap and your wallet. This policy does not cover them. Read their policies before you use them.

## 11.0 Children's privacy

The Services are not meant for anyone under 18. We collect no data, so we hold none about children either.

## 12.0 Changes to this Privacy Policy

If the Interface starts handling data differently, we will update this page and the "Last Updated" date before that version is published. Changes are also visible in the public history of the Moor repositories.

## 13.0 Do Not Track signals

The Services do not track you, so a Do Not Track signal changes nothing about how they behave.

## 14.0 Contact us

Moor has no email address and no mailing address. To ask about this policy, open an issue or reach the contributors at https://github.com/moor-cash. Report security problems privately through the repository's Security tab, not in a public issue.

## 15.0 Additional information

### 15.1 Pseudonymous addresses

Wallet addresses and Moor addresses do not carry your name, but they are not anonymous. Anyone who links an address to you, for example through an exchange account, can follow its public activity on the chain. The Interface makes a fresh Moor address whenever you ask, so you can give a different one to each person who pays you.

### 15.2 Automated decision-making

We make no automated decisions about you. When the Interface picks a relayer, it draws one at random from those near the cheapest fee, weighted by stake. Our own relayer is in that draw on the same terms as every other. Nothing about you goes into it. Chain operators and relayers make their own decisions about which transactions to send. On Robinhood Chain, for example, the chain operator screens transactions and can block or delay them. That is outside our control.

Questions about this policy go to https://github.com/moor-cash.
