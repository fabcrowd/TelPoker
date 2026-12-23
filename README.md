# TelcoinPoker

TelcoinPoker is an online poker room on Telcoin Network. TEL is the only currency and Telcoin Network is the only chain. Every event that changes money, a seat, a hand or a compliance flag is a transaction on chain.

## Status (2026-12-23)

A testnet version is live at https://telcoinpoker.com, on the Adiri testnet. It uses test TEL, which has no value.

What you can do there:

- Sign in with a wallet, claim free test TEL and sit at one of four no-limit hold'em tables. Amounts are shown in chips.
- Play against other people, or against house bots, which are always labeled as bots.
- Check each settled hand's deck against what was committed on chain, and withdraw your balance at any time.
- Chat with everyone in the room, and look at player profiles and leaderboards.

In the code, and live once the host runs a server image that has it:

- **Table votes.** The people seated at a table can vote. Right-click a bot to start a vote to remove it, or open the Votes tab, which also has the vote to double the blinds. More than half must say yes within 30 seconds. Bots and spectators never vote. The vote on blinds also needs a new `HandLedger` deployment, because the deployed contract cannot change its blinds.

The contracts are not audited and are never deployed to mainnet in this form. Real-money play needs a licence and legal sign-off first. `docs/PLAN.md` §3.12 lists what the testnet version leaves out, such as deposit limits, KYC tiers and tournaments.

## What v1 does and does not promise

- The contract decides who wins. It rebuilds the deck from the revealed seed and ranks the hands.
- Players can always leave a table and withdraw. Pause and compliance flags stop money coming in, never money going out.
- The operator knows the dealer's seed, so it can see live cards in v1. This project does not describe v1 as hiding cards from the operator. Every card becomes public after the hand settles, and anyone can check the deck against the commitment.
- The operator also runs the house bots, and table votes are counted by the server, not by the contract.
- We never sell TEL. "Buy TEL" opens a licensed partner's widget.

## Where to start

| Read | For |
|---|---|
| `docs/PLAN.md` | Architecture, the transaction per event, flows, state machines, build phases, open facts |
| `docs/UI-DESIGN.md` | Player app design: art direction, screens, table, motion and sound, feature matrix, open proposals (section 16) |
| `tasks/todo.md` | Phase checklist and review logs |
| `tasks/handoff.md` | Current state and next steps |
| `docs/LAUNCH.md` | Runbook of the hosted version: keys, deployment, host, checks |
| `CLAUDE.md` | Repo rules and the detailed file map |

## Layout

| Path | What |
|---|---|
| `packages/shared/` | Wallet connect, bridge guidance, chain presets, the hold'em engine, contract ABIs, API types |
| `contracts/` | Foundry project: `HandLedger` (tables, hands, payouts), `PlayerVault` (lobby balances), `ComplianceRegistry` |
| `server/` | Fastify API, wallet sign-in, Postgres, the dealer and relayer, table votes, chat, test-TEL claim, house bots, a private admin dashboard |
| `web/` | Next.js app: lobby, table, cashier, account, profiles, leaderboard |
| `adiri/` | Live tests on the Adiri testnet, browser proofs, the chain audit and the operator's launch tools |
| `infra/` | Server image, Compose stack and launch parameters |
| `docs/design/canvas/project/` | The 25 design screens (`*.dc.html`) and the shared styles (`tp.css`) |
| `docs/design/prototype/` | Playable table prototype (play chips, simulated opponents and chain status) |
| `docs/design/check.mjs`, `docs/design/visual.mjs` | Proof scripts for the design |
| `reports/`, `research_notes/` | The poker-room UI research behind the design |

## Commands

The repo root is an npm workspace. Run `npm install` at the root.

```
npm run check          # build shared, typecheck, unit tests in every workspace, next build
npm run e2e            # Playwright end-to-end run (system Chrome, in-memory database)
```

Contracts, in `contracts/` (needs Foundry): `forge test`.

Whole hands in a browser, on a local fork of Adiri (needs Foundry and Chrome; one run at a time):

```
npm run adiri:newcomer:fork               # a new wallet: claim, sit, play, vote, cash out
npm run adiri:table:play:fork -- --guest  # an open table that an outside wallet joins
```

Server and web:

```
npm run dev -w @telcoinpoker/server    # needs DATABASE_URL, WEB_ORIGIN, TELCOIN_NETWORK (see server/.env.example)
npm run seed -w @telcoinpoker/server   # synthetic hands, refused in production
npm run dev -w @telcoinpoker/web       # API_ORIGIN, default http://localhost:4000
```

Design:

```
node docs/design/serve.mjs                    # serve the table prototype, then open the printed address
node docs/design/check.mjs                    # static checks on the spec, the screens and the prototype
node docs/design/visual.mjs                   # browser checks: every screen, and hands played in every speed mode
node docs/design/prototype/engine.test.mjs    # prototype engine self-test
```

## Design pages

- Canvas with every screen: https://claude.ai/artifact/1KCpeHcDEiSUryMoLbYjvx
- Playable table: https://claude.ai/artifact/KYDq1tRpSeXLtjfCVSGxL9

Both pages are private to their owner until shared.

## License

All rights reserved. The code is public so that it can be read and checked; it is not open source. See `LICENSE`.
