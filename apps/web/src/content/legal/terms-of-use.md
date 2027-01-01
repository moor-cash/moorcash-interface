# Terms of Use

Last Updated: January 1, 2027

## Introduction

These Terms of Use (the "Terms") apply when you use the Moor app (the "Interface"), including the documentation, Privacy Policy and Terms of Use pages inside it (together, the "Services"). "Moor", "we", "us" and "our" mean the Moor contributors, the people who write and publish the Moor software. Moor is not a company and has no legal entity. "You" means the person using the Services, or the organisation that person acts for.

The Moor smart contracts deployed on public blockchains (the "Protocol") are not part of the Services. Once deployed, nobody runs them, us included. Only a vote of Moor token holders can upgrade them, except on Solana, where we can until the Moor token exists (see section 3.1). These Terms cover the Interface you use to reach the Protocol, not the Protocol itself.

By using the Services you agree to these Terms and to our [Privacy Policy](/privacy-policy). If you do not agree, do not use the Services.

PLEASE READ THESE TERMS CAREFULLY. THEY LIMIT OUR LIABILITY TO YOU, REQUIRE YOU TO BRING ANY CLAIM ON YOUR OWN AND NOT AS PART OF A CLASS OR GROUP, AND SET A ONE-YEAR LIMIT ON BRINGING CLAIMS. SEE SECTIONS 8, 9 AND 13.

## 1.0 Eligibility

### 1.1 Age requirements

You must be at least 18 years old, and old enough to enter a binding agreement where you live. If you use the Services for an organisation, you confirm that you are allowed to accept these Terms for it.

### 1.2 Legal compliance

You may use the Services only where doing so is legal for you. Laws on privacy tools differ from place to place and can change. It is your job to know the rules that apply to you.

### 1.3 Restricted persons

You may not use the Services if you, or anyone you act for, appear on a sanctions list. That includes the lists kept by the United Nations, the United States (including the OFAC list), the European Union and the United Kingdom.

On chains where an onchain sanctions oracle exists, the Protocol's contracts refuse a deposit from a wallet that oracle lists, and the Interface also checks the destination address before a withdrawal and stops it if the address is listed. If the oracle does not answer, the contracts let the deposit through. Robinhood Chain has no such oracle today, so nothing is checked there. Nothing already in the Protocol is ever held because of the oracle, and the check is not a promise that funds are lawful.

### 1.4 Prohibited jurisdictions

You may not use the Services if you are located in, or ordinarily resident in, a country or region under comprehensive sanctions by any of the authorities named in section 1.3.

### 1.5 Circumventing restrictions

If we restrict access to the Services from some places, you may not get around that restriction with a VPN, proxy or any other tool.

## 2.0 Description of Services

### 2.1 The Moor Protocol

Moor is open-source privacy software for EVM blockchains. On each chain, a set of smart contracts keeps a shared pool. Inside it, balances are notes: encrypted records that only their owner can read. To spend a note, your browser builds a zero-knowledge proof that you own it and have not spent it before. The contracts check the proof without learning which note it was.

### 2.2 What the Interface lets you do

Through the Interface you can:

- **Deposit** tokens from your own wallet into your private balance.
- **Receive** to your Moor address, which stays the same on each chain.
- **Private Send** to another Moor address, with the recipient and amount hidden. The sender is hidden too when a relayer sends it; sent from your own wallet, that wallet is public.
- **Private Swap** one token for another inside your private balance, through the Protocol's swap adapter, which trades on Uniswap v2, v3 and v4 pools and, through routes of calls, on other venues such as launchpad bonding curves on that chain. On Solana it trades in Raydium pools. Any token that trades there can be swapped into, deposited, sent and withdrawn; a token without a reserve gets one the first time it is deposited or swapped into.
- **Withdraw** to any wallet, your own included.

<!-- with swaps between chains -->

You can also swap into a token on another chain. That is a withdrawal from the Protocol on one chain and, unless you send it to a wallet, a deposit on the other. In between, Relay, deBridge, Mayan or LI.FI carries the money. We run none of these bridges.

<!-- end -->

<!-- with swaps to solana -->

From the chains other than Solana you can also swap into a token in a Solana wallet. That is a withdrawal from the Protocol, and deBridge, a bridge we do not run, carries the money to Solana.

<!-- end -->

The Interface offers private features only.

### 2.3 Non-custodial nature

We never hold your funds or your keys. Your funds sit in contracts that have no owner and no admin. Nobody, Moor included, can move, freeze or recover them through the contracts as deployed. A vote of Moor token holders can replace the contracts' code after a 5-day wait, and on Solana we can do so, after the same wait, until the Moor token exists (see section 3.1). Some token issuers can freeze addresses, including a Moor reserve, and chain operators can delay or block transactions (see section 3.1).

We are not a bank, exchange, broker or money transmitter. We do not take deposits, match orders, set prices or move money for anyone.

### 2.4 No accounts and no identity checks

There are no Moor accounts and no identity checks. Your access comes from your normal wallet. When you unlock, your wallet signs a message called "Moor account key" (in the wallet it reads "Moor account key v2"), and the Interface derives your keys for every chain from that signature.

Nobody from Moor will ever ask for your recovery phrase, your private keys or your "Moor account key" signature. Anyone who asks is trying to steal from you.

### 2.5 Development status

Moor is live on Robinhood Chain, Base, Ethereum, BNB Chain and Solana, and on no other chain. It opened after the trusted setup ceremony and before any independent cryptographic review, with no limit on deposit size; you use it at your own risk. Do not send real funds to anything that claims to be Moor on another chain unless it has been announced at https://github.com/moor-cash.

### 2.6 Fees

| Action                                    | Moor fee                    |
| ----------------------------------------- | --------------------------- |
| Deposit                                   | 0.15% of the amount entered |
| Receive                                   | None                        |
| Private Send to a Moor address            | None                        |
| Withdraw to any wallet, your own included | 0.15% of the amount entered |
| Private Swap                              | 0.20% of the amount entered |

The Moor fee is written into the contracts. Changing it takes a contract upgrade approved by a vote of Moor token holders, which then waits 5 days before it applies. On Solana, until the Moor token exists, we can make that upgrade ourselves, with the same wait. Fees collect in each token's reserve, apart from user funds, and anyone can send them on to one fixed fee address. Only an upgrade could send them elsewhere.

If a relayer sends your transaction, you also pay a relayer fee. The Interface works it out from the gas price, or uses the relayer's own fee where that is higher. The relayer is paid in the chain's native coin, from your private balance or out of the amount you move (section 16.2). On Solana it can also be paid in the token you move. Moor takes no share of other relayers' fees. If you send a transaction from your own wallet, you pay network gas. The Interface shows every fee before you confirm. The [Fees](/docs/fees) page has the details.

<!-- with swaps between chains -->

A swap to another chain is charged as a withdrawal and a deposit, at 0.15% each, or as a withdrawal alone when it goes to a wallet. The bridge and the relayers charge fees of their own. The Interface shows the total before you confirm. The fees are also due when a bridge returns the money.

<!-- end -->

<!-- with swaps to solana -->

A swap to a Solana wallet is charged as a withdrawal, at 0.15%. deBridge charges fees of its own on top. The Interface shows its fixed fee by name and works the rest into the price it shows you.

<!-- end -->

## 3.0 Assumption of risk

### 3.1 Acknowledgment of risks

Using Moor carries real risk. By using the Services you accept these risks:

- **Experimental software.** Moor is new. The circuit, contracts and Interface may contain bugs that lose funds. The trusted setup ceremony is done; the independent cryptographic review has not happened yet.
- **Circuit and proof risk.** Moor relies on one zero-knowledge circuit and its proofs (Groth16 on BLS12-381). A bug in the circuit, or a flaw in the setup ceremony, could let someone make false proofs and take funds. A bug in the shared circuit or pool could be used against every token on every chain where Moor is deployed.
- **Contract risk.** The contracts have no admin and no pause. If someone exploits a bug, nobody can stop it in time. A fix needs an upgrade, which waits at least 5 days. Each token's losses are limited to what that token's reserve holds.
- **Governance risk.** The Pool, the Reserves, the swap adapter, the relayer registry and the relay router can be upgraded through the Moor governance contract, after Moor token holders vote for it (0.1% of the supply locked to propose, a 5-day vote, at least 10% of the supply voting for it, more votes for than against) and a 5-day wait. An upgrade replaces the code that holds your funds. If one holder or a group controls enough tokens to pass a proposal, they could replace that code with code that takes funds once the wait ends. Before the Moor token exists and is set in the governance contract, nobody can upgrade these contracts. Watch for proposals and withdraw during the wait if you don't accept one.
- **Upgrade risk on Solana.** Until the Moor token exists, we can upgrade the Moor program on Solana without a vote. Each upgrade is public on the chain for 5 days before it can run. It can replace any part of the code, including the code that holds your funds, so using Moor on Solana means trusting us, or watching for upgrades and withdrawing during the wait if you don't accept one. Once the token exists, the right passes to the token vote.
- **Cryptographic risk.** Moor relies on Groth16, the Poseidon2 hash and standard encryption. A break in any of them, including one by a future quantum computer, could expose or endanger funds and history. The note encryption is not quantum-safe.
- **Chain risk.** Each blockchain has operators with their own powers. On Robinhood Chain, the first chain, the operator screens transactions, can block or delay them, and can upgrade the chain itself. The same kind of risk applies to every later chain. Moor works only as well as the chain under it.
- **Token risk.** Some token issuers can freeze addresses. If an issuer freezes the Moor reserve for its token, that token is stuck there. Other tokens are not affected. Tokens bridged by a custodian, such as Binance-Peg tokens on BNB Chain, also depend on that custodian.
- **Relayer risk.** Any relayer, ours included, can be offline, refuse your transaction or charge more than you expect, and other relayers can log your IP address. If no relayer takes fees on a chain, or the fee can be paid neither from the token nor from your private native coin, the Interface sends from your own wallet instead. The fee details above the button say so, under Visibility. Your wallet is then the public sender.
- **Unlisted tokens.** Anyone can bring any token into the Protocol, and nobody reviews it. We list a few dozen tokens because they trade the most, which is not a recommendation or a promise about any of them; every other token is one you choose at your own risk. Its contract can charge fees on transfers, change or shrink balances, block addresses, stop working or be worthless, on Solana its issuer may be able to freeze it or take it back, and its name and symbol can imitate another token. The Interface labels unlisted tokens with part of their address and marks one that goes by a listed token's name, but it cannot tell an honest token from a dishonest one. Losses from a token stay with that token's reserve and its holders.
- **Swap risk.** Private Swaps trade on Uniswap pools, launchpad curves and, on Solana, Raydium pools. We run none of them. A thin or manipulated market can give a bad price, a launchpad can charge taxes on early buys, cap a buy or stop trading when its token graduates, and a pool with a hook runs its own code during the swap. Your minimum output stops a swap from filling below it, and the price you are quoted can move before the swap runs. A swap through a launchpad or a hooked pool runs a list of calls you accept in the review; it can lose that swap's input but cannot reach other funds in the Protocol.
- **Key risk.** Your keys come from your wallet's signature. If you lose that wallet, you lose your private balance. If someone gets the signature, they can see and spend your private balance on every chain.
- **Privacy risk.** Privacy depends on how many people use the pool and how you use it. Each chain has its own pool, and a new pool starts empty. A small pool hides little. Each token's holders form their own crowd, so a token that few people hold through Moor hides you far less than ETH or USDG. Withdrawing soon after depositing, using unusual amounts or reusing addresses can link your activity.
- **Irreversibility.** Blockchain transactions cannot be undone. Funds sent to a wrong address are gone.
- **Third parties.** RPC nodes, the price feed, your wallet software, Uniswap and Raydium are run by others. They can fail, go offline or censor you.
- **Regulatory risk.** Laws on privacy tools differ by place and can change in ways that affect whether you can use Moor.

<!-- with swaps between chains -->

- **Bridge risk.** A swap to another chain goes through Relay, deBridge, Mayan or LI.FI. Once it starts, the money is with the bridge and outside the Protocol until it arrives or comes back. A bridge can be upgraded or paused by those who run it, can fail or be exploited, and can leave a swap unfilled. A swap that is not filled comes back as the coin the bridge was given, which may differ from the token you sold, less fees, and only if the bridge works. We cannot recover money for you there.

<!-- end -->
<!-- with swaps to solana -->

- **Bridge risk.** A swap to a Solana wallet goes through deBridge. Once it starts, the money is with the bridge and outside the Protocol until it arrives or comes back. The bridge can be upgraded or paused by those who run it, can fail or be exploited, and can leave a swap unfilled. You can cancel an unfilled swap after a few minutes, which costs SOL, and the bridge can cancel one itself. Cancelling returns a stablecoin and not the token you swapped, and depends on the bridge working. We cannot recover money for you there.

<!-- end -->

- **Tax risk.** You are responsible for your own tax reporting.

### 3.2 No guarantees

We do not promise that the Services or the Protocol will work, stay online, be free of bugs or keep your activity private. Moor hides some information and not other information. No tool can promise anonymity, and Moor does not.

### 3.3 Assumption of full responsibility

You decide whether and how to use Moor, and you carry the results of that decision. You are responsible for checking that you understand how the Protocol works before you put anything into it.

## 4.0 User responsibilities and conduct

### 4.1 Your obligations

You agree to:

- keep your wallet, its recovery phrase and your device secure;
- use the Services only in ways that are legal for you;
- report and pay any taxes that apply to you;
- check the details of each transaction before you confirm it.

### 4.2 Prohibited activities

You must not use the Services to:

- launder money, finance terrorism, evade sanctions or evade taxes;
- move the proceeds of theft, fraud, hacking, ransomware or any other crime;
- break any law that applies to you;
- attack, overload or exploit the Interface, the Protocol, relayers or anyone else's funds;
- interfere with other people's use of the Services;
- pretend to be Moor or suggest that we endorse you;
- trick anyone into signing the "Moor account key" message outside the Moor Interface.

### 4.3 Transaction responsibility

Every transaction you confirm is final. We cannot reverse, cancel or refund it, and the contracts give nobody that power. Check the address, the token, the amount and the fees in the review before you confirm.

### 4.4 Wallet and key security

- If you lose access to the wallet you unlock with, you lose access to your private balance. There is no separate recovery phrase for Moor and nobody who can reset it.
- Only sign the "Moor account key" message in the Moor Interface. Never sign it on another site.
- Your browser keeps an encrypted copy of the secret your keys come from, so your private balance opens when your wallet connects. Press Lock now in Settings on a shared computer; closing the tab or disconnecting is not enough.
- You are responsible for your device, your browser, your wallet software and anything installed alongside them.

<!-- with usernames -->

### 4.5 Usernames

You can set a username for your Moor address. It is optional and free. You set it once: it is permanent, and neither you nor the app can change or remove it. Usernames are on a public list, but only someone who has your address can tell which one is yours.

- Do not take a name to pass as another person, project or company, and do not use a name that is unlawful or abusive.
- We can take down a name that breaks these rules or that the law requires us to remove. Nobody can take it again. Your address, your balance and your payments are not affected.
- A username helps you notice a wrong address. It is not proof of who someone is, and we do not check that. Payments go to the address, whatever the name says. Ask the person to confirm their name before you pay them for the first time.
- We can close sign-ups or stop the service at any time. Your address keeps working without a name.

<!-- end -->

## 5.0 Intellectual property rights

### 5.1 Code license

The Moor software is published under the GNU General Public License, version 3 only. That license, not these Terms, governs copying, changing and sharing the code. You may run your own copy of the Interface.

### 5.2 Branding

The license covers the code only. It gives no rights to the Moor name or logo. If you publish a fork or copy, give it your own name and branding, and do not suggest that it is Moor or that we approve of it.

### 5.3 Liability for forks

These Terms do not cover copies of the Interface served by anyone else. If you use one, check it carefully. We are not responsible for what it does. If you run one, you are responsible for it.

### 5.4 Name and Interface content

The text, design and graphics of the Interface belong to the Moor contributors unless stated otherwise. You may quote and link to them. Do not use them in a way that could confuse people about who runs a service.

## 6.0 Privacy

### 6.1 Privacy Policy

<!-- with usernames -->

Our [Privacy Policy](/privacy-policy) explains what happens to information about you. In short, we run a server that keeps and publishes the usernames people choose to set and one that says whether Moor is working, and one relayer. None of them keeps logs of the requests it serves.

<!-- without usernames -->

Our [Privacy Policy](/privacy-policy) explains what happens to information about you. In short, we run one server, which says whether Moor is working, and one relayer. Neither keeps logs of the requests it serves.

<!-- end -->

### 6.2 Blockchain transparency

Blockchains are public and permanent. Deposits, withdrawals, swap amounts and the fact that a transaction used the Moor pool are visible to anyone. The [How privacy works](/docs/how-privacy-works) page lists what is public and what is hidden. Governance proposals and vote comments are public and permanent too, together with the wallet address that sent them. We cannot edit or remove them.

## 7.0 Third-party services and links

### 7.1 Third-party services

The Interface relies on services we do not run: your wallet, RPC nodes, the DefiLlama price feed, the GeckoTerminal volume feed, relayers other than ours, Uniswap, Raydium and the web host. We are not responsible for them. Their own terms govern your use of them.

### 7.2 Third-party links

The Services link to sites we do not control, such as block explorers. A link is not an endorsement. Visit them at your own risk.

## 8.0 Disclaimers

### 8.1 "As Is" and "As Available"

THE SERVICES AND THE PROTOCOL ARE PROVIDED "AS IS" AND "AS AVAILABLE". YOU USE THEM AT YOUR OWN RISK.

### 8.2 No warranties

TO THE FULLEST EXTENT THE LAW ALLOWS, WE GIVE NO WARRANTY OF ANY KIND, EXPRESS OR IMPLIED. THIS INCLUDES ANY WARRANTY OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, ACCURACY, AVAILABILITY, SECURITY OR PRIVACY. WE DO NOT WARRANT THAT THE SERVICES OR THE PROTOCOL WILL BE UNINTERRUPTED, ERROR-FREE OR FREE OF HARMFUL CODE.

### 8.3 No financial or investment advice

Nothing in the Services is financial, investment, legal or tax advice. Prices and quotes shown in the Interface come from third parties and are estimates. Talk to a qualified adviser before you make decisions that matter to you.

### 8.4 No fiduciary duty

We owe you no fiduciary duty. Nothing in the Services or these Terms creates a partnership, agency, trust or advisory relationship between you and us.

### 8.5 Accuracy of information

We try to keep the Interface and its documentation accurate, but they can be incomplete or out of date. Where the documentation and a deployed contract differ, the contract is what actually runs.

### 8.6 No control over the Protocol

Outside Solana, we do not control a Moor deployment, and neither does a relayer. The only way to change one is an upgrade approved by a vote of Moor token holders, which applies 5 days after the vote at the earliest; we hold no vote except through any tokens we own, like any holder. On Solana, until the Moor token exists, we can upgrade the program after 5 days of public notice (section 3.1), and that is the only power we have there. Through the deployed code we cannot reverse a transaction, freeze or seize funds, recover a lost balance, block an address or return funds sent by mistake. We cannot do those things on anyone's request either, because the contracts offer no way to do them.

## 9.0 Limitation of liability

### 9.1 Exclusion of damages

TO THE FULLEST EXTENT THE LAW ALLOWS, THE Moor CONTRIBUTORS ARE NOT LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF FUNDS, TOKENS, PROFITS, DATA OR GOODWILL, ARISING FROM YOUR USE OF OR INABILITY TO USE THE SERVICES OR THE PROTOCOL. THIS APPLIES TO LOSSES CAUSED BY BUGS, EXPLOITS, LOST OR LEAKED KEYS, THE ACTIONS OF THIRD PARTIES OR CHAIN OPERATORS, AND CHANGES IN LAW, EVEN IF WE WERE TOLD SUCH LOSSES WERE POSSIBLE.

### 9.2 Cap on liability

TO THE FULLEST EXTENT THE LAW ALLOWS, OUR TOTAL LIABILITY TO YOU FOR ALL CLAIMS RELATED TO THE SERVICES IS LIMITED TO ONE HUNDRED U.S. DOLLARS (USD 100).

### 9.3 Basis of the bargain

The Services are free to use, and the Protocol charges its fees on chain whether or not you use our Interface. The disclaimers and limits in sections 8 and 9 are part of why we can publish the Services on these terms.

### 9.4 Jurisdictional limitations

Some places do not allow certain warranties to be excluded or certain damages to be limited. Where that is the case, the exclusions and limits above apply only as far as the law there allows, and any mandatory rights you have as a consumer stay in place.

## 10.0 Indemnification

### 10.1 Your indemnification obligations

To the extent the law allows, you agree to cover the Moor contributors for any claims, losses and costs, including reasonable legal fees, that come from your breach of these Terms, your breach of any law or the rights of others, or your use of the Services.

### 10.2 Defense and settlement

If a claim covered by section 10.1 is made, we may take part in the defence with our own counsel. You may not settle such a claim in a way that admits fault for us or binds us without our written agreement.

## 11.0 Modifications to the Services and Terms

### 11.1 Changes to Terms

We may change these Terms. We will post the new version on this page and update the "Last Updated" date before it applies. Changes to these Terms cannot change a contract that is already deployed; only an upgrade can (section 3.1).

### 11.2 Your acceptance

If you keep using the Services after a new version is posted, you accept it. If you do not accept it, stop using the Services.

### 11.3 Changes to the Services

We may change, restrict or stop serving the Interface at any time, everywhere or in some places, without notice. This does not touch the Protocol. The contracts keep running, and you can still reach your funds with your own copy of the Interface or any other tool that talks to them.

## 12.0 Termination

### 12.1 By you

You can stop using the Services at any time. There is no account to close. Your private balance stays in the Protocol, and you can withdraw it whenever you want.

### 12.2 By us

We may stop offering the Services to you, or to everyone, at any time and for any reason, including a breach of these Terms or a legal requirement.

### 12.3 Effect of termination

When these Terms end, your right to use the Services ends. Your funds are not affected, because we never held them. You can still use the Protocol through any other means.

### 12.4 Survival

Sections 3, 5, 8, 9, 10, 13 and 14 continue to apply after these Terms end.

## 13.0 Dispute resolution

### 13.1 Informal resolution

If you have a dispute with us, open an issue at https://github.com/moor-cash first and give us 30 days to try to resolve it before you take any other step. Any claim related to the Services must be brought within one year after it arose, or it is permanently barred, where the law allows such a limit.

### 13.2 Class action waiver

TO THE FULLEST EXTENT THE LAW ALLOWS, YOU AND WE MAY BRING CLAIMS AGAINST EACH OTHER ONLY IN AN INDIVIDUAL CAPACITY, AND NOT AS A PLAINTIFF OR CLASS MEMBER IN ANY CLASS, COLLECTIVE OR REPRESENTATIVE PROCEEDING.

### 13.3 Individual disputes

Any dispute is decided for you and us alone. A decision in one person's dispute does not decide anyone else's.

### 13.4 Governing law

These Terms do not choose the law of any particular country. Any dispute will be decided under the law and in the forum that apply under ordinary conflict-of-law rules. Nothing in these Terms takes away rights that the law where you live gives you and does not allow you to give up.

## 14.0 Miscellaneous provisions

### 14.1 Entire agreement

These Terms and the Privacy Policy are the whole agreement between you and us about the Services.

### 14.2 No waiver

If we do not enforce a term, we have not given up the right to enforce it later.

### 14.3 Severability

If any part of these Terms is found unenforceable, the rest still applies, and that part is applied as far as the law allows.

### 14.4 Assignment

You may not transfer your rights or duties under these Terms. We may transfer ours, for example to an organisation formed to maintain Moor.

### 14.5 No third-party beneficiaries

These Terms give no rights to anyone other than you and us.

### 14.6 Force majeure

We are not responsible for failures or delays caused by events outside our reasonable control, such as network outages, chain halts, attacks, natural disasters or actions of governments.

### 14.7 Relationship of parties

Nothing in these Terms makes you and us partners, employer and employee, or principal and agent.

### 14.8 Interpretation

Headings are for convenience only. "Including" means "including without limitation".

### 14.9 Language

These Terms are written in English. If a translation differs from the English version, the English version applies.

### 14.10 Electronic communications

You agree that notices about these Terms can be given by posting them in the Moor app or at https://github.com/moor-cash.

## 15.0 Support

The Moor contributors help where they can through public issues at https://github.com/moor-cash. Help is best effort, with no promised response time. We cannot recover lost funds, reverse transactions or restore access to a private balance, and nobody else can either. Report security problems privately through the repository's Security tab, not in a public issue.

## 16.0 Relayers

### 16.1 Who runs relayers

Relayers send private transactions to the chain for you, so your own wallet does not appear as the sender. We run one, and for now it is the only one. Others can join once the relayer registry is deployed (section 16.3). Ours will then be on the same terms as every other relayer: registered and staked, burning part of its stake on every transaction, and drawn at random with the same chance as the rest. Every other relayer is an independent operator, not our agent or partner.

Using our relayer is optional. You can send from your own wallet instead (section 16.5), or pin another relayer in Settings once there is one. The relayer list will mark ours "Run by Moor".

### 16.2 Relayer fees

Each relayer publishes the lowest fee it takes. The Interface works out one price from the current gas price and pays it to every relayer that takes it. A relayer that asks for more is paid its own fee, and the Interface tries it only when the others fail. The relayer receives the fee in the chain's native coin and in full. It is taken from your private native coin, or out of the amount you swap, send or withdraw. In the second case the Interface sells a small part of the token on a public pool in the same transaction, slightly more than the fee needs in case the price moves, and the relayer receives what the sale brings. The review shows the fee before you confirm. Moor takes no share of other relayers' fees.

### 16.3 The relayer registry

Once it is deployed, the Interface finds relayers in a registry contract on Robinhood Chain, where relayers put up a stake to be listed. Until then it uses ours alone. Being listed is not an endorsement by us, and we do not check who runs a relayer.

### 16.4 Relayer operators' obligations

If you run a relayer, you are responsible for following the law that applies to you, for the transactions you send and for any data you log. You may not suggest that you are run by or endorsed by Moor.

### 16.5 Sending without a relayer

You can always send private transactions from your own wallet instead. You then pay gas directly, and your wallet address is public as the sender of that transaction. No relayer can stop you from doing this.

## 17.0 Acknowledgment

BY USING THE SERVICES, YOU CONFIRM THAT YOU HAVE READ, UNDERSTOOD AND AGREE TO THESE TERMS. YOU ALSO CONFIRM THAT:

- you meet the eligibility requirements in section 1;
- you understand that Moor is experimental software and has had no independent cryptographic review;
- you understand the risks in section 3 and accept them;
- you alone are responsible for your wallet, your keys and your transactions;
- you understand that nobody, Moor included, can reverse a transaction or recover lost funds.

Questions about these Terms go to https://github.com/moor-cash.
