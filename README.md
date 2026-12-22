# TelcoinPoker

TelcoinPoker is a real-money online poker room. TEL is the only currency and Telcoin Network is the only chain. Every event that changes money, a seat, a hand or a compliance flag is a TEL transaction on chain.

## Status (2026-12-20)

Design stage, with two parts built.

- **Built:** `packages/shared` (wallet connect, bridge guidance, chain presets) and the off-chain account layer in `server/` and `web/` (sign-in with a wallet, usernames, profiles, stats, leaderboards).
- **Designed, not built:** the player app. The spec is `docs/UI-DESIGN.md`, with 25 hi-fi screens and a playable table prototype in `docs/design/`.
- **Planned, not started:** the poker engine, the contracts, the dealer and relayer, the back office.

Real-money play needs a licence and legal sign-off before mainnet. Nothing here is live.

## What v1 does and does not promise

- The contract decides who wins. It rebuilds the deck from the revealed seed and ranks the hands.
- Players can always leave a table and withdraw. Pause and compliance flags stop money coming in, never money going out.
- The operator knows the dealer's seed, so it can see live cards in v1. This project does not describe v1 as hiding cards from the operator. Every card becomes public after the hand settles, and anyone can check the deck against the commitment.
- We never sell TEL. "Buy TEL" opens a licensed partner's widget.

## Where to start

| Read | For |
|---|---|
| `docs/PLAN.md` | Architecture, the transaction per event, flows, state machines, build phases, open facts |
| `docs/UI-DESIGN.md` | Player app design: art direction, screens, table, motion and sound, feature matrix, open proposals (section 16) |
| `tasks/todo.md` | Phase checklist and review logs |
| `tasks/handoff.md` | Current state and next steps |
| `CLAUDE.md` | Repo rules and the file map |

## Layout

| Path | What |
|---|---|
| `packages/shared/` | Wallet connect, bridge guidance, chain presets, identity rules, TEL formatting, API types |
| `server/` | Fastify API, wallet sign-in, Postgres repositories, stats |
| `web/` | Next.js app: login, welcome, account, player profile, leaderboard |
| `docs/design/canvas/project/` | The 25 design screens (`*.dc.html`) and the shared styles (`tp.css`) |
| `docs/design/prototype/` | Playable table prototype (play chips, simulated opponents and chain status) |
| `docs/design/check.mjs`, `docs/design/visual.mjs` | Proof scripts for the design |
| `reports/`, `research_notes/` | The poker-room UI research behind the design |

`contracts/`, `admin/` and `infra/` are planned and do not exist yet.

## Commands

The repo root is an npm workspace. Run `npm install` at the root.

```
npm run check          # build shared, typecheck, unit tests in every workspace, next build
npm run e2e            # Playwright end-to-end run (system Chrome, in-memory database)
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
