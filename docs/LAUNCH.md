# Launch runbook

How to put TelcoinPoker on https://telcoinpoker.com with a table on the Adiri testnet, and how to run it afterwards. **Testnet only.** The contracts are not audited, so nothing here is for mainnet or for real money. Section 11 lists what is missing before that could change.

Commands on the host run from the repository folder. `dc` stands for `docker compose -f infra/docker-compose.yml`; section 7 sets it up.

## 1. What runs where

```
 browser
   |  https://telcoinpoker.com  (www redirects here)
   |  https://api.telcoinpoker.com  and  wss://api.telcoinpoker.com/ws
   +-----------------------------> one Linux host (VPS), Docker Compose
                                     caddy     TLS, reverse proxy; ports 80 and 443
                                       |
                                     web       the web app (section 7a)
                                     server    API, sign-in, table service (one process)
                                       |  \
                                       |   +--> Telcoin Network RPC (Adiri, chain 2017)
                                     postgres  accounts and statistics
                                     backup    a database dump every day
                                     admin     the operator's dashboard at /admin, behind a password

 GitHub Actions: tests every change; builds the server image and puts it in ghcr.io
```

- All chips and lobby balances are in the contracts on the chain. None are on the host.
- The host runs exactly one server process. The table's transactions leave from one key in a fixed order, so a second copy would break the table.

## 2. Accounts you need

1. **GitHub**: holds the code, runs the tests and stores the server image.
2. **Spaceship**: you own `telcoinpoker.com` there. You need its Advanced DNS page.
3. **A VPS provider**: any of these runs the six containers that start by default. Take an x86 (Intel or AMD) machine with Ubuntu 24.04, 2 GB of memory and a public IPv4 address. The image is not built for ARM.

| Provider | Price | What its rules say about gambling (read 2026-12-22) |
|---|---|---|
| DigitalOcean Droplet | check current pricing: https://www.digitalocean.com/pricing/droplets | The [acceptable use policy](https://www.digitalocean.com/legal/acceptable-use-policy) does not mention it |
| AWS Lightsail | check current pricing: https://aws.amazon.com/lightsail/pricing/ | The [acceptable use policy](https://aws.amazon.com/aup/) does not mention it; it forbids illegal activity |
| Akamai (Linode) | check current pricing: https://www.linode.com/pricing/ | The [acceptable use policy](https://www.akamai.com/legal/acceptable-use-policy) does not mention it |

Do not use Hetzner: its [terms](https://www.hetzner.com/legal/terms-and-conditions/) (8.2) list gambling among forbidden content. "Does not mention it" is not permission. Ask the provider in writing before anything other than test TEL is ever at stake. Netlify's [policy](https://www.netlify.com/legal/acceptable-use-policy/) does not mention gambling either.

## 3. Keys, and who holds them

| Key | What it can do | Where it lives |
|---|---|---|
| Operator | Creates tables, pauses and unpauses money coming in | Your own machine, with an offline copy. Never on the VPS |
| Compliance | Sets the flags that block an address from depositing or buying in | Your own machine, with an offline copy. Never on the VPS |
| Treasury | Receives the rake | Your own machine, with an offline copy. Never on the VPS |
| Relayer | Sends every transaction of one table and pays the gas | `infra/.env` on the VPS, with an offline copy |
| Test wallet | Holds the test TEL that pays for the launch | Your own machine |

The keys are made in `.telcoinpoker/launch/adiri/` in your home folder, outside the repository. No role can be moved to another key after the deployment. None of these keys can withdraw a player's balance: a withdrawal goes only to the player who owns it.

1. Make the keys: `npm run launch:keygen`. It also makes the faucet and house-bot keys of section 3a. A new deployment creates every table of `infra/launch/adiri.json` at once.
2. Send the operator test TEL from the test wallet: `npm run launch:fund-operator`
3. Deploy the contracts and create the table on Adiri: `npm run launch:deploy`. This also gives the relayer its first gas, and as its last step names the faucet key as the vault's sponsor (`launch:sponsor`, section 3a), so that the test-TEL claim can be paid into a player's lobby balance.
4. Write the host's table values to a file outside the repository: `npm run launch:env -- --out <file>`. It holds the relayer key and the balance under which the server warns. Copy its lines over the same names in `infra/.env` on the VPS (section 7), then delete the file.
5. Check the contracts, the table and the relayer's balance: `npm run launch:status`
6. Copy all four keys to offline storage now. Section 10 says what happens when one is lost.

Later on, from your own machine:

- Stop money coming in: `npm run launch:pause`. Allow it again: `npm run launch:unpause`
- Send the relayer more gas from the operator: `npm run launch:fund-relayer -- --amount <TEL>`

## 3a. More tables, the test-TEL claim and house bots

`infra/launch/adiri.json` has seventeen table entries of six seats. Tables 11 to 17 are the replacements of tables 1, 2, 3, 5, 6, 7 and 8 with the lower rake (see "Add tables to the live deployment" below): each takes the old one's number, players see it as that table, and everything this section says of a table holds for its replacement. Tables 1 to 4 have `houseBots: 5`: five bot accounts belong to each, twenty bot keys in all, and one seat always stays for a person. Tables 5 to 8 are for players only. Tables 9 and 10 are the tournament tables (`"kind": "tournament"`, PLAN §3.18). Table 4 is closed (`"closed": true`, see "Close and reopen a table" below). Rake is 1% on tables 11 to 17 (5% on tables 1 to 8, which they replace, and on the closed table 4) and nothing on tables 9 and 10, and the act, seed and settle timeouts are 45, 45 and 60 seconds on every table. One chip is 10^11 wei.

| Tables (with bots, players only) | Blinds (chips) | Buy-in (chips) | Hand fee (chips) | Rake cap (chips) |
|---|---|---|---|---|
| 1 and 2, 5 and 6 | 50 / 100 | 2,000 to 10,000 | 1 | 200 |
| 3, 7 | 500 / 1,000 | 20,000 to 100,000 | 10 | 2,000 |
| 4, 8 | 5,000 / 10,000 | 200,000 to 1,000,000 | 100 | 20,000 |
| 9 and 10 (tournaments) | 50 / 100 | 10,000 to 200,000 | 0 | 0 |

A tournament table charges no hand fee, so nothing repays the gas of its hands: **tournament hands are paid by the relayer.** Watch the relayer's balance in `launch:status`, above all around an event. The minimum buy-in of 10,000 chips is the start stack (100 big blinds). The maximum is only there so that the blinds can double six times. The launch tools refuse a tournament entry with a rake, a hand fee or house bots, with another minimum, or with a maximum under 20 times the big blind of level 6 (128,000 chips).

### Add tables to the live deployment (tournament tables, a new rake)

`launch:add-tables` creates every table of the config that the record lacks and leaves the others as they are. Today that is the tournament tables 9 and 10 and the replacements 11 to 17, so one procedure covers both.

A table's rake is fixed when it is created, so a new rake is a new table on the same contracts. Lobby balances stay valid and no deployment is needed. A replacement's entry carries `"replaces": <id>`, which names an earlier cash table and may name it once; it has the same house bots, which keep their keys and accounts. Do not set `closed` on the old table: `launch:env` leaves a table out as soon as the record holds its replacement, so the same config file describes the time before and after. It also writes `TABLE_NUMBERS` (`11:1,12:2,...`), the numbers the server shows, and `launch:status` heads a replacement as `Table 8 (id 17)`.

The new settings need a server image that has the tournament mode and reads `TABLE_NUMBERS`: an older one would run the tournament tables as ordinary cash tables. Take a backup first. `npm` commands run on your own machine, `dc` commands on the host. **Until step 9, change nothing in `infra/.env` or `infra/.env.bots` and run no `dc up`:** `dc start server` then brings back the stopped server with its old settings and image.

1. Create the tables: `npm run launch:add-tables -- --dry-run`, then `npm run launch:status` (the operator needs a little test TEL for one transaction per table; `npm run launch:fund-operator` sends it), then `npm run launch:add-tables`. Commit `infra/launch/deployment.adiri.json`. The server keeps playing the old tables. If the command stops half way, run it again.
2. Tell players the time in the player chat. `npm run launch:status` until no person sits anywhere (the house bots' addresses are listed with the tables they belong to).
3. `npm run launch:pause`. Deposits and buy-ins are refused and no new hand opens; leaving and withdrawing always work. The server keeps running. The table page shows no notice: a seated player sees a table that deals no hand, and a buy-in is refused. Run `npm run launch:status` again, for a person who sat down just before the pause; let them leave.
4. `dc --profile bots stop bots`. Each bot leaves its seat through the running server, after the hand it is in (it waits up to 45 s). The server removes a bot that did not get out after 60 s offline, so wait two minutes before the next step.
5. `dc stop server`. A stop removes nobody from a seat. If the last lines of `dc logs server` say `stopped with the hand still open`, go back with `dc start server`, wait two minutes and repeat this step.
6. `npm run launch:sweep -- --server-stopped`. It needs the relayer key only, and refuses while any table has a hand open or the relayer has a transaction waiting. A server that stopped cleanly has swept already, and the command then says that there is nothing to sweep.
7. `npm run launch:status`. Every table must say `every seat is empty` and `no hand is open`. If one does not, run `dc start server` (the old settings), wait at least two minutes so that the server ends the hand and removes the players who are offline, ask a player who is still there to leave, and repeat from step 5.
8. `npm run launch:env -- --out <server file> --bots-out <bots file> --api-origin https://api.telcoinpoker.com --web-origin https://telcoinpoker.com`. It reads the chain and writes nothing while a replaced table has a seat taken or a hand open. `--replaced-checked` writes all the same: use it only when what is left there may stay until its owner leaves from their own wallet.
9. On the host, put the new version there as in section 9, "Update to a new version", steps 2 to 4 (`git pull` brings the `infra/docker-compose.yml` that passes `TABLE_NUMBERS`), and before its `dc up -d` copy the server file's lines over the same names in `infra/.env` and the bots file into `infra/.env.bots`, then delete both files. `TABLE_NUMBERS` is new and `infra/.env` does not have it yet: add its line. If `infra/.env` has a `WEB_IMAGE` line, set it to the same SHA as `SERVER_IMAGE`. Run `dc up -d` without the bots profile.
10. Check `/readyz` and `npm run launch:status`. Check also that `https://api.telcoinpoker.com/api/tables` gives ids 11 to 17 with `number` 1, 2, 3, 5, 6, 7, 8.
11. `npm run launch:unpause`.
12. `dc --profile bots up -d bots`.
13. Give the swept rake to the faucet: `npm run launch:recycle-rake -- --dry-run`, then without `--dry-run`.

### Recycle the rake into the faucet

`npm run launch:recycle-rake` sends what the treasury account holds, less the gas of that transfer, to the faucet account, which pays new players' claims and the sponsored deposits. It takes no address: the target is the faucet key's address, and on a vault with a sponsor it must be the sponsor, or nothing is sent. It reads the treasury key from the key folder on your machine; that key never goes to the server. Only the treasury signs, so the server may keep running. `-- --dry-run` prints both balances and the amount and sends nothing, and a balance that does not cover the gas is said and nothing is sent. After sending it prints both balances again, in TEL and in chips. `launch:status` shows the treasury's balance.

### Close and reopen a table

A table cannot be removed from the contract. Closing one takes it out of the server's settings: `"closed": true` on its entry in `infra/launch/adiri.json` makes `launch:env` leave it out of `TABLE_IDS`, `HOUSE_BOTS` and `HOUSE_BOT_KEYS`. The table stays on the contract and in the record, `launch:status` says `closed` for it and still checks its parameters and money, and `launch:add-tables` does not count the flag as a change of the table. The bots of a closed table keep their keys and balances, and `launch:fund-bots` and `launch:drain` still reach them. No tool moves or frees a seat because of the flag.

**Never close or reopen a table while anybody sits at any table.** The change needs a restart of the server, and the server no longer serves a closed table, so a stack left there stays in the seat until its owner leaves from their own wallet or you reopen the table.

1. Run `dc --profile bots stop bots` on the host, then `npm run launch:status` until every table says `every seat is empty`.
2. Add `"closed": true` to the table's entry to close it, or remove that line to reopen it. Commit the change.
3. `npm run launch:env -- --out <server file> --bots-out <bots file> --api-origin https://api.telcoinpoker.com --web-origin https://telcoinpoker.com`
4. On the host, copy the server file's lines over the same names in `infra/.env` and the bots file into `infra/.env.bots`, delete both files, then run `dc up -d` and `dc --profile bots up -d bots`. Check `/readyz`.
5. `npm run launch:status`.

A table that exists cannot be changed or removed, its seats and bot count included. `launch:add-tables` adds the config's tables after the recorded ones only when the recorded ones are the config's own. A deployment with the earlier four tables is not, so it needs a new deployment (section 9a); `launch:status`, `launch:pause`, `launch:sweep` and `launch:drain` still work on its record.

Run these on your own machine, in this order:

1. Make the faucet key and the twenty bot keys (`bot-1` to `bot-20`): `npm run launch:keygen`. It only adds the files that are missing; the four launch keys are not touched. Copy the new files to offline storage.
2. See what would be created: `npm run launch:add-tables -- --dry-run`. It sends nothing and reads no key.
3. Create the tables: `npm run launch:add-tables`. The operator pays the gas. The tool writes `infra/launch/deployment.adiri.json` after each table: commit that file. If it stops half way, run it again; it creates only what is missing.
4. Give the operator the TEL that the faucet and the bots will get, plus gas: `npm run launch:fund-operator -- --amount <TEL>`
5. Fill the faucet: `npm run launch:fund-faucet -- --amount <TEL>`
6. Fill the bots, this much each: `npm run launch:fund-bots -- --amount <TEL>`. A bot keeps three buy-ins of the middle of its table's range in the lobby: 0.0018 TEL at tables 1 and 2, 0.018 TEL at table 3 and 0.18 TEL at table 4. The command sends every bot the same amount, so `--amount 0.2` covers table 4 and takes 4 TEL from the operator for the twenty; step 4 has to include it.
7. Write the two env files, outside the repository:
   `npm run launch:env -- --out <server file> --bots-out <bots file> --api-origin https://api.telcoinpoker.com --web-origin https://telcoinpoker.com`
8. Check tables, seats, the faucet and the bots: `npm run launch:status`

**The claim without a fee.** A `PlayerVault` of contract revision 4 lets one address, its sponsor, pay a player's first deposit. The player signs one message and sends no transaction: the claim goes into the lobby balance, a small part of it into the wallet, and the message authorizes the session key. The server offers this only while the vault's `sponsor()` is the faucet key's address; otherwise a claim is sent to the wallet as before.

- `npm run launch:sponsor` names the faucet as the sponsor. The operator signs and pays the gas. It reads `sponsor()` first and sends nothing when it is already the faucet, so it can be run again. `-- --dry-run` shows what it would send. `launch:deploy` runs it by itself.
- `npm run launch:status` shows the sponsor, whether it is the faucet's address, and the faucet's balance.
- On a deployment of revision 3 or earlier the vault has no sponsor: `launch:sponsor` says so and sends nothing.
- The part sent to the wallet is 0.01 TEL unless the server is told otherwise. To change it, add `--to-wallet <TEL>` to `launch:env`; it must be below the claim amount. Without the flag the env file does not name it.

The server file now also holds:

| Name | Value |
|---|---|
| `TABLE_IDS` | every table of the record that is not closed or replaced, such as `9,10,11,12,13,14,15,16,17` |
| `TABLE_NUMBERS` | the number each replacement is shown under, such as `11:1,12:2,13:3,14:5,15:6,16:7,17:8`; empty while nothing is replaced |
| `FAUCET_PRIVATE_KEY` | secret: the key that pays the test-TEL claim, never the relayer key |
| `FAUCET_CLAIM_WEI` | what one claim sends, from `funding.faucetClaimWei` in `infra/launch/adiri.json`: `1000000000000000000` (1 TEL, shown as 10,000,000 chips) |
| `HOUSE_BOTS` | the bots' addresses by table: `1:0xAbc...,0xDef...;2:0x123...` (five for each of tables 1 to 4 that is not closed, or for its replacement) |
| `FAUCET_TO_WALLET_WEI` | only when `--to-wallet` was given: the part of a claim without a fee that goes to the wallet |

`infra/docker-compose.yml` passes the server only the names it lists. `FAUCET_PRIVATE_KEY`, `FAUCET_CLAIM_WEI` and `HOUSE_BOTS` must be listed there before the hosted server sees them. `FAUCET_TO_WALLET_WEI` is not listed there yet, so the hosted server uses its default of 0.01 TEL until it is.

The server file also sets `WS_MAX_CONNECTIONS_PER_IP` to 20 plus the number of bots in the settings (35 for the fifteen bots while table 4 is closed, also after the rake change), and it must reach `infra/.env` with the other values. The server allows 20 WebSocket connections per address by default, and the twenty bots connect from one address, so they would use all of it.

The bots file is for the bot process only. It holds `TELCOIN_NETWORK`, `HAND_LEDGER_ADDRESS`, `PLAYER_VAULT_ADDRESS`, `TABLE_RPC_URL`, `BOT_API_ORIGIN`, `BOT_WEB_ORIGIN` and `HOUSE_BOT_KEYS` (secret; the same shape as `HOUSE_BOTS`, with private keys in place of addresses).

`launch:sweep` does not return TEL from the faucet, the gift wallet or the bots. `launch:drain` does, once their processes are stopped:

```
npm run launch:drain -- --return-to <your address> --server-stopped --bots-stopped --admin-stopped --dry-run
```

Read what it would move, then run it again without `--dry-run`. A bot leaves its seat and withdraws its lobby balance with its own key, then each wallet sends what it holds, less the gas of that transfer. The most that can stay in a wallet is 21,000 gas at the fee the transfer offered. `--return-to` must be checksummed and none of the drained keys. `--keys faucet,gifts,bots` is the default; `relayer` and `operator` are drained only when named, because a live deployment needs their gas. `--admin-stopped` is needed while `gifts` is in the set. It reads the current deployment record, so run it before a new deployment replaces that record (section 9a).

A bot without enough gas to leave is not drained: the command prints what it needs and the `launch:fund-bots` line, drains the others and ends with code 1. It refuses a key with a transaction waiting for a block, and sends nothing at all while a bot's table has a hand open.

**Table votes.** Players can vote to remove a house bot and to double the blinds (PLAN §3.12 "Votes"). They appear when the host runs a server image that has them. Votes on bots work with the present contracts. Votes on blinds need a `HandLedger` deployed on 2026-12-23 or later: on an earlier one the page says that the blinds cannot change. A new `HandLedger` means a new deployment with a new `PlayerVault`: follow section 9a. The held seat after a lost stack and the out-of-chips popup (PLAN §3.12 "Out of chips") also appear only when the host runs a server image that has them.

## 4. DNS records at Spaceship

In Spaceship, open the domain's Advanced DNS and remove any parking or forwarding records for `@` and `www`. Add:

| Type | Host | Value | For |
|---|---|---|---|
| A | `@` | the VPS's IPv4 address | the web app |
| A | `www` | the VPS's IPv4 address | the redirect to the web app |
| A | `api` | the VPS's IPv4 address | the API host |

- **Do not add an AAAA (IPv6) record for `@`, `www` or `api`.** The host answers on IPv4 only, so that the rate limits see each visitor's own address.
- If the domain has CAA records, they must allow `letsencrypt.org`. Caddy uses it by default.
- A change can take up to a day to reach everybody. Check with `nslookup api.telcoinpoker.com`.

## 5. The web app's settings

The web app is the `web` service of the Compose stack (section 7a). Sign-in works only on the exact address in `WEB_ORIGIN`, `https://telcoinpoker.com`.

| Name | Value | Where it is set | When it is missing |
|---|---|---|---|
| `NEXT_PUBLIC_API_ORIGIN` | `https://api.telcoinpoker.com` | `infra/launch/web.env` | The build succeeds without a warning, but in same-origin mode: browsers call the web app's own address instead of the API host, and the pages have no Content-Security-Policy |
| `API_ORIGIN` | `http://server:4000` | `infra/docker-compose.yml` | Calls from the web server go to `http://localhost:4000` and fail |
| `NEXT_PUBLIC_SITE_ORIGIN` | `https://telcoinpoker.com` | `infra/launch/web.env` | The site works, but the sitemap is empty and link previews have no fixed site address |
| `SSR_SHARED_SECRET` | a random value, never in the image | `infra/.env` | The site works, but the API's rate limits count all server-rendered traffic as one client |

A `NEXT_PUBLIC_` value is written into the pages when they are built. Changing one does nothing until a new image.

## 6. The server image

The image holds the server and the web app. Every push to `main` that touches the server, `web`, `packages/shared` or `infra` runs the "Server image" workflow. It writes `ghcr.io/fabcrowd/telcoinpoker-server` with two tags: the full commit SHA and `latest`. Use the SHA.

The workflow does not run for a commit that touches none of those paths, and it does not wait for CI. So the version to deploy is the newest commit that has an image, with CI green on that commit. Both show on the repository's Actions page: take the newest successful "Server image" run and check the "CI" run of the same commit.

On 2026-12-22 the package could be pulled without a login, so the VPS needs no token while it stays public. If it is made private, make a GitHub personal access token (classic) with only the `read:packages` scope: https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry

## 7. Set up the VPS

1. Create the machine with your SSH public key and log in. In the provider's own firewall, allow TCP 22, 80 and 443 and nothing else. Use the provider's firewall rather than `ufw`: Docker's published ports go around `ufw`. On Spaceship (the host in use since 2026-12-22) SSH is on port 22022, and a machine created without the key can still get it: VPS Manager, the machine, "Virtual Machine access", "Launch command line" opens a root shell in the browser without a password. Add the `api` DNS record before the first start.
2. Install Docker from its apt repository, following https://docs.docker.com/engine/install/ubuntu/. The last command there installs `docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin` and `docker-compose-plugin`.
3. Get the repository. A private repository needs a read-only deploy key.

   ```
   git clone https://github.com/fabcrowd/TelPoker.git telcoinpoker
   cd telcoinpoker
   ```
4. Log in to the image registry. Skip this step while the package is public (section 6). Otherwise paste the token from section 6 when asked for a password.

   ```
   docker login ghcr.io -u <your GitHub user name>
   ```
5. Make the settings file and fill in every value. Its comments explain each one.

   ```
   cp infra/.env.example infra/.env
   chmod 600 infra/.env
   openssl rand -hex 32    # once each for POSTGRES_PASSWORD, SSR_SHARED_SECRET and ADMIN_PASSWORD
   nano infra/.env
   ```

   The table values come from section 3. You can leave all five empty at first and bring the site up without a table.
6. Make the shorthand, now and for later logins:

   ```
   echo "alias dc='docker compose -f $PWD/infra/docker-compose.yml'" >> ~/.bashrc
   source ~/.bashrc
   ```
7. Check that the settings are complete. This prints nothing when they are.

   ```
   dc config --quiet
   ```
8. Start. The `api` DNS record must already point here, or Caddy cannot get its certificate.

   ```
   dc up -d
   dc ps
   ```
9. Check from your own computer:

   ```
   curl -i https://api.telcoinpoker.com/healthz
   curl -i https://api.telcoinpoker.com/readyz
   ```

   Both must answer 200. `healthz` means the server has finished starting and answers requests. `readyz` means the database answers and no table is halted. It stays 200 when the relayer is low on gas; the body then says `"relayerLow":true`.

   With a table set, the server starts the table service before it listens. Until that is done nothing answers, `/healthz` included, and Caddy returns an error. It waits up to 10 minutes for transactions that an earlier process left pending. When it cannot read the Adiri RPC, or those transactions do not land in time, the process ends and the container restarts in a loop until the start works. `dc logs server` shows the reason.

If the certificate does not arrive, read `dc logs caddy`. The usual causes are a DNS record that is not visible yet and a closed port 80 or 443.

## 7a. The web app on the API host

The host serves the web app too. The app is in the server image, and the `web` service runs it from there behind Caddy.

**What runs.** Caddy serves `WEB_SITE_ADDRESS`: `/admin` goes to the dashboard and everything else to `web:3000`. It sends `WEB_WWW_ADDRESS` on to `WEB_ORIGIN` with the same path. The `web` service publishes no port and has 512 MB of memory at most. Caddy writes each visitor's address into `X-Forwarded-For`, and `TRUST_EDGE_FORWARDED_FOR=1` tells the web app to pass it on to the API, so that the rate limits count visitors one by one. Do not add the web container to the server's `TRUSTED_PROXIES`.

**Memory and processor.** The host has 2 GB of memory and one core. It has a 2 GB swap file at `/swapfile` with `vm.swappiness=10` (set up 2026-12-24), because 2 GB of memory leaves no room for a spike. When both are busy, the table server gets the processor before the web app (`cpu_shares`).

**Build values.** The public origins are written into the app when the image is built. They are in `infra/launch/web.env`, which the "Server image" workflow reads. A change there needs a new image. `SSR_SHARED_SECRET` is not in the image: the `web` service reads it from `infra/.env`.

**First start** on a host that runs without it. The running tables are not touched.

1. Find the newest commit that has an image, with CI green (section 6). On the host: `git pull`. Run `docker version` and `docker compose version`: the health check's `start_interval` in the compose file needs Docker Engine 25 and Docker Compose 2.20.2 or newer.
2. In `infra/.env`, set `WEB_IMAGE=ghcr.io/fabcrowd/telcoinpoker-server:<SHA>`. Leave `WEB_SITE_ADDRESS` and `WEB_WWW_ADDRESS` out for now. An image from before the web app was added cannot run this service.
3. `dc pull web`
4. `dc up -d --no-deps web`, then `dc up -d --no-deps --force-recreate caddy`. Open game channels drop and the pages connect again.
5. `dc ps web` must say `healthy`. If it does not, read `dc logs web`.

`WEB_IMAGE` now holds the web app on this version: a later change of `SERVER_IMAGE` does not move it. At the next server update, remove the `WEB_IMAGE` line so that the web app follows the server again, or set it to the new SHA yourself.

On a new host, `dc up -d` (section 7) starts it with everything else.

**Test through Caddy before DNS points here.** Without the two address settings, the web app answers plain http under the name `web.localhost`. From your own computer:

```
curl -i -H "Host: web.localhost" http://<VPS address>/about
curl -i -H "Host: www.web.localhost" http://<VPS address>/leaderboard
curl -i -H "Host: web.localhost" http://<VPS address>/admin
```

The first answers 200 with a `Content-Security-Policy` header, the second 301 to `WEB_ORIGIN`, and the third 401. This connection is not encrypted, so send no password and no session cookie over it. A browser cannot make this test, and sign-in works only on the address in `WEB_ORIGIN`.

**The switch.** From the DNS change until Caddy holds the certificates, https fails for visitors whose resolver already gives them the new address, and HSTS leaves their browsers no http to fall back to. Keep that time short:

1. Change the DNS records first (section 4).
2. Confirm them at the domain's own name servers: `nslookup -type=NS telcoinpoker.com` names them, then `nslookup telcoinpoker.com <name server>` and `nslookup www.telcoinpoker.com <name server>` must show the VPS.
3. At once, set these in `infra/.env` and run `dc up -d --no-deps caddy`. Other resolvers still give the old address for the record's lifetime (30 minutes today). Recreating Caddy drops the game's WebSockets for a few seconds, so do it between hands.

```
WEB_SITE_ADDRESS=telcoinpoker.com
WEB_WWW_ADDRESS=www.telcoinpoker.com
```

Do not set the two names before DNS points here: every failed try counts against Let's Encrypt's limits. Check `https://telcoinpoker.com`, the `www` redirect, a sign-in and `/admin`, and read `dc logs caddy` if a certificate does not arrive.

**Update the web app alone**, without a restart of the table server: set `WEB_IMAGE` to the new SHA, then `dc pull web` and `dc up -d --no-deps web`. When the web app needs something new from the server, update the server first (section 9). While `WEB_IMAGE` is left out, the web app follows `SERVER_IMAGE`, and an update of the server replaces both.

**Roll back.** Set `WEB_IMAGE` to the earlier SHA and run `dc up -d --no-deps web`.

## 8. Go-live checklist

- [ ] `SERVER_IMAGE` names the SHA of the newest commit that has an image, and CI is green on that commit (section 6).
- [ ] `TELCOIN_NETWORK=adiri`.
- [ ] `/healthz` and `/readyz` answer 200 over https.
- [ ] `https://www.telcoinpoker.com` ends up on `https://telcoinpoker.com`.
- [ ] Sign in, choose a username, sign out, on a computer and on a phone.
- [ ] Two wallets sit down, play a hand, leave and withdraw. The withdrawal arrives in the wallet.
- [ ] `npm run launch:status` shows the expected contracts and enough gas in the relayer.
- [ ] All four keys have an offline copy. Only the relayer key is on the VPS.
- [ ] `dc ps` shows `backup` as healthy, and one restore drill has passed (section 9).
- [ ] Something outside the host checks `https://api.telcoinpoker.com/readyz` every few minutes. It sends you a message when the status is not 200, and also when the body contains `"relayerLow":true`, because the status stays 200 then.
- [ ] The site says that it is a testnet, that the contracts are not audited and that the operator can see live cards.

## 9. Day-to-day

**The admin dashboard.** Open https://telcoinpoker.com/admin. The browser asks for the user name and the password, `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `infra/.env` on the host (an empty user name accepts any). The page shows what needs attention, the tables, every registered player with their chips in the wallet, in the lobby and at the tables, the last 14 days and the test-TEL claims, and refreshes every 15 seconds. Somebody who signed in and never chose a username is not registered and is not listed.

- Caddy forwards `/admin` to the `admin` service on both names, the site's and the API's.
- **Give chips.** "Give chips" beside a player sends test TEL from the gift wallet to that player's own wallet, at most 10,000,000 chips (1 TEL) at a time. The player then adds the chips to the lobby. Every gift is kept in the database table `admin_gifts` and shown on the page.
- **Chips cannot be taken away**, and a balance cannot be set to a number. Only the owner of a wallet can move what is in it, and only the owner of a lobby balance can withdraw it. The contracts give the operator no such power, on purpose.
- To turn giving on: `npm run launch:keygen` adds the key `gifts`, `npm run launch:fund-gifts -- --amount <TEL>` fills the wallet, and the key goes into `infra/.env` as `ADMIN_GIFT_KEY`. Then start the service again with the command below. The key must be this one, never the relayer's or the faucet's: two programs that send from one account get in each other's way. Without the key the page only shows things. It works on the testnet only.
- One gift is sent at a time. If one stays "on its way" for long, the chain has not taken it: the page keeps offering the same transfer again, never a second one. Any other transaction from the gift wallet with the same nonce ends the wait, and after 10 minutes the page then shows the gift as probably not sent.
- Whoever has the password can give away what the gift wallet holds, so keep little in it.
- **Pages.** The navigation at the top leads to Overview (the page described above), Games, Players, Ecosystem, Chain, Chat and Log.
  - **Games** plans a game at a set time (PLAN §3.18); it works when `WEB_ORIGIN` is set. To plan one: under "Plan a game" choose "Open a table at a set time" (a cash table) or "Tournament" (table 9 or 10), pick the table, give a name, and enter the date and time in your own time zone or press "In 1 hour", "Tonight 8 PM" or "Tomorrow 8 PM". For an opening choose when the table stops taking new players (now, 1 hour or 10 minutes before; people already seated may stay); for a tournament the minutes per level and the least number of players. Read the line that says what will happen, then press the button. A table with a game ahead shows as taken. "Coming up" lets you move a game or call it off (the reason is public) until it starts; a running tournament cannot be changed. "Past" shows the last 20 with the winner and the places. The overview names the next game.
  - **Players** lists every registered player with search, a filter (seated now, played in 24 hours or 7 days, new in 7 days, never played, claim stuck, claim failed, excluded, muted, house bots) and an order, 50 a page, and "Download this list as CSV" gives the whole filtered list as a file. The file holds wallet addresses and countries: keep it private.
  - **A player's profile** opens from their username: identity, chips in the wallet, in the lobby and at a table, the session key and compliance flags read from the chain, statistics for 7 days, 30 days and all time, the last 25 hands, claims, gifts, chat messages, the number of live sign-ins, what the operator did to this player before, and the `launch:` commands with the player's address filled in.
  - **Ecosystem** shows the room as a whole: people who played today, in 7 and in 30 days, new players and hands per day for 90 days, hands per table, players by country, how far registered people got (claimed, played, played on a second day), retention by sign-up week, the chips held by the vault and by the tables, and the test TEL given out. House bots are never counted as people, and sample hands never count.
  - **Chain** shows what the room does on the chain, read from the room's own contracts: transactions in all, per day and by kind (action, deal, blind, open, start, settle, buy-in, leave, deposit, withdrawal and the operator's own), hands opened, settled and voided, transactions per hand, rake taken and swept, hand fees charged, refunded and claimed, deposits, withdrawals, buy-ins and seat payouts, gas used, the network fees paid, and the relayer's network fees beside the hand fees it claimed. The first line says up to which block it has read and how many transactions still wait for their receipt. A reader inside the dashboard fills it: it starts with the dashboard when `PLAYER_VAULT_ADDRESS` and `WEB_ORIGIN` are set, which the Compose stack does, finds the deployment by itself, reads new events every 30 seconds and keeps them in tables named `admin_chain_*`, which it makes on first use. On its first start it needs about a minute for the events and about an hour for the receipts of 12,000 transactions (at most 8 calls a second to the RPC); until then gas and fees cover only the transactions read so far, and the page says how many wait. It holds no key and sends nothing. After a move to new contracts it starts a second set of figures for the new vault and the page offers both.
  - **Chat** shows the newest 100 messages with a Remove button each, and who is muted now.
  - **Log** lists every action taken from the dashboard, newest first: when, who (the user name of the login), what, on whom, and a detail.
- **Support actions** are on a player's profile under "Support". They work when `WEB_ORIGIN` is set for the `admin` service, which the Compose stack does. Each form says what it does:
  - *Mute for 24 hours* and *Unmute*: the mute also removes the player's messages, as a moderator's mute in the chat does; unmuting restores none. Open chat pages show it when they next load the chat. A message the player sends in the very moment of the mute can still appear: remove it on the Chat page.
  - *End sign-ins*: signs the player out of the website everywhere. It does not end play: a seated player keeps the seat and the session key.
  - *Exclude* (`staff`, `self_excluded`, `compliance`) hides the player from the leaderboard, the public profile and the chat and stops gifts (a staff account can still get them). It does **not** stop play, buy-ins or claims. To stop money coming in for an address, set a compliance flag with `npm run launch:flag`; the profile shows the command. Clearing `self_excluded` or `compliance` asks for the player's username and a note, and the log keeps the note.
  - *Allow a new claim*: when a player's test-TEL claim was mined and failed, it blocks them from claiming again. This removes the failed claim; the next claim is a new transfer. A failed claim of today then no longer counts toward the day's caps.
  - Every action is done once even when the form is sent twice, is refused when it comes from another site, and is in the Log. The table `admin_actions` holds the log and is made by the dashboard on first use.
- Apart from gifts, the support actions and the games it changes nothing: everything else it asks the database runs in read-only transactions. The actions write to `chat_mutes`, `chat_messages`, `sessions`, `players.excluded_reason`, `faucet_claims` and `table_events` only, and the chain reader to its own `admin_chain_*` tables, which a test pins. It holds no key but the gift key, so it cannot pause, flag, fund, move a seat or touch a balance: those stay with the `launch:` commands. It shows wallets beside usernames, which the public site never does: keep screenshots private.
- To look at the dashboard on made-up data on your own machine: `npm run admin:preview -w @telcoinpoker/server`, then open the printed address (user `admin`; the password is in `server/scripts/admin-preview.ts` and is good for made-up data only). `npm run admin:check -w @telcoinpoker/server` opens every page at a desktop and a phone size in Chrome, performs every action and ends with `ADMIN CHECK: PASS`. Run it after every change to the dashboard.
- **Admin pass: access by an NFT (PLAN §3.15).** A wallet that holds an admin pass opens the dashboard without the password, and you issue and revoke passes from your own wallet.
  - *Set it up once per network.* Build the contract first: `FOUNDRY_PROFILE=pass forge build` in `contracts/`. Then `npm run launch:admin-pass -- --issuer <your wallet's address> --dry-run`, then the same without `--dry-run`. It deploys the contract with the operator key, makes your wallet the issuer and gives it pass number 1, and writes `infra/launch/admin-pass.adiri.json`. The issuer must be a wallet you hold yourself: the tool refuses the address of any key on the server. `npm run launch:admin-pass -- --status` prints the issuer and the holders. Then put the address into `infra/.env` as `ADMIN_PASS_ADDRESS` (`npm run launch:env` writes it) and start the service again: `dc up -d --no-deps admin`. The table server reads it too (holders are hosts of the tables): recreate it while nobody sits at any table, `dc up -d --no-deps server`.
  - *Sign in.* Open https://telcoinpoker.com/admin, press "Sign in with your wallet" and sign the message. Signing moves nothing and costs nothing. A wallet without a pass is told so. "Use the password instead" on that page asks for the password as before.
  - *Issue and revoke.* The Admins page lists who holds a pass. "Issue a pass" with a wallet's address, or "Revoke" beside a holder, prepares the call and your wallet asks you to confirm a transaction on Adiri; it needs a little test TEL for gas. Only the issuer's wallet can do either: for anybody else the chain refuses the transaction. A revoked wallet is out of the dashboard within 30 seconds, and a new pass can take 10 seconds to work.
  - A pass cannot be sold, lent or moved by its holder. To move the issuer role to another wallet, call `transferIssuer` and then `acceptIssuer` from the new wallet (the explorer's contract page can do it).
  - Every holder has the whole dashboard, support actions and gifts included. The Log names the wallet that acted.
  - On the tables a pass makes its holder a host (PLAN §3.12 "Votes"): house bots and blinds only. It does not stop its holder from playing. An admin who must not play still needs the staff flag: `npm run launch:flag`.
  - *The password stays the way in when the chain or its RPC cannot be read*, because wallet sessions are then refused. Once the pass works you may empty `ADMIN_PASSWORD`; the dashboard is then open to pass holders only, and an RPC outage locks everybody out until it ends or the password is set again.
  - A move to new table contracts (section 9a) keeps the pass contract and its holders.
- After 20 different wrong tries within 10 minutes nobody can open the page, the owner included, until 10 minutes have passed or `dc restart admin`. The password needs 12 characters or more; a long random one is safest: `openssl rand -hex 32`. To change it, edit `infra/.env` and run `dc up -d --no-deps admin`.
- First start on a host that ran without it: `git pull`, add `ADMIN_PASSWORD` to `infra/.env`, start it with the command below, then `dc restart caddy` (open game channels drop and the pages connect again).
- An update of the dashboard alone, without touching the running tables: `SERVER_IMAGE=ghcr.io/fabcrowd/telcoinpoker-server:<SHA> docker compose -f infra/docker-compose.yml up -d --no-deps admin`. A later plain `dc up -d` puts it back on the image that `infra/.env` names.
- No answer: `dc ps admin` and `dc logs admin`.

**Logs.** `dc logs -f --tail 200 server`, and the same for `caddy`, `postgres` and `backup`. Docker keeps the last 100 MB of each.

**Restart.** `dc restart server`. The running hand gets a short time to end. A hand that does not end stays open on the chain; after the restart the server waits out its timeout, cancels it and every player gets their bets back. Restart between hands when you can.

**A halted table.** The server stops a table when a transaction of a hand fails or when its own calculation differs from the chain. It stays stopped on purpose, and `/readyz` answers 503.

1. Find the reason: `dc logs server | grep "table halted"`. Save that line and the log around it.
2. Players' chips are safe. A player can always leave from their own wallet, without the server.
3. If the reason is known and gone (an outage of the RPC, a relayer without gas), run `dc restart server`. The server cancels the open hand as above and goes on.
4. If the reason says that the server and the chain differ, do not just restart. Pause money coming in, keep the logs and find the bug first.

**The relayer runs low on gas.** Below `RELAYER_MIN_BALANCE_WEI` the server logs a warning and `/readyz` says `"relayerLow":true`, still with status 200. Send test TEL with `npm run launch:fund-relayer -- --amount <TEL>`; the server may keep running. If the relayer ran dry and the table halted, restart the server afterwards.

**Pause money coming in.** `npm run launch:pause`. Deposits and buy-ins are refused, and the contract also refuses to open a new hand. A hand that is already open can finish. Leaving and withdrawing always work. The table waits while money-in is paused and goes on by itself after `npm run launch:unpause`. In the rare case that the pause lands at the very moment a hand is being opened, that hand is not opened and the table waits in the same way, unless it is the third reverted opening in a row at that table: then the tables halt, and `dc restart server` after you unpause brings them back.

**Backups.** The database holds usernames, the country each player gave, sign-in sessions and hand statistics. It holds no money, no keys and no cards of a running hand. Losing it means that everybody signs in again and picks a username again, and that the statistics are gone.

- The `backup` service writes a dump a day to `infra/backups/` and keeps the newest 14 (`BACKUP_KEEP`). `dc ps` shows it as unhealthy when the newest is older than 26 hours.
- Take one now: `dc exec backup bash /scripts/backup.sh`
- Dumps on the host die with the host. Copy them off it at least once a week, from your own computer: `scp "<user>@<VPS address>:telcoinpoker/infra/backups/*.dump" .`. The files belong to root, so log in as root or copy them with `sudo` first. They contain personal data: keep them private.

**Restore drill.** Do it once before launch and then every few months. It does not touch the live database.

```
ls infra/backups
dc exec backup bash /scripts/restore.sh --check /backups/<file>
```

It prints the row counts and ends with "check passed".

**A real restore.** Players cannot use the site during it.

```
dc stop server
dc exec backup bash /scripts/restore.sh /backups/<file>
dc start server
```

The script refuses while the server runs. The old database stays under another name, which the script prints, until you drop it.

**The player chat.** Set `CHAT_MODERATORS` in `infra/.env` to the wallet addresses that may moderate, comma-separated, and run `dc up -d server`. Signed in with such a wallet, the "..." beside a message offers "Remove message" and "Mute for 24 hours"; the mute also removes everything that player wrote. While the value is empty nobody can remove a message from the site. Messages are deleted from the database after 30 days; the dumps keep them until the dump itself is gone.

**Update to a new version.**

1. Find the newest commit that has an image, with CI green on that commit (section 6). Take a backup.
2. On the host: `git pull`, then set `SERVER_IMAGE` in `infra/.env` to that commit's SHA.
3. `dc pull server`, then `dc up -d`, or `dc --profile bots up -d` when the house bots run: a plain `dc up -d` leaves the bots on the old image. Compose replaces only what changed. If `infra/.env` has a `WEB_IMAGE` line (section 7a), the web app stays on that version: set the line to the same SHA, or remove it, when the web app is to move too.
4. If `infra/Caddyfile` changed: `dc restart caddy`. Open game channels drop and the pages connect again.
5. Check `/readyz`. It can take a while to answer (section 7, step 9).

With the web app on the host (section 7a), this update moves the server and the web app together, because both run the image that `SERVER_IMAGE` names. To hold the web app on its version, set `WEB_IMAGE` to the SHA it runs before step 2, and remove that line when the web app is to follow the server again. When the web app needs something new from the server, update the server first.

**Go back to the version before.** Set `SERVER_IMAGE` to the earlier SHA and run `dc up -d`. This takes the web app back too. An image from before the web app joined the image has no web app in it, and `web` would restart in a loop: before you go back further than the first image built after the web app joined the image (the image of the merge commit of that change; the handoff names it), set `WEB_IMAGE` to that image's SHA or a later one. Database changes are not undone: the server only adds migrations. If the newer version changed the database in a way the older one cannot use, restore the backup from step 1 as well. Once the contracts of revision 3 are in use (section 9a), never go back to an image from before the change that carried revision 3: the older server ends a betting round by the old rule, and a hand with a covered short big blind would stall.
## 9a. Moving to a new deployment

Done twice on the real chain, both on 2026-12-25: from contract revision 2 to revision 3, and then to the eight six-seat tables, for which the keys of the day's first deployment were set aside as `adiri-rev3` because `adiri-old` was taken (`tasks/handoff.md` has both records). On the host, `/root/tp-move-stop.sh bots|server` does steps 4 and 7, and `/root/tp-move-start.sh <full commit>` does steps 17 and 18 from two files copied to `/root/tp-move-server.env` and `/root/tp-move-bots.env`.

**The move from revision 3 to revision 4** (the claim without a fee) follows the steps below with these differences:

- Step 1 applies as written, and can be done days ahead: a server of revision 4 also works with a revision 3 vault, where it simply does not offer the new claim. Pull the change that carries revision 4 into your own checkout before step 14.
- Before step 3, `npm run launch:status` on the revision 3 record says that there is no sponsored claim in this revision. All the other tools of steps 3 to 10 work on that record.
- After step 14, check that `infra/launch/deployment.adiri.json` says `"revision": 4` and stop if it does not.
- Step 14 also sets the sponsor, from the `faucet.key` of step 12. If it ends by saying that the sponsor is not set, the contracts are deployed all the same: fix the cause and run `npm run launch:sponsor`, not the deployment.
- At step 20 the status must show `sponsor ... is the faucet's address`. The server reads the sponsor again within a minute of a change.
- Players then see "Get free chips": one message to sign, no network fee, and the chips are in the lobby balance. An account that claimed before the move cannot claim again (see "What players see afterwards").

A contract change needs a new deployment: new contracts, a new relayer and so a new set of keys. Nothing is copied from the old contracts. Money left in the old `PlayerVault` stays there until its owner withdraws it. Votes to double the blinds are one reason to move: the contracts deployed on Adiri before 2026-12-23 have no `setBlindLevel`.

`npm` commands run on your own machine. `dc` commands run on the host. `npm run launch:rehearse:fork` rehearses the drain, the second deployment with `--again`, the clearing of seats still held on the first deployment with a hand open, and the withdrawals from the first vault afterwards. It does not rehearse the host or the players' part.

**Before the day**

1. Put a server image that matches the new contracts on the host first (section 9, "Update to a new version"). **Not for a move to contract revision 3** (the `removeSeat` guard and the covered short big blind, 2026-12-24): its server ends a betting round by a rule the revision-2 contracts do not have, so a hand with a covered short big blind would stall on them. For that move, leave the host on its image until step 7, merge the change that carries revision 3 on the day, pull it into your own checkout before step 14 (an old checkout would deploy the old contracts), check after step 14 that the new `infra/launch/deployment.adiri.json` says `"revision": 3` and stop if it does not, and set `SERVER_IMAGE` and `WEB_IMAGE` to the merged change's image between step 7 and step 18. The tools of steps 3 to 10 read the revision-2 record with the new code; `launch:env` and `launch:add-tables` refuse it, because they would put the new server on the old contracts.
2. Tell players the time, and ask them to leave their seats by then. There is no tool for an announcement: post it in the player chat.

**Empty the seats.** Do this while the server still runs. A graceful stop finishes or abandons the running hand and sweeps, and it removes nobody from a seat. A stack left in a seat stays with the old contracts. After step 19 its owner can free it from the new site's cashier, and you can free every seat in step 10.

3. `npm run launch:pause`. Proves: no deposit, no buy-in and no new hand. Players see that money cannot come in; leaving and withdrawing work.
4. `dc --profile bots stop bots`. Each bot leaves its table through the running server.
5. Wait for players to leave. The server removes a player who has been offline for 60 s to the lobby balance, while no hand can open. To remove the ones who keep the page open, run `dc stop caddy`, wait two minutes, then `dc start caddy`; the site's API is down meanwhile, and a page that reconnects before the server stops keeps any seat it still has.
6. `npm run launch:status`. Wait until every table says `every seat is empty`, as far as your players let you. A seat that is still held when the server is stopped is freed in step 10.

**Stop and take the old money back**

7. `dc stop server admin`. The last lines of `dc logs server` must not say `stopped with the hand still open`; if they do, start the server again, let it end or void the hand, and stop it.
8. `npm run launch:sweep -- --server-stopped`. Proves: rake is in the treasury and hand fees are in the relayer. It normally finds nothing, because the server sweeps as it stops.
9. `npm run launch:drain -- --return-to <your address> --server-stopped --bots-stopped --admin-stopped --dry-run`, then the same without `--dry-run`. Proves: the faucet, gift wallet and bots hold dust only. Leave the relayer and the operator out here.
10. `npm run launch:status`. Note the old `PlayerVault` address (also `contracts.vault` in `infra/launch/deployment.adiri.json`). If a table does not say `every seat is empty`, run `npm run launch:clear-seats -- --server-stopped --dry-run`, then the same without `--dry-run`, and check the status again. It ends an open hand by the contract's own timeouts and frees every seat; each stack goes to its owner's lobby balance in the old vault. It signs with the relayer key, sends no TEL to anyone, and names `launch:fund-relayer` if the relayer cannot pay the gas. If it stops at `--max-wait-minutes` (default 20), run it again. Then decide whether the old server will ever be started again, for example for a seat somebody still holds. If yes, start it with `dc start server` now, because it removes an offline player after 60 s, then repeat steps 7 and 8. Only if no, take the old relayer's and operator's test TEL, or leave it where it is until the new deployment has played its first hands, so that the old one can still be brought back: `npm run launch:drain -- --return-to <your address> --server-stopped --bots-stopped --keys relayer,operator`. Do it before step 11: after step 14 the command cannot reach the old keys. A server started later has no gas to remove anyone until `npm run launch:fund-operator` and `npm run launch:fund-relayer -- --amount <TEL>` have paid it, with the old keys and the old record still in place. The old compliance signer's gas and the treasury's rake stay in the kept keys; no command returns them.

**Deploy**

11. Move the old keys aside: rename `.telcoinpoker/launch/adiri` in your home folder to `adiri-old`. Keep it: these are the only keys that can unpause or flag on the old contracts. Do not unpause them.
12. `npm run launch:keygen`, then copy the new files to offline storage. To keep the faucet, the gift wallet and the house bots as they are (their balances, and the bots' accounts, names and bot label on the site), copy `faucet.key`, `gifts.key` and every `bot-N.key` from `adiri-old` into a new `adiri` folder before this command: it then makes the four role keys only. In that case drain only the bots in step 9 (`--keys bots`, without `--admin-stopped`), fund only the bots in step 15, and leave `ADMIN_GIFT_KEY` as it is in step 17. The move of 2026-12-25 was done this way.
13. `npm run launch:fund-operator`. Without `--amount` it sends what a deployment needs (the relayer's start, the compliance signer's gas and a reserve: 0.072 test TEL with the config of 2026-12-25). `-- --amount <TEL>` replaces that figure and does not add to it, so name the whole sum: the deployment's need plus what the faucet, bots and gift wallet will get.
14. `npm run launch:deploy -- --again`. It creates every table of `infra/launch/adiri.json` and writes the new record. The old record is kept beside it as `deployment.adiri.<block>.json`. Commit both.
15. `npm run launch:fund-faucet -- --amount <TEL>`, `npm run launch:fund-bots -- --amount <TEL>` and, when the dashboard gives chips, `npm run launch:fund-gifts -- --amount <TEL>`.
16. `npm run launch:env -- --out <server file> --bots-out <bots file> --api-origin https://api.telcoinpoker.com --web-origin https://telcoinpoker.com`

**Start**

17. On the host, copy the server file's lines over the same names in `infra/.env` and the bots file into `infra/.env.bots`. Set `ADMIN_GIFT_KEY` by hand from the new `gifts.key`. Then delete both files.
18. `dc up -d`, then `dc --profile bots up -d bots`. Check `/readyz` (section 7, step 9).
19. Set `NEXT_PUBLIC_EARLIER_VAULTS` in `infra/launch/web.env` to the old `PlayerVault` address (several are separated by commas), merge it, and update the web app with the new image (section 7a).
20. `npm run launch:status`. Proves: the new contracts, tables, seats, faucet, sponsor and bots, with no problem found.

**What players see afterwards**

- Usernames, statistics and chat stay: the database is the same.
- Lobby balances start at zero. In the table page's cashier, "Balance in an earlier vault" offers Withdraw for what a wallet left in the old vault. Only the owner can take it.
- The first deposit or buy-in asks the wallet to authorize a session key again.
- An account that already claimed test TEL cannot claim again, because the claim is remembered in the database, unless the claim amount (`FAUCET_CLAIM_WEI`) is raised: then it can claim the difference.
- A player whose seat was cleared in step 10 finds the stack in the old vault and takes it with Withdraw under "Balance in an earlier vault".
- A player who is still seated on the old contracts sees "Seat at table N of an earlier deployment" in the cashier, once step 19 has named the old vault. "Leave this seat" moves the stack to the old vault, and Withdraw then sends it to the wallet. For a stalled hand the same row offers the timed exits when the contract permits them. This needs no operator key: it works from the player's own wallet, also when the old relayer has no gas.
- You can do it for everyone. A seat on the old `HandLedger` can still be cleared after step 14 while the old relayer holds gas: `npm run launch:clear-seats -- --server-stopped --record infra/launch/deployment.adiri.<block>.json --dir <home>/.telcoinpoker/launch/adiri-old`, with `--dry-run` first. If that relayer was drained, send test TEL to its address first: `launch:fund-relayer` pays only the relayer of the current record.

## 9b. The Telegram group and its help bot

The site's community group on Telegram is served by one bot that we wrote (`server/src/telegram/`, PLAN §3.16). It answers the common questions and shows the open tables and whether the room is up, in a private chat (only the admins' group is answered in place): a help command sent in the group is answered to that person alone and removed, and the group sees only a short notice that deletes itself after 30 seconds, with the buttons "More topics" and "Play now". It tells the group when a player sits down at a table, at most 3 times an hour and 12 times a day (PLAN §3.16; `TELEGRAM_TABLE_ALERTS=off` switches this off). It also posts a pot of 100 big blinds or more (at most 3 times an hour and 10 times a day, more for a record pot; `TELEGRAM_POT_ALERTS`), the top players of the last 7 days every Monday at 18:00 UTC (`TELEGRAM_WEEKLY_LEADERBOARD`) and the last 24 hours at the tables every day at 01:00 UTC (`TELEGRAM_DAILY_RECAP`); all three are `on` unless set to `off` and need the group. Nothing about them is kept across a restart, so a bot started after a post's time waits for the next one, and a restart exactly over that time misses the post. It posts scheduled tables and tournaments too (PLAN §3.18; `TELEGRAM_EVENTS`, `on` unless set to `off`), which needs a server that has `GET /api/events`. While people play it says so now and then, at most every 45 minutes and 8 times a day, one message at a time (PLAN §3.16; `TELEGRAM_LIVE_UPDATES`, `on` unless set to `off`). The daily post needs a server that has `GET /api/recap` (update the server image before or with the bot). It also checks every person who joins, welcomes each new member in the group (only the newest welcome stays, at most one a minute; PLAN §3.16), and removes links to other sites. It gives the admins moderation commands, reports possible scam texts to the admins and, with a CAS key, bans known spammers (below; PLAN §3.16). It runs as its own process by long polling, so it opens no port and needs no address. It holds no wallet key and reads no database: it knows only its Telegram token, the public addresses of the site and, if you give one, the CAS key.

**No other bot is an admin of the group.** The well-known moderation bots ask for every admin right and are each run by one person or company. Copies of "verification" bots are the usual way accounts are stolen in crypto groups: they send a person to a page, or ask for a code or a QR scan. Our join check is six buttons inside Telegram and nothing else. If you ever add a second bot, never give it the right to add admins.

**What Telegram's rules say (read 2026-12-24; read them again before the group grows).** The Bot Developer Terms (telegram.org/tos/bot-developers) forbid, in 5.2(h), a bot that links to or helps with "regulated or questionable goods and services". Telegram decides what that covers, and a card-game site could be read that way even on a testnet. If Telegram removes the bot, the group stays and loses its help and its join check: switch "Approve new members" to approval by hand. Section 7 of the same terms allows only TON-based crypto in Mini Apps and in the bots of Mini Apps. This bot has no Mini App and must never get one. Telegram's ad rules ban ads for real-money gambling, so do not buy Telegram ads for the group.

**Set it up once, on your own Telegram account.**

1. Turn on two-step verification for your account (Settings, Privacy and Security). The group is only as safe as its owner's account.
2. Create the bot: in a chat with `@BotFather` send `/newbot`, give a name and a username that ends in `bot`. BotFather answers with the token. Put it straight into the key file `~/.telcoinpoker/telegram/telegram.env` (copy `infra/telegram.env.example` there and fill in `TELEGRAM_BOT_TOKEN`). Never paste the token into a chat, an issue or a commit. If it was ever shown somewhere, send `/revoke` to BotFather and use the new one.
3. Create the group (New Group, add the bot as its first member), then in the group's settings: Group Type "Public" with a short link; "Approve new members" on; Permissions for members: sending text and photos on, everything else off (videos, stickers and GIFs, music, files, voice and video messages, polls, embedding links, adding members, pinning, changing the group's info); Slow Mode 10 seconds; "Chat history for new members" visible. No topics at the start: a small group is easier to follow as one chat.
4. Make the bot an admin with exactly three rights: "Delete messages", "Ban users", "Invite users via link". Every other right stays off, above all "Add new admins", "Change group info" and "Remain anonymous".
5. Learn the group's number: start the bot (below) while `TELEGRAM_GROUP_ID` is empty. It logs one line with the id and the title of the group it is in. Put the id into the key file and start the bot again. From then on it moderates that group and leaves every other group it is added to.
6. For `/report`: create a second, private group for the admins, add the bot, read its id from the log the same way, and set `TELEGRAM_ADMIN_CHAT_ID`.
7. Send `/rules` to the bot in a private chat, copy the text into the group, add the line "Questions? Open @TelcoinPokerHelpBot and press Start." and pin it (the bot answers no command in the group). Set the group's description to: "Help and talk for telcoinpoker.com, a poker room on Telcoin's Adiri test network. Test chips have no value. Admins never message you first. Nobody asks you in Telegram for a seed phrase, a code, a QR scan or a wallet connection."
8. Test it with a second Telegram account: ask to join and tap the right symbol (you are let in, the private message offers "Start the help bot", and the group gets a welcome with "How to play" and "Play now"); ask again with another account or after leaving and tap a wrong one (declined); post a link to another site as a member (removed, with a short notice); send `/tables` and `/status` in the group (the command disappears, the answer arrives in your private chat with the bot, and the group shows "check your DMs for more information" for 30 seconds; from an account that never started the bot, the notice says to tap "More topics", and the tap and then Start give the answer). When ten notices have gone out in the last minute, an answer still arrives in private but the group shows nothing; from an account that never started the bot, the command then stays in the group. Such an account gets one notice in 30 seconds, and its further commands in that time are removed.

**What exists since 2026-12-24.** The bot is `@TelcoinPokerHelpBot`. The group is "TelcoinPoker" at `t.me/telcoinpoker`, and the admins' group is "TelcoinPoker admins"; both ids are in the key file. The bot runs as the `telegram` service on the host. The photos of the two groups and of the bot are the files in `docs/design/brand/telegram/`: a group's photo is set in its Edit panel, the bot's with BotFather's `/setuserpic`. Steps 2 to 7 are done; step 1 and step 8 are the owner's. Three things the steps above do not say, learned that day:

- Telegram's web client at `web.telegram.org/a` has no Slow Mode control. Set it in the phone app or at `web.telegram.org/k` (Edit, Permissions), and confirm with the check mark at the top.
- An account that deletes messages after a set time in all new chats (Settings, Privacy and Security, Auto-Delete Messages) gives a new group the same timer. Switch it to "Never" in the public group, or the pinned rules disappear with everything else. It is still on in the admins' group.
- "Approve new members" can be switched on only after the group is saved as public.

`/root/tp-telegram-check.mjs` on the host reads the group's settings and the bot's rights back from Telegram and prints no token and no name: `docker exec -i telcoinpoker-telegram-1 node --input-type=module < /root/tp-telegram-check.mjs`.

**Run it.** `/root/tp-update.sh` does not move this service: after an update of the server image, run the `up -d telegram` line below again. On your own machine: `npm run telegram -w @telcoinpoker/server` with the key file's values in the environment. On the host: copy the filled-in file to `infra/.env.telegram` (`chmod 600`), then `dc --profile telegram up -d telegram`; `dc logs -f telegram` shows it. It runs from the server image, so it needs an image that contains it. **Only one process may run with one token**: two take each other's updates. Stop the one on your machine before you start the one on the host.

**Moderation.** The bot needs "Ban users" (mute, kick, ban, the join check's bans) and "Delete messages"; step 4 gives both. An admin who uses a command needs "Ban users" too (`/del`: "Delete messages") and must have "Remain anonymous" off. Reply to a message of the person, then send one of:

- `/warn` (three in 7 days mute for 24 hours), `/unwarn`, `/warns`
- `/mute 10m`, `2h` or `3d` (1 hour without a time), `/unmute`
- `/kick` (they may ask to join again), `/ban`, `/unban` (also `/unban <id>`), `/del`
- `/raid on`, `/raid off` (no reply needed)

Words after the person and the time are the reason, which the admins' chat gets. A reply that also points at a second person (an `@username`, a mention or an id) does nothing, a forwarded command is ignored, and `/mute`, `/unmute` and `/warn` answer "Use /unban first" for a banned person.

A possible scam text is **only reported**: the admins' group gets a copy and one line, the message stays in the group and nobody is warned or muted. Look at it, then reply `/del` or `/ban` in the group, or send `/ban <id>`. A text that the link rules remove gets no copy. What the bot does on its own (scam reports, look-alike names, raid mode when more than 15 different people ask to join in 60 seconds, known spammers) is in PLAN §3.16. All of it is reported to the admins' group, so set `TELEGRAM_ADMIN_CHAT_ID`.

**Known spammers (CAS).** To get the key, sign in at combot.org and open Settings. Put it in the key file as `TELEGRAM_CAS_KEY=<key>` and start the bot again. From then on each check sends the person's Telegram user id to api.cas.chat. The key is a secret, like the token. If the admins' chat says that CAS refused the key, check that line. To let a wrongly listed person in, send `/unban <id>` (until the next restart) and add the id to `TELEGRAM_CAS_ALLOWED` (for good), then have them ask to join. Commercial use of CAS asks for a "Powered by CAS" credit (https://cas.chat).

**Day to day.**

- The bot's answers are in `server/src/telegram/answers.ts`. They name the site's buttons, so change them together with the site's common questions.
- A site whose links may stay in the group goes into `TELEGRAM_ALLOWED_HOSTS` (exact host names). The site itself, the Adiri explorer and the faucet are always allowed.
- The join check works only while "Approve new members" is on. If it is switched off, anybody can join unchecked; the bot then logs one line and tells the admins' chat, and does nothing to the people who join, except to ban those on the CAS list.
- Members may send text and photos, and the bot removes every other kind of message from a person who is not an admin. If you allow more in the group's permissions, the bot still removes it until `ALLOWED_KINDS` in `server/src/telegram/hygiene.ts` is changed.
- A log line "a message field this bot does not know" means Telegram has added a field. Nothing was deleted because of it; add the field's name to the fitting list in `hygiene.ts`.
- An admin who posts in the name of their own channel has that post removed. Post as yourself or as the group.
- A person who fails the join check three times in a day has every further request declined at once for a day, so they never show in the "Join requests" list. To let a real person in sooner, add them to the group yourself.
- A restart forgets warnings, `/unban` exemptions from CAS and raid mode.
- After a restart of the bot, a join request that was waiting gets no automatic answer any more. Look at "Join requests" after a restart and approve or decline what is left.
- The bot keeps no message and logs no message text. Do not switch on grammY's `DEBUG` output on the host: it prints request addresses, and those contain the token.
- At 100 members Telegram lets the owner hide the member list, and at 200 it lets the owner switch on its own "Aggressive Anti-Spam" (both in the group's settings; a bot cannot switch them). Switch both on then.

## 9c. Holder Distribution's data host

The host can also serve public data for the owner's other site, holderdistribution.com. It is no part of the poker room, and the room runs the same with or without it.

**What runs.** The `hd-live` service, behind the profile `hd`: one file of the public repository `fabcrowd/holderdistribution` (`scripts/live/liveServer.js`; that repository's `docs/LIVE-HOST.md` describes it) on the stock `node:22-alpine` image. Every 3 minutes it copies that site's data files from GitHub, and every minute it reads a price and some token balances from public services. It keeps all of it in memory and answers with JSON. Caddy serves it under `HD_DATA_SITE_ADDRESS`.

**What it can reach.** No more of the room than any visitor from the internet. It gets the commit, the SHA-256 and the allowed origin, and no other value of `infra/.env`. It has no volume and no published port, its file system is read-only, and it runs as an ordinary user without capabilities. Its network is its own and only Caddy shares it. So it cannot connect to the database at all, and it cannot connect to the table server, the web app or the dashboard directly: it can only ask Caddy for what Caddy serves to everybody. Like every container of the stack, it can also reach the host's own address, so what listens there (SSH) must not rely on being hidden. It holds no key and needs none. A test holds the compose file to this (`adiri/test/unit/launchStack.test.ts`).

**What it costs the host.** At most 256 MB of memory, on a host that has little to spare (section 7a), and the processor only when the table server and the web app leave it free (`cpu_shares: 128`). Its answers count toward the VPS's traffic allowance: a first visit to holderdistribution.com reads about 0.3 MB from here. If the room ever needs the memory, stop it (below). holderdistribution.com then reads the same data from its own host by itself.

**Which code runs.** The compose file names a commit of that repository and the SHA-256 of the file at that commit. The service downloads the file when it starts and refuses to start when the SHA-256 differs. So a change in that repository reaches this host only when the two values change here. To update, in a checkout of that repository on your own machine:

```
git fetch origin && git rev-parse origin/main
git show origin/main:scripts/live/liveServer.js | sha256sum
```

Put both values into `infra/docker-compose.yml` through a pull request (or, to try a version first, into `infra/.env` as `HD_LIVE_COMMIT` and `HD_LIVE_SHA256`). On the host: `git pull`, then `dc --profile hd up -d hd-live`. Values in `infra/.env` win over the compose file for as long as they are there, so remove the two lines again once the pull request is merged.

**First start.** The compose file gives Caddy one more network and one more value, so Caddy is created again once: open game channels drop and the pages connect again, as in section 7a. Pick a quiet moment. The same happens at the first `dc up -d` after the `git pull` even if the data host is never started.

1. DNS: the records of holderdistribution.com are at Netlify, not at Spaceship. Add an A record `data` with the VPS's IPv4 address there, and no AAAA record. `nslookup data.holderdistribution.com` must answer with that address before step 5.
2. On the host: `git pull`.
3. Check the new Caddyfile before Caddy reads it. The running Caddy still holds the old file, so this starts a throwaway container of the same image, which opens no port. Run it from the repository folder, because it names the file by `$PWD`:

   ```
   docker run --rm -v "$PWD/infra/Caddyfile:/etc/caddy/Caddyfile:ro" -e API_SITE_ADDRESS=http://api.localhost -e ACME_EMAIL=check@example.com caddy:2.11-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   ```

   It must end with `Valid configuration`. If it does not, stop here: leave Caddy running as it is and report the output.
4. `dc --profile hd pull hd-live`, then `dc --profile hd up -d --no-deps hd-live`. Within a few minutes `dc --profile hd ps hd-live` must say `healthy` (it answers only after its first full copy of the data files). If it does not, read `dc --profile hd logs hd-live`. This step touches no other service.
5. In `infra/.env`, set `HD_DATA_SITE_ADDRESS=data.holderdistribution.com`. A bare host name makes Caddy ask for a certificate, so only do this once step 1 answers.
6. `dc up -d --no-deps --force-recreate caddy`. `dc ps` must show every service of the room as before.
7. From your own machine: `curl -s https://data.holderdistribution.com/healthz` answers `{"ok":true,...}`, and `curl -s https://data.holderdistribution.com/live/tel.json` shows a price with a time of the last few minutes.
8. Only now tell the site to use it: in Netlify, for holderdistribution.com, set the environment variable `VITE_DATA_ORIGIN=https://data.holderdistribution.com` and start a deploy.

**Day to day.** A command without `--profile hd` neither starts nor stops the service, and a restart of the host starts it again. Its log is short: one line when it starts listening, and a warning when a source could not be read (it then keeps the last reading).

**Stop it or take it away.** `dc --profile hd stop hd-live` stops it and `dc --profile hd rm -f hd-live` removes its container. Nothing else needs a change: a page of holderdistribution.com that gets no answer within 8 seconds reads its own host's copy, and shows no live figures. To go back for good, also remove `VITE_DATA_ORIGIN` at Netlify and deploy, and remove the `data` DNS record.

## 10. When something goes wrong

**The relayer key is lost.** A table's relayer is fixed when the table is created and cannot be changed. That table can never play again.
1. Players leave from their own wallets and withdraw. An open hand can be cancelled by anyone after its timeout.
2. A table added by `launch:add-tables` uses the deployment's relayer, so it cannot replace the lost one. Make a second deployment with a new set of keys: `npm run launch:keygen -- --dir <new folder>`, then `launch:fund-operator` and `launch:deploy` with the same `--dir`, and `--again` on the deploy.
3. Write the new table values with `launch:env`, put them in `infra/.env` and run `dc up -d`.

The new contracts start empty. Balances in the old ones stay there until each player withdraws them from their own wallet. Unswept rake, unclaimed hand fees and the gas in the old relayer are out of reach.

**The relayer key has leaked.** The thief can spend its gas, claim the table's hand fees, open hands with a deck they know, and remove seats. They cannot withdraw a player's balance or act for a player, but knowing the cards is enough to win unfairly.
1. Pause money coming in at once. This also stops new hands.
2. `dc stop server`. Tell players to leave and withdraw.
3. Move the remaining gas out of the old relayer.
4. Continue as for a lost key, and unpause at the end. Find out how it leaked first: whoever could read `infra/.env` also has the database password and `SSR_SHARED_SECRET`, so change those and build a new host.

**The operator key is lost.** Playing, leaving and withdrawing go on. Pausing and creating tables are gone for good. Plan a new deployment of the contracts soon, and ask players to withdraw from the old one.

**The operator key has leaked.** The thief can pause money coming in and create tables with their own relayer. Withdrawals keep working. Deploy new contracts, point `infra/.env` at them and ask players to withdraw from the old ones.

**The compliance or treasury key is lost.** Without the compliance key no address can be flagged or cleared any more. Without the treasury key the rake sent to it is gone. Play and withdrawals go on; plan a new deployment.

**The database is lost.** The money is safe on the chain. Restore the newest dump. Without one, start with an empty database: players sign in and pick usernames again, and the old statistics are gone.

**The whole host is lost.** Build a new one with section 7, using the offline copy of the relayer key and your copy of the newest dump. Change the `api` DNS record. Make sure the old host is really off before the new server starts: two servers on one relayer key break the table.

**`SSR_SHARED_SECRET` has leaked.** Make a new one, put it in `infra/.env` and run `dc up -d`.

## 11. What is deliberately not there yet

- **No geo-blocking, no identity checks (KYC), no deposit or buy-in limits and no self-exclusion.** Real money needs all of them, and a license and legal sign-off.
- **No audit** of the contracts or the server.
- **The operator can see live cards.** The server makes the deck, so whoever runs it can read every hand while it is played. Never call this version provably fair.
- **Testnet only, never mainnet.** The table service must not run with `TELCOIN_NETWORK=mainnet`.
- **One host.** If it goes down, play stops until it is back. Leaving and withdrawing work without it, straight from the wallet.
- **Statistics come from the server, not from the chain.** A hand the server could not write to the database is missing from them.
