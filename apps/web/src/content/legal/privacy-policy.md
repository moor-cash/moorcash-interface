# Privacy Policy

Last Updated: January 1, 2027

## Introduction

This Privacy Policy explains what happens to information about you when you use the Moor app (the "Interface"), including the documentation, Privacy Policy and Terms of Use pages inside it (together, the "Services"). "Moor", "we", "us" and "our" mean the Moor contributors, the people who write and publish the Moor software. Moor is not a company and has no legal entity.

The Moor smart contracts that run on public blockchains (the "Protocol") are not part of the Services. Once deployed, nobody runs them, us included, so this policy does not cover them. It does explain what the Protocol makes public, because that matters to your privacy.

Moor is live on Robinhood Chain, Base, Ethereum, BNB Chain and Solana. This policy describes the Interface as it is built today, and we will update it before anything changes.

## Summary

<!-- with usernames -->

- The Interface runs in your browser and keeps what it needs on your device. We run three small servers and one relayer. The servers are for optional usernames, for saying whether Moor is working, and for opening a private balance fast once a pool is large. None of them keeps your IP address.
- If you set a username, our server keeps the name, a fingerprint of your Moor address and a signature, and publishes them. It never keeps the address itself.
- Once a pool is large, our server keeps an encrypted copy of your private balance cache. We cannot open it or tell whose it is.
- We have no accounts, no email list, no analytics in the app, no advertising and no cookies.
- Your browser also talks directly to services we do not run: blockchain nodes, a price feed, a trading volume feed, other relayers and the web host that serves the files. Each of them can see your IP address.
- Anything you do on a blockchain is public and permanent. Moor hides some links between transactions, not all of them.
- We do not sell what we hold. A username is permanent, so choose one you are happy to keep.

<!-- without usernames -->

- The Interface runs in your browser and keeps what it needs on your device. We run two small servers and one relayer. The servers are for saying whether Moor is working and for opening a private balance fast once a pool is large. The relayer sees the IP address and timing of the requests it serves. None of them keeps your IP address.
- Once a pool is large, our server keeps an encrypted copy of your private balance cache. We cannot open it or tell whose it is.
- We have no accounts, no sign-up, no email list, no analytics in the app, no advertising and no cookies.
- Your browser also talks directly to services we do not run: blockchain nodes, a price feed, a trading volume feed, other relayers and the web host that serves the files. Each of them can see your IP address.
- Anything you do on a blockchain is public and permanent. Moor hides some links between transactions, not all of them.
- We hold nothing about you that anyone could read, so there is nothing for us to sell or share.

<!-- end -->

## 1.0 What information we collect

### 1.1 Information you provide

<!-- with usernames -->

The only thing you can give us is a username, which is optional (section 1.5). The Services have no other form and no contact address that sends information to us. If you open an issue or a discussion on GitHub at https://github.com/moor-cash, what you write is public on GitHub and handled under GitHub's own terms and privacy statement. Do not post wallet addresses, transaction details or anything else you want to keep private there.

<!-- without usernames -->

The Services have no forms, no sign-up and no contact address that sends information to us. If you open an issue or a discussion on GitHub at https://github.com/moor-cash, what you write is public on GitHub and handled under GitHub's own terms and privacy statement. Do not post wallet addresses, transaction details or anything else you want to keep private there.

<!-- end -->

### 1.2 Information collected automatically

<!-- with usernames -->

We collect nothing automatically. The Interface does not send your wallet address, balances, keys or transaction history to us. Our usernames server receives what section 1.5 describes, our sync server what section 1.6 describes, and our status server only what section 1.3 describes. So does our relayer, when it sends a transaction for you.

<!-- without usernames -->

We collect nothing automatically. The Interface does not send your wallet address, balances, keys or transaction history to us. Our sync server receives what section 1.6 describes, and our status server only what section 1.3 describes. So does our relayer, when it sends a transaction for you.

<!-- end -->

The Interface does keep some information in your own browser so it works after a reload. It stays on your device. The one part that reaches us is the encrypted copy that section 1.6 describes:

| What                                                                                                                                         | Where                     | Why                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your settings: price protection, who sends private transactions, a pinned relayer, a custom RPC address and the chain it serves, hidden balances, the auto-lock time | `localStorage`            | So your choices survive a reload                                                                                                                   |
| Light or dark theme, and whether you have seen the intro                                                                                     | `localStorage`            | Display only                                                                                                                                       |
| Your private balance cache: the notes you own, the parts of the pool's record the Interface has read, what you have sent and swapped         | IndexedDB, encrypted      | So the Interface does not have to read the whole chain again each time                                                                             |
| The Moor addresses a Private Swap still has to pay, and how much                                                                             | IndexedDB, encrypted      | So they are paid even if you close the page halfway; deleted once everyone is paid or you choose not to                                            |
| For each wallet that opened its private balance here: its key root, encrypted under a key that this browser keeps                            | `localStorage`, IndexedDB | So the same wallet opens it again without a new signature; deleted when you press Lock now, when auto-lock runs, or when you clear the site's data |
| Tokens you added by address, and tokens found in the pool: each one's address, symbol, name and decimals                                     | `localStorage`            | So those tokens stay in your lists after a reload                                                                                                  |
| Trading volume of the listed tokens, the same for everyone                                                                                   | `localStorage`            | So the token list opens in order without asking again                                                                                              |
| For transactions sent from this device: the hash, block and fees, and who sent it                                                            | `localStorage`            | So History still shows them after a reload                                                                                                         |
| The name of the wallet that connected last, and for each wallet address whose keys were checked, a tag that cannot rebuild any key           | `localStorage`            | So a reload reconnects, and the check that your wallet can reopen its private balance runs once                                                    |
| Which notices you have read or closed, and the latest payment you have seen in each wallet's History                                         | `localStorage`            | So they do not come back                                                                                                                           |
| Public addresses of relayers that skipped their stake burn                                                                                   | `localStorage`            | So the Interface stops offering them                                                                                                               |
| When a page last moved to a newer version by itself, and which tab was open                                                                  | `sessionStorage`          | So it opens where you were and never moves twice in a row; gone when you close the tab                                                             |

The private balance cache is encrypted with a key derived from your viewing keys. Someone who copies the database file without your keys sees only ciphertext.

The web host that serves the Interface can see your IP address and which files your browser asked for, like any web server. The host is Cloudflare ([privacy policy](https://www.cloudflare.com/privacypolicy/)). It shows us traffic totals counted on its own servers, such as the number of requests per country. Nothing is added to the page for that. While a page is open, the Interface asks the host every few minutes whether a newer version is out. It loads that version by itself once you have left the page alone and nothing is in progress.

### 1.3 Information seen by third-party services

<!-- with usernames -->

The Interface contacts other parties to do its job. Apart from our own usernames server, status server, sync server and relayer, none of them is run by Moor, and each follows its own privacy practices. The Interface sends no cookies with these requests and tells your browser not to pass on the page address.

<!-- without usernames -->

The Interface contacts other parties to do its job. Apart from our own status server, sync server and relayer, none of them is run by Moor, and each follows its own privacy practices. The Interface sends no cookies with these requests and tells your browser not to pass on the page address.

<!-- end -->

- **Blockchain nodes (RPC providers).** To show balances, read the private pool, look up a token you add by address and get swap quotes, the Interface calls a public node for the chain you picked. If that node does not answer within a few seconds, the Interface asks a second public node run by someone else, and that node then sees what the first one would have seen. If you have yet to sign for your private balance, the Interface reads the past transactions of the pool on the chain you picked as soon as your wallet is connected, the same ones for everyone, so that the balance opens sooner after you sign. If this browser has opened the balance before, the Interface reads on from the block it saved last, so the node can see roughly when that was. While your private balance is open, the Interface keeps reading each open pool's newest blocks from these nodes, the same blocks for everyone, so that a payment to you shows up by itself. Before a pool transaction counts toward your balance on any chain but Solana, the Interface asks a second node, run by someone else, for the same transaction and compares the answers. That node sees your IP address and which pool transactions were asked for, which are the same for everyone who reads those blocks. With the list of section 1.6, the Interface asks both nodes only for the parts of the record that hold your transactions, about 200 transactions each, and for some other parts as cover. Someone who runs such a node could compare those parts with the public record and guess which wallet your IP address belongs to, most easily if you deposited or withdrew several times. On Solana the Interface checks what it has read against a running hash in the pool's own account, and asks no second node to compare. Most public Solana nodes drop a transaction after about a day, so the Interface gets older ones from the relayer, and from a public node that keeps them all when some are still missing. Which ones it asks for depends on when this browser last read the pool, not on which are yours. The Docs name these nodes under Supported chains. Swap quotes come from Uniswap's quoter contracts read through that node, so the node sees which pair and amount you are pricing; no Uniswap or other price service is asked. On Solana the Interface reads the accounts of Raydium's pools through the node and works out the price in your browser, so the node sees which pools you are pricing. If you are paid in a token this browser does not know, the Interface asks the node about it together with other unlisted tokens in the pool. You can replace the default node with any `https://` node in Settings. No second node is asked then, and no relayer is asked for past transactions. The node sees your IP address and every request. When the Interface reads your public wallet balance, the request contains your wallet address. When you send a private transaction, the Interface checks it with the node first and then asks whether it landed, so the node can link your IP address to that transaction even when a relayer sends it. While no node answers, the Interface keeps asking until one does or you close the page.
- **Your wallet.** Your browser wallet (MetaMask, Rabby, Coinbase Wallet or another extension) is separate software with its own policy. When you deposit, or send a private transaction yourself, your wallet sends it through whatever node it is set up to use.
- **The price feed.** About every 30 seconds the Interface asks DefiLlama (`coins.llama.fi`) for token prices in USD. This request names only the tokens Moor lists, never your address and never a token you added. When you open the token list with a mouse, it also asks for the last day of prices of that same whole list, to draw the small charts. DefiLlama sees your IP address.
- **The trading volume feed.** When you open the token list, the Interface asks GeckoTerminal (`api.geckoterminal.com`) how much each listed token traded in the last 24 hours and how much its pools hold. It asks for the whole list, never for what you hold, search for or pick, and keeps the answer in your browser so it asks at most every five minutes. GeckoTerminal sees your IP address.
- **Our status server.** While a page is open, the Interface now and then asks `status.moor.cash`, which we run on Cloudflare, whether Moor is working. The answer colours the signal bars beside Network in the footer. The request is the same for every visitor. The server sees your IP address while it answers and keeps nothing about the request.
- **Relayers.** Relayers send private transactions to the chain for you. We run one, and for now it is the only one. Others can join once the relayer registry is deployed; the Interface will then pick ours by the same random draw as the rest and give it no preference. The Interface asks each relayer for its fee list, a request that is the same for every visitor. When you use a relayer, it receives your finished proof and the transaction data, and it sees your IP address. On Solana, the Interface also asks the relayer where a token trades that Moor does not list, so the relayer sees that token's address and your IP address. It also asks the relayer for the pool's past transactions, from a rounded starting point that does not tell exactly how far this browser had read. Our relayer looks the token up in Raydium's public list (`api-v3.raydium.io`); Raydium sees our relayer asking, not you. It never receives your keys. Our relayer sees the IP address and timing of each request it serves and keeps no logs of them. To keep a private transaction from it, send from your own wallet in Settings, or pin another relayer once there is one. On Solana the Interface asks a relayer for past transactions and for where an unlisted token trades even then. If you set a Solana node of your own, the past transactions come from that node alone.
- **Block explorers.** If you open a transaction link, your browser goes to that chain's explorer. We do not open these for you.

<!-- with swaps to solana -->

If you swap to a Solana wallet, one more party is involved: deBridge, the bridge that carries the money. While you fill in the swap, the Interface asks `dln.debridge.finance` for a price, and again about once a minute. The request names the chain, the token and the amount rounded to its first two digits, and no address of yours. deBridge sees your IP address. For a token whose price it does not have yet, the Interface asks DefiLlama too, which then sees that token's address and your IP address. When you enter or connect the Solana wallet that is to receive the money, the Interface asks a public Solana node whether that address can take it. That happens before you confirm, so the node sees the wallet's address and your IP address even if you never make the swap. After you confirm, the Interface asks public Solana nodes whether the money has arrived, so such a node can link your IP address to the swap. Both questions go to public nodes even if you have set a node of your own. If you cancel a swap that nobody filled, the Interface names it to deBridge, which can then link it to your IP address too.

<!-- end -->

<!-- with swaps between chains -->

If you swap to a token on another chain, the bridges that can carry it are involved: Relay, deBridge, Mayan and LI.FI. While you fill in the swap, the Interface asks our price server (`quotes.moor.cash`) about once a minute, and that server asks the bridges. The request names the two chains, the two tokens and the amount rounded to its first two digits, and no address of yours. Our server sees your IP address while it answers, counts for a minute how often it asked so that nobody floods the bridges, and keeps neither the address nor the request. The bridges see our server and not you. After you confirm, if Relay or LI.FI was chosen, our server also passes on the exact amount and the two one-time accounts of that swap. With deBridge and Mayan your browser writes the order itself and nothing more is asked. The relayer keeps the signed last step of your swap until it has been sent or eight days have passed, then deletes it.

<!-- end -->

We use no analytics service, no advertising pixel, no session recording and no chat or support widget. Fonts and icons are bundled with the Interface and served with it, so no font or icon service is contacted.

### 1.4 Blockchain data

Blockchains are public records that anyone can read, forever. Neither Moor nor anyone else can change or delete them. When you use the Protocol, everyone can see:

- **Deposits:** your wallet address, the token and the amount.
- **Withdrawals:** the receiving address, the token, the amount and the Moor fee.
- **Private Swaps:** the token pair and the amounts in and out.
- **Every pool transaction:** that it used the Moor pool, when it happened, and the relayer's address and fee.
- **Self-sent transactions:** if you send a private transaction from your own wallet instead of through a relayer, your wallet address as the sender.
- **Governance:** tokens you lock, your votes, and the text of any proposal or vote comment you write, each with your wallet address.

<!-- with swaps to solana -->

A swap to a Solana wallet also shows, on both chains, that the money came from Moor, the token and amount that left the pool, the Solana wallet it went to and what that wallet received.

<!-- end -->

These stay hidden inside the pool: who sent to whom, the amount of a Private Send, and which deposit a withdrawal came from. How well they stay hidden depends on how many people use the pool and how you use it. The [How privacy works](/docs/how-privacy-works) page explains this in detail.

<!-- with usernames -->

### 1.5 Usernames

A username is a name people can check before they pay your Moor address. You do not need one. We run the usernames server at `names.moor.cash`, hosted by Cloudflare.

- **What we keep and publish:** the name, the chain, a fingerprint of your Moor address and a signature that proves the name belongs to it. Anyone can download this list. Nobody can turn a fingerprint back into an address, but anyone who already has your Moor address can find its name.
- **What the server sees and does not keep:** your full Moor address and IP address while it handles a request to set a name, and your IP address when the Interface checks whether a name is free or loads the list. It counts requests per IP address in memory to limit abuse, and keeps no logs. Cloudflare sees your IP address too.
- **Looking up a name:** the Interface downloads the whole list for the chain and searches it on your device. We never learn which address you looked up. The names of addresses you paid are kept only in your encrypted private balance cache.
- **Using one name on two chains:** you sign with both addresses, and the list then shows that both belong to the same person.
- **It is permanent:** you set a name once, and the app has no way to change or remove it. We take a name off the list only when it breaks the Terms or the law requires it, which includes a valid request to delete your data. The name itself then stays reserved so nobody else can use it to pass as you, and the database's own recovery history can hold the removed entry for up to 30 days.

<!-- end -->

### 1.6 The transaction list and your encrypted copy

A pool with many thousands of transactions takes long to read in full. When more than about 2,000 of them are new to your device, the Interface asks our sync server for a short list of all of them and searches it on your device. We run that server at `sync.moor.cash`, hosted by Cloudflare. On BNB Chain, which takes longer to read, it does so from about 200 transactions on. The Interface does not contact it while a pool is smaller than that, for the pool on Solana, or when you set your own node in Settings.

- **The list:** made from public blockchain data and the same for everyone. We never learn what your device found in it. On BNB Chain your device also asks us where some of the transactions are, in batches of about 3,000, so there the server sees which batches it asked for. The blockchain node that hands the transactions over sees that more closely on every chain.
- **What we keep:** an encrypted copy of your private balance cache, so that a new device does not have to search from the start. It lies in two databases under a number that only your keys lead to. We cannot open it, and nothing stored with it says whose it is. Beside it stands a date that tells, to within a month, when it was last used. We delete a copy that nobody has used for a year.
- **What the server sees and does not keep:** your IP address, that a copy was opened or saved, when, and its size, rounded up to one of five steps. If you deposit from your wallet moments later, someone who saw both could guess that the copy is yours. The server counts requests per IP address in memory to limit abuse, and keeps no logs. Cloudflare sees your IP address too.

## 2.0 How we use your information

### 2.1 Running the Interface

<!-- with usernames -->

Everything the Interface needs, it handles in your browser: your settings, your encrypted balance cache and your keys while unlocked. We do not receive or use any of it, apart from the encrypted copy in section 1.6, which we keep only to hand it back to your devices. If you set a username, we use it only to show the name to people who have your Moor address.

<!-- without usernames -->

Everything the Interface needs, it handles in your browser: your settings, your encrypted balance cache and your keys while unlocked. We do not receive or use any of it, apart from the encrypted copy in section 1.6, which we keep only to hand it back to your devices.

<!-- end -->

### 2.2 Your keys

When you unlock your private balance, your wallet asks you to sign a message called "Moor account key" (in the wallet it reads "Moor account key v2"). It is not a transaction and costs nothing. The Interface turns that signature into the keys that can see and spend your private balance. One message gives the keys for every chain.

Those keys are never sent anywhere. The Interface keeps the secret they come from in your browser, encrypted under a key that the same browser holds, so your private balance opens again when the same wallet connects. It stays there until you press Lock now in Settings, clear the site's data, or auto-lock runs. Auto-lock is off by default. Anyone who can use your browser with your wallet connected can open your private balance.

### 2.3 Security

The Interface encrypts your local balance cache and the secret your keys come from. We do not monitor how you use the Services, and we have no logs of our own to review.

### 2.4 Analytics and improvements

There are no analytics in the Interface. Beyond the traffic totals from our web host (section 1.2), we learn what to improve from public GitHub issues and from people who choose to tell us.

### 2.5 Communications

We do not send emails, newsletters or push messages, and we have no list to send them to. If you turn on Payment alerts in Settings, your own browser shows them while the Interface is open. They do not pass through us. Announcements are posted publicly at https://github.com/moor-cash.

### 2.6 Legal requests

<!-- with usernames -->

The data we hold about users is the public list of usernames, which anyone can already download, the names we had to take down, the encrypted copies of section 1.6, which we cannot open or match to a person, and up to 30 days of the databases' own recovery history. None of it shows us a Moor address, wallet address or IP address, so we have none of those to hand over in response to a legal request. We may have to take a username down when the law requires it. We cannot freeze, move or reveal funds in the Protocol, because the contracts give nobody that power. Changing the contracts takes a vote of Moor token holders and a 5-day wait, which a legal request to us cannot shortcut.

<!-- without usernames -->

The only data we hold is the encrypted copies of section 1.6. We cannot open them or match one to a person, so we have nothing readable to hand over in response to a legal request. We also cannot freeze, move or reveal funds in the Protocol, because the contracts give nobody that power. Changing the contracts takes a vote of Moor token holders and a 5-day wait, which a legal request to us cannot shortcut.

<!-- end -->

Nobody from Moor will ever ask you for your wallet's recovery phrase, your private keys or your "Moor account key" signature. Anyone who asks is trying to steal from you.

### 2.7 Legal bases for processing (EEA, UK and Switzerland)

<!-- with usernames -->

If you set a username, we keep and publish it because you asked us to, after the app told you that it is permanent. Your IP address is handled only while a request is served, to answer it and to limit abuse, and no record of it is kept. The same goes for our relayer. We keep the encrypted copy of section 1.6 because it lets your private balance open fast on your next device, which is what you use the Interface for. The items stored in your browser are kept on your own device, only because the Interface cannot work without them, and you can delete them at any time. Where a third party such as an RPC node, relayer, price feed or web host processes your data, it does so as a separate controller under its own policy.

<!-- without usernames -->

We keep the encrypted copy of section 1.6 because it lets your private balance open fast on your next device, which is what you use the Interface for. Our relayer handles your IP address only while it sends a transaction you asked for, and keeps no record of it. The items stored in your browser are kept on your own device, only because the Interface cannot work without them, and you can delete them at any time. Where a third party such as an RPC node, relayer, price feed or web host processes your data, it does so as a separate controller under its own policy.

<!-- end -->

## 3.0 How we share your information

### 3.1 Service providers

<!-- with usernames -->

Cloudflare hosts the usernames server, the status server, the sync server and their databases for us. Our relayer runs on a server we rent from a hosting company, and requests reach it through Cloudflare. The other parties your browser contacts are listed in section 1.3. They are not our processors, and we do not pass them anything about you.

<!-- without usernames -->

Cloudflare hosts the status server, the sync server and their databases for us. Our relayer runs on a server we rent from a hosting company, and requests reach it through Cloudflare. The other parties your browser contacts are listed in section 1.3. They are not our processors, and we do not pass them anything about you.

<!-- end -->

### 3.2 Blockchain networks

When you deposit, send, swap or withdraw, the transaction is broadcast to a public blockchain and recorded there permanently. What becomes public is listed in section 1.4. Once a transaction is broadcast, nobody can recall it.

### 3.3 Legal requirements

<!-- with usernames -->

Beyond what section 2.6 lists, we have no user data to disclose. If we are asked for more, the honest answer is that we do not have it.

<!-- without usernames -->

Beyond what section 2.6 lists, we have no user data to disclose. If we are asked for more, the honest answer is that we do not have it.

<!-- end -->

### 3.4 With your consent

<!-- with usernames -->

If you set a username, you ask us to publish it. We share nothing else.

<!-- without usernames -->

We do not share information with anyone, with or without consent.

<!-- end -->

### 3.5 Aggregated data

We do not build aggregated or anonymised statistics about users. Anyone can study the public blockchain, and we cannot stop that.

### 3.6 No sale of personal information

<!-- with usernames -->

We do not sell personal information.

<!-- without usernames -->

We do not sell personal information.

<!-- end -->

## 4.0 Cookies and browser storage

### 4.1 Tracking technologies

The Services use no tracking technologies: no tracking cookies, pixels, web beacons, fingerprinting or session recording.

### 4.2 Browser storage we use

The Interface sets no cookies. The Interface uses `localStorage` and IndexedDB only for the items in the table in section 1.2. That data stays on your device, apart from the encrypted copy in section 1.6.

### 4.3 Clearing browser storage

You can delete everything the Interface stores by clearing the Moor app's site data in your browser settings. Your private balance is not lost when you do this. It lives on the blockchain, and the Interface rebuilds the cache the next time you unlock with the same wallet.

## 5.0 Data retention

### 5.1 Retention periods

<!-- with usernames -->

- **Keys:** encrypted on your device, until you press Lock now, clear the site's data or auto-lock runs.
- **Settings and the encrypted balance cache:** on your device until you clear them.
- **Web host logs:** kept by Cloudflare under its own policy.
- **Our relayer:** nothing. It keeps no logs of the requests it serves.
- **Usernames:** for as long as we run the service. One that had to be taken down leaves the list, the name alone stays reserved, and the database's recovery history lasts up to 30 days.
- **The encrypted copy of your balance cache:** until nobody has used it for a year, plus up to 30 days in the databases' recovery history.
- **Third-party services:** kept by each service under its own policy.
- **Blockchain data:** permanent. Nobody can delete it.

<!-- without usernames -->

- **Keys:** encrypted on your device, until you press Lock now, clear the site's data or auto-lock runs.
- **Settings and the encrypted balance cache:** on your device until you clear them.
- **Web host logs:** kept by Cloudflare under its own policy.
- **Our relayer:** nothing. It keeps no logs of the requests it serves.
- **The encrypted copy of your balance cache:** until nobody has used it for a year, plus up to 30 days in the databases' recovery history.
- **Third-party services:** kept by each service under its own policy.
- **Blockchain data:** permanent. Nobody can delete it.

<!-- end -->

## 6.0 International data transfers

<!-- with usernames -->

The usernames server, the status server and the sync server run on Cloudflare's network, so a request is handled in a data centre near you. The list of usernames is stored in one of Cloudflare's regions and is public everywhere. Encrypted copies are stored in two regions, Asia-Pacific and Western Europe. A relayer, ours included, can run on a server in any country, and your IP address passes through that country when the relayer sends a transaction for you. Ours does not keep it. We recommend a server in the European Union to anyone who runs a relayer, because the law there protects personal data strictly. The RPC nodes, other relayers, price feed and web host your browser contacts may be in any country, and their own policies apply.

<!-- without usernames -->

The sync server runs on Cloudflare's network. Encrypted copies are stored in two regions, Asia-Pacific and Western Europe. A relayer, ours included, can run on a server in any country, and your IP address passes through that country when the relayer sends a transaction for you. Ours does not keep it. We recommend a server in the European Union to anyone who runs a relayer, because the law there protects personal data strictly. The RPC nodes, other relayers, price feed and web host your browser contacts may be in any country, and their own policies apply.

<!-- end -->

## 7.0 Data security

### 7.1 Security measures

What the Interface does:

- Encrypts the secret your keys come from before it is kept on your device.
- Encrypts your local balance cache with a key derived from your viewing keys.
- Can lock itself after 15 minutes or an hour without use, if you turn on auto-lock in Settings.
- Builds every proof in your browser, so your keys never leave your device.
- Bundles its fonts and icons and sets no cookies.

What you need to do:

- Keep your wallet, its recovery phrase and your device secure.
- Only sign the "Moor account key" message in the Moor Interface. Anyone with that signature can see and spend your private balance on every chain.
- Press Lock now in Settings when you are done on a shared computer. Closing the tab or disconnecting is not enough.
- Use your own RPC node or a VPN if you do not want public nodes to see your IP address.

No software is perfectly secure. The [Security](/docs/security) page explains how Moor is built and what it depends on.

## 8.0 Your privacy rights

### 8.1 General rights

<!-- with usernames -->

Depending on where you live, you may have the right to access, correct, delete or move personal data held about you. If you set a username, it is the only thing we hold that we can connect to you, and you can see it in Settings. The app cannot remove it, but where the law gives you a right to have it deleted, open an issue at https://github.com/moor-cash that names the username, and we will ask you to prove it is yours before we take it off the list. The name alone then stays reserved, so nobody else can use it to pass as you. We cannot tell which encrypted copy (section 1.6) is yours, so we cannot delete it on request; it goes by itself when nobody has used it for a year. The data in your browser is under your control: clear the Moor app's site data to remove it. For data held by an RPC node, relayer, the price feed, your wallet or the web host, contact that party.

<!-- without usernames -->

Depending on where you live, you may have the right to access, correct, delete or move personal data held about you. All we hold is the encrypted copies of section 1.6. We cannot tell which one is yours, so we cannot give it to you, correct it or delete it on request. It goes by itself when nobody has used it for a year. The data in your browser is under your control: clear the Moor app's site data to remove it. For data held by an RPC node, relayer, the price feed, your wallet or the web host, contact that party.

<!-- end -->

If you think we hold something about you, open an issue at https://github.com/moor-cash and we will look into it.

### 8.2 California residents

<!-- with usernames -->

We do not sell or share personal information as the California Consumer Privacy Act defines those terms. All we collect is a username, if you set one, and the encrypted copy of section 1.6. You will not be treated differently for asking about your rights.

<!-- without usernames -->

We do not sell or share personal information as the California Consumer Privacy Act defines those terms, and we do not collect the categories of personal information the Act covers. You will not be treated differently for asking about your rights.

<!-- end -->

### 8.3 EEA, UK and Swiss residents

<!-- with usernames -->

The rights in section 8.1 apply. A username is the only personal data that we keep on any system we run, our relayer included, and can connect to you. Section 8.1 says how to have it deleted, and what happens to the encrypted copy of section 1.6. You may also contact your local data protection authority.

<!-- without usernames -->

The rights in section 8.1 apply. Because we keep nothing that we can connect to you on any system we run, our relayer included, we are not able to act on a request beyond confirming that. You may also contact your local data protection authority.

<!-- end -->

### 8.4 Residents of other U.S. states

<!-- with usernames -->

Residents of states with their own privacy laws have rights similar to those in section 8.1, and our answer is the same. If you disagree with how we answered a request, reply on the same GitHub issue and we will review it again.

<!-- without usernames -->

Residents of states with their own privacy laws have rights similar to those in section 8.1. Our answer is the same: we hold nothing that we can connect to you. If you disagree with how we answered a request, reply on the same GitHub issue and we will review it again.

<!-- end -->

## 9.0 Marketing communications

We send no marketing of any kind, so there is nothing to opt out of.

## 10.0 Third-party links and services

The Services link to and rely on services we do not run, such as block explorers, RPC nodes, the price feed, relayers other than ours, Uniswap, Raydium and your wallet. This policy does not cover them. Read their policies before you use them.

## 11.0 Children's privacy

<!-- with usernames -->

The Services are not meant for anyone under 18. We do not ask for anyone's age. If you think a child has set a username, open an issue at https://github.com/moor-cash and we will remove it.

<!-- without usernames -->

The Services are not meant for anyone under 18. We hold nothing that tells us who anyone is, children included.

<!-- end -->

## 12.0 Changes to this Privacy Policy

If the Interface starts handling data differently, we will update this page and the "Last Updated" date before that version is published. Changes are also visible in the public history of the Moor repositories.

## 13.0 Do Not Track signals

The Services do not track you, so a Do Not Track signal changes nothing about how they behave.

## 14.0 Contact us

Moor has no email address and no mailing address. To ask about this policy, open an issue or reach the contributors at https://github.com/moor-cash. Report security problems privately through the repository's Security tab, not in a public issue.

## 15.0 Additional information

### 15.1 Pseudonymous addresses

<!-- with usernames -->

Wallet addresses do not carry your name, and a Moor address carries only a username you chose to set, but they are not anonymous. Anyone who links a wallet address to you, for example through an exchange account, can follow its public activity on the chain. Your wallet has one Moor address on each chain and it stays the same, so people you give it to can tell that it is the same address. If you set a username, they see that too.

<!-- without usernames -->

Wallet addresses and Moor addresses do not carry your name, but they are not anonymous. Anyone who links a wallet address to you, for example through an exchange account, can follow its public activity on the chain. Your wallet has one Moor address on each chain and it stays the same, so people you give it to can tell that it is the same address.

<!-- end -->

### 15.2 Automated decision-making

We make no automated decisions about you. For now our own relayer sends every relayed transaction. Once others join, the Interface draws one at random from those that take the common price, each with the same chance, ours included. Nothing about you goes into it. Chain operators and relayers make their own decisions about which transactions to send. On Robinhood Chain, for example, the chain operator screens transactions and can block or delay them. That is outside our control.

Questions about this policy go to https://github.com/moor-cash.
