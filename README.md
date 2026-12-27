# TelcoinPoker

TelcoinPoker is an online poker room on Telcoin Network. TEL is the only currency and Telcoin Network is the only chain. Every event that changes money, a seat, a hand or a compliance flag is a transaction on chain.

## Status (2026-12-26)

A testnet version is live at https://telcoinpoker.com, on the Adiri testnet. It uses test TEL, which has no value. The live commit is named in `tasks/handoff.md`.

What you can do there:

- Sign in with a wallet, claim free test TEL and sit at one of eight six-seat no-limit hold'em tables. Four have house bots and four do not. Amounts are shown in chips.
- Watch any running table without signing in. Other players' cards stay face down, and "Sign in to play" signs you in at that table.
- On a phone, use the bottom tab bar (Tables, Practice, Leaderboard, Account). The table is drawn upright, with the controls below it.
- Check each settled hand's deck against what was committed on chain, and withdraw your balance at any time.
- Read "How a hand is checked" (`/how-a-hand-is-checked`): what the contract decides and what the operator can and cannot do.
- Chat with everyone in the room, and look at player profiles and leaderboards.
- Join the Telegram group. Its bot answers questions in a private chat, tells the group when a player sits down at a table, and helps the admins moderate (`docs/PLAN.md` §3.16).
- Vote at a table: the people seated can start a vote to remove a bot, or to double the blinds. More than half must say yes within 30 seconds. Bots and spectators never vote. The vote on blinds needs a new `HandLedger` deployment, because the deployed contract cannot change its blinds.

Not built, on purpose: limits, a session reminder and take-a-break controls. Nothing in the product would enforce them yet, and `/terms` says the site has none.

The contracts are not audited and are never deployed to mainnet in this form. Real-money play needs a licence and legal sign-off first. `docs/PLAN.md` §3.12 lists what the testnet version leaves out, such as deposit limits, KYC tiers and tournaments.

## What v1 does and does not promise

- The contract decides who wins. It rebuilds the deck from the revealed seed and ranks the hands.
- Players can always leave a table and withdraw. Pause and compliance flags stop money coming in, never money going out.
- The operator knows the dealer's seed, so it can see live cards in v1. This project does not describe v1 as hiding cards from the operator. Every card becomes public after the hand settles, and anyone can check the deck against the commitment.
- The operator controls the seats it holds, house bots among them. In this version a seat the operator controls can pick its seed last and so choose the deck, and the operator can drop a hand before it settles. A voided hand returns every chip, but the players have bet on cards that were not from the deck. The contract does not yet stop this; `docs/PLAN.md` §3.5 records the limit and the fixes required before real money.
- The operator also runs the house bots, and table votes are counted by the server, not by the contract.
- We never sell TEL. "Buy TEL" opens a licensed partner's widget.

## Design

The site is dark wood and teal felt, with brass for borders and for the one main action on a screen. Version C, "Felt and wood", was chosen on 2026-12-26 from four versions. The rules are in `docs/design/brand/README.md`: the brass rim outlines panels and labelled buttons; a control or mark without its own text takes the lighter felt line, because the brass rim is under 3:1 contrast on felt. Buttons that are not the main action are wood with a gold edge, so that they stand out from the felt, and links are gold. The logo is one color, with no glow, gradient, bevel or shadow.

## Where to start

| Read | For |
|---|---|
| `docs/PLAN.md` | Architecture, the transaction per event, flows, state machines, build phases, open facts |
| `docs/UI-DESIGN.md` | Player app design: art direction, screens, table, motion and sound, feature matrix, open proposals (section 16) |
| `docs/design/brand/README.md` | Brand guide: logo, colors and which color does which job |
| `tasks/todo.md` | Phase checklist and review logs |
| `tasks/handoff.md` | Current state and next steps |
| `tasks/lessons.md` | Corrections and non-obvious decisions, with the rule each one leaves behind |
| `CHANGELOG.md` | What changed, by date |
| `docs/LAUNCH.md` | Runbook of the hosted version: keys, deployment, host, checks |
| `CLAUDE.md` | Repo rules and the detailed file map |

## Layout

| Path | What |
|---|---|
| `packages/shared/` | Wallet connect, bridge guidance, chain presets, the hold'em engine, contract ABIs, API types |
| `contracts/` | Foundry project: `HandLedger` (tables, hands, payouts), `PlayerVault` (lobby balances), `ComplianceRegistry` |
| `server/` | Fastify API, wallet sign-in, Postgres, the dealer and relayer, table votes, chat, test-TEL claim, house bots, a private admin dashboard |
| `web/` | Next.js app: lobby, table (upright phone layout, watch-only view), cashier, account, profiles, leaderboard, "How a hand is checked" |
| `adiri/` | Live tests on the Adiri testnet, browser proofs, the chain audit and the operator's launch tools |
| `infra/` | Server image, Compose stack and launch parameters |
| `docs/design/canvas/project/` | The design screens (`*.dc.html`) and the shared styles (`tp.css`), including the color versions |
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
npm run adiri:table:play:fork -- --guest  # an open table that an outside wallet joins; prints the layout check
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
- Color versions and the proposal: https://claude.ai/artifact/VYgWUP9iQesnXcYX6JeuQ1 and https://claude.ai/artifact/ULfaHH3rbxbBJWYAEaviXy

These pages are private to their owner until shared.

## License

All rights reserved. The code is public so that it can be read and checked; it is not open source. See `LICENSE`.

The web app uses the program MetaMask Connect (`@metamask/connect-evm`), © ConsenSys Software Inc., under its license for non-commercial use, which includes use with no more than 10,000 monthly users. That limit has to be cleared before mainnet or growth past it.
