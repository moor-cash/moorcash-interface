---
title: Run a relayer
description: What a relayer earns and costs, where it can run, and how to set one up.
slug: run-a-relayer
group:
order: 6.5
updated: 2026-12-29
---

# Run a relayer

A relayer sends other people's private transactions to the chain, pays the gas, and gets the fee each of them agreed to. The software is the Relayer Agent. It runs on any Linux machine that stays on, and looks after itself once it is set up. The code is [on GitHub](https://github.com/moor-cash/moorcash-relayer).

> For now, a relayer you set up gets nothing to send. Until the relayer registry is deployed, which needs the Moor token, the app uses only the relayer Moor runs. You can install yours and test it today, but it earns nothing until it is registered and has a stake.

## What it earns and what it costs

You receive the whole relayer fee, in ETH, in the relayer's own wallet. Moor takes no share of it.

You pay for the server and the gas. The app pays every relayer the same price, worked out from the current gas price. Your agent publishes the least it takes, inside a range you choose. If that is more than the common price, you are only asked when the others fail. The relayer refuses a transaction whose fee would not cover its gas. A transaction that fails on the chain still costs gas and pays nothing. Once the registry is live, each transaction also burns tokens worth 10% of its fee from your stake, and the price covers that too.

## What you need

- A Linux machine with 2 GB of memory that is always on and online.
- An `https://` address for it. Step 1 shows three ways to get one.
- A little ETH on Robinhood Chain for gas. 0.005 ETH is enough to start.
- If you want alerts on your phone, a Telegram account.

### Where it can run

- A rented server: a small VPS with Debian or Ubuntu, from any provider in any country. We recommend the European Union, where the law protects personal data strictly.
- A computer at home: an old PC or a 64-bit Raspberry Pi with Linux on it. Use Cloudflare Tunnel or Tailscale Funnel in step 1, and you don't have to touch your router.
- A container platform. The setup script doesn't cover these, so you set it up by hand with the [operations guide](https://github.com/moor-cash/moorcash-relayer/blob/main/docs/operations.md). The platform has to keep exactly one copy running at all times, give it a disk that survives a restart, hold the key as a secret file, and let you turn request logs off.

## 1. Choose how wallets reach it

| Way                    | What it takes                           | Server's IP address  |
| ---------------------- | --------------------------------------- | -------------------- |
| Cloudflare Tunnel      | A domain on Cloudflare                  | Stays private        |
| Straight to the server | Any domain, with ports 80 and 443 open  | Public               |
| Your own proxy         | Any domain, or a free Tailscale address | Depends on the proxy |

### Cloudflare Tunnel

1. In the Cloudflare dashboard, open Networking, then Tunnels, and create a tunnel. A free account is enough.
2. Cloudflare shows an install command with a long token in it. Copy the token and keep it for step 2. Don't run the command itself, because the setup script starts the tunnel for you.
3. In the tunnel's Routes, add a published application. Give it a hostname such as `relay.example.com` and the service URL `http://localhost:8080`. If Cloudflare waits for the tunnel to connect first, do this after step 2.

Anyone who has the token can answer in your relayer's place, so treat it like a password.

### Straight to the server

1. Where you manage your domain, add an A record for a name such as `relay.example.com` that points at the server's IP address.
2. Let ports 80 and 443 through the server's firewall.

The setup script then starts Caddy, a small web server that gets the certificate and renews it. Anyone who looks up the name can see your server's IP address.

### Your own proxy

Choose this if the machine already runs nginx, Traefik or another web server, if a load balancer sits in front of it, or if you use Tailscale Funnel. The relayer answers on a port only this machine can reach, and your proxy sends requests there.

With Tailscale installed on the machine, run this before step 2:

```sh
sudo tailscale funnel --bg 8080
```

The first time, it asks you to approve Funnel in your browser. It then prints an address that ends in `.ts.net`, which is your public address. No port is opened, and visitors don't see your machine's IP address.

Any other proxy has to pass the visitor's address on in `X-Forwarded-For` and must not write request logs. The [operations guide](https://github.com/moor-cash/moorcash-relayer/blob/main/docs/operations.md) has a complete nginx example.

## 2. Run the setup script

On the machine that will run it, enter these two lines:

```sh
curl -fsSL https://raw.githubusercontent.com/moor-cash/moorcash-relayer/main/deploy/install.sh -o install.sh
bash install.sh
```

The script installs Docker if it is missing, downloads the agent to `/opt/moor-relayer`, and asks a few questions. Press Enter to accept the value in brackets.

| It asks for              | What to answer                                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Set it up anyway         | Type `y`. This is the script's own reminder that the registry isn't live yet.                                                    |
| Public address           | `https://` and the hostname from step 1.                                                                                         |
| Which one                | `1` for Cloudflare Tunnel, `2` for straight to the server, `3` for your own proxy.                                               |
| Port on this server      | Asked only for your own proxy. Press Enter for 8080, or type another free port.                                                  |
| RPC endpoints            | Press Enter for the public one. If you have your own, list them best first, separated by commas.                                 |
| Lowest and highest fee   | The range the agent keeps the fee in.                                                                                            |
| Gas limit                | The relayer sends nothing while gas is above this price.                                                                         |
| ETH to keep              | The relayer never spends the wallet below this.                                                                                  |
| MOOR to add to its stake | Leave it at 0 for now.                                                                                                           |
| Tunnel token             | Asked only for Cloudflare Tunnel. Paste the token from step 1. It isn't shown as you paste.                                      |
| Set up Telegram          | Type `n` to skip it. Otherwise create a bot with @BotFather, paste its token, and send the bot the message the script shows you. |

## 3. Back up the key and add gas money

The script creates a new wallet on the machine and shows its address when it finishes.

1. Copy `/opt/moor-relayer/deploy/secrets/relayer.key` to an encrypted backup that stays offline. Without that key, nobody can recover the ETH in the wallet or, later, your stake. Anyone else who gets it can take both.
2. Send ETH to the address on Robinhood Chain. If you send it on another network, it lands at the same address there, where the relayer can't use it.

The key sits on a machine that is always online, so keep no more in this wallet than you can afford to lose. The software is experimental and has had no independent review.

## 4. Check that it works

Replace the hostname with yours:

```sh
curl -fsS https://relay.example.com/health
```

If nothing answers, check the tunnel or proxy, the domain and the firewall, then the relayer's log.

`"ready":true` means the relayer can send. It says `false` while the wallet is at or below the ETH you told it to keep, gas is above your limit, or no RPC endpoint answers.

To see it the way the app does, enter your address on the [Run a Relayer Agent](/relayers/join) page. It reads your fee list from your browser and tells you whether it can be used.

## Looking after it

Every minute the agent checks the public address, the wallet, gas and the RPC endpoints. It moves the fee as gas moves and restarts the relayer when it stops answering. After three failed transactions in a row it pauses, then tries again later. It warns you when gas money runs low.

With Telegram set up, you also get a daily report, and the bot answers these commands from you alone:

| Command   | What it does                                                          |
| --------- | --------------------------------------------------------------------- |
| `/status` | Shows whether it is working, the ETH in the wallet and the gas price. |
| `/fee`    | Shows the fee it asks now and the range you set.                      |
| `/report` | Shows what it earned and spent since the last report.                 |
| `/pause`  | Stops taking transactions.                                            |
| `/resume` | Starts again.                                                         |

No command can move money or change a limit.

To update, run `bash install.sh` again. It keeps your key and settings.

To change a setting, edit `/opt/moor-relayer/deploy/.env` and restart:

```sh
cd /opt/moor-relayer/deploy && docker compose up -d
```

To read the log:

```sh
cd /opt/moor-relayer/deploy && docker compose logs -f relayer
```

The [operations guide](https://github.com/moor-cash/moorcash-relayer/blob/main/docs/operations.md) lists every alert and what to do about it, and shows how to set everything up by hand.

## What you owe the people who use it

Your relayer sees the IP address of everyone who sends through it. The agent never writes those addresses down. Keep it that way: turn off request logs in whatever sits in front of it, whether that is Cloudflare, a load balancer or your own web server.

You are responsible for following the law that applies to you.

## When the registry opens

Your relayer then registers its address and puts up a stake in MOOR. From that moment the app picks among all registered relayers, Moor's included, [by the same draw](/docs/relayers). The rules show on the [Run a Relayer Agent](/relayers/join) page as soon as they are set, and the steps to register will be added here.
