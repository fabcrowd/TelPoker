# Handoff

Written 2026-12-21 by the session that built the testnet slice (real hands on Adiri, PLAN §3.12). The sections below it on the phase 0 measurements, the login goal and the design goal are from 2026-12-20 and still hold, except where this section says otherwise.

## Current state

**State at the end of 2026-12-22. Read this block first; where it disagrees with any block below, this one is right.**

- Contract revision 2 (timeouts in seconds of `block.timestamp`, flat per-hand fee) is deployed on real Adiri and proved there. The deployment is run `2026-12-22T16-05-41-701Z`: HandLedger `0xC5BFc3AFce6629436dd32754C75C20Ac78307c87`, PlayerVault `0x28517F3c2da623D970BF0ce2A1c857114fCfdD26`, table 1. Reopen it with `npm run adiri:table:play -- --resume 2026-12-22T16-05-41-701Z --earlier 2026-12-21T23-15-00-259Z` (`--minutes <n>`, `--grace <n>`, `--film`; stop file `adiri/results/real/play.stop`). The table is closed now and the bots' test TEL is swept back; the test wallet holds about 500.02 test TEL.
- Real results on revision 2: session `2026-12-22T17-40-11-871Z` ended `ADIRI table play real: PASS` (48 hands in the deployment's history, all settled, none voided; 775 transactions re-read from the real RPC; `Layout: 0 problems`; "server stop: clean stop, exit code 0"). Speed on the real chain: a median of 46 to 49 s from one `openHand` to the next (65 s before the speed work), about 2.6 s from send to receipt, 17 transactions per hand. Two earlier sessions that day ended FAIL for reasons in the run tooling, both fixed with tests: the three contract creations were recorded without their contract address (first session; every other check passed), and on a resumed table the run read the deployment's history after the bots sat, so their first act clock ran out (second session). `tasks/todo.md` has the details.
- The owner's money: done. The owner withdrew the 300.1785 test TEL from the revision 1 PlayerVault through the cashier's earlier-vault row on 2026-12-22 (the page then showed the wallet at 700.9785 TEL and no earlier-vault row), so `--earlier 2026-12-21T23-15-00-259Z` is no longer needed for the owner. History: 300.1785 test TEL was a lobby balance in the revision 1 PlayerVault `0x7163081E1C8b04ABb784638dabb14315A8b9bE2e`, and only the owner's wallet could withdraw it. With `--earlier 2026-12-21T23-15-00-259Z` the cashier shows "Balance in an earlier vault 300.1785 TEL" and a Withdraw button; the main session saw that row in the owner's Chrome on the real chain and did not press it. Signing in, depositing, sitting and withdrawing with MetaMask are the owner's steps: the Chrome tools cannot reach MetaMask's window and never approve a wallet request.
- New that day, beside the table: the lobby at `/` (public `GET /api/tables`), the leaderboard page with the caller's own rank, the site shell in the Lamplight style, and a server recorder that writes every settled hand to the statistics, so profiles and the leaderboard now show real play. PLAN §3.11 describes them. `web/e2e/site-layout.spec.ts` measures those pages at desktop and phone sizes.
- New late that day: a wallet exit for a hand stalled in Betting. The scripted fork run failed once at "the force exit button to be enabled": the server had been killed after it sent a hand's opening burst, the hand reached Betting, and the page offered no way out there. The Exits section (Help tab) now has "Time out this turn", which sends `timeout(handId)` from the player's wallet 45 s after the contract's deadline; `timeout`, `voidHand` and `forceExit` from the page carry fixed gas limits (500,000, 800,000, 800,000; pinned by `contracts/test/ExitGas.t.sol`); all three exits count their wait from chain timestamps, take their timeouts from the contract and re-read the chain at the press. PLAN §3.12 "Getting out of a hand stalled in Betting" has the rules. The scripted fork run now kills the server in Betting and must press the control on every run (a run that did not is a violation).
- Proofs on the final code, all run by the main session after the last edit to `web/`, `adiri/` and `contracts/`: `npm run check` exit 0 (shared 166, server 292, web 717, adiri 584, `next build`); `npm run e2e` 26 passed; `forge test` 163 passed; `ADIRI table fork: PASS` (11 hands, 10 settled, 1 voided, 221 transactions, two turns timed out from the page with the server dead, `Layout: 0 problems`); `ADIRI table play fork: PASS` with `--guest` (5 hands, `Layout: 0 problems`, clean stop). Run one step earlier, before the second review's fixes (which changed the page's exits, one line of `adiri/scripts/table-play.ts` and added the gas test, and did not touch the audit, the rescue tool or the server): `ADIRI table-breakages: 14 of 14 caught` and `ADIRI table rescue proof: PASS`. From earlier that day and not rerun since: `ADIRI table-chain fork: PASS`, the `--guest-stays` fork run and the `ANVIL=1` server test. One scripted fork run in between died 13 s after start with Windows fault code 0xC0000409 before any hand was played; it left nothing behind and the next run passed.
- Reviews that day: five cold reviews (speed and page work; the sign-off of that; the lobby, leaderboard, shell and recorder; the new exit control and the tooling fixes; the fixes to that review), each "sign off with fixes". Every finding of the first four is fixed. The fifth review's five findings are fixed and proved by the runs above, and those last fixes were not reviewed cold again.
- Open decisions for the owner: (1) whether the per-hand fee belongs in a player's net on profiles and the leaderboard (today it does not, and the leaderboard says so); (2) whether the board may be shown when `dealStreet` is sent and not at its receipt (faster, but a player who has seen the cards could void a stalled deal; it needs a contract change, PLAN §3.12).
- Known gaps, not built: a seat that times out stays dealt in and times out again every hand (no sit-out in the slice); nothing backfills the statistics from the chain, so a hand whose write failed stays missing; the lobby has no link to the cashier when no table is listed; database migrations run under the pool's 15 s statement limit. About the wallet exits: `timeout(handId)` names no turn, so a wallet prompt confirmed late acts on whichever turn is due then (only a contract change would fix it); a void of a small table uses under a tenth of the 800,000 gas limit and pays the node's small penalty for that; a wallet that reports a revert only inside a nested error object gets the general "did not confirm" text; the audit treats a reverted exit sent by a player's wallet as a problem (only the relayer's are tolerated); the exits panel's new text was not measured at phone size (the layout check does not name the exits), and the new control was never pressed on the real chain, because that needs the server killed during a real hand.

**Earlier that day (kept for history): paused on 2026-12-22 at the owner's request ("can we pause for a bit?").**

- The code on disk is contract revision 2: timeouts count seconds of `block.timestamp` (no test-only tick transactions any more) and each table charges a flat per-hand fee (`handFee`, 0.00001 test TEL in the run tooling) that repays the relayer's gas. Revision 2 is NOT deployed on real Adiri yet.
- The real deployment of run `2026-12-21T23-15-00-259Z` is revision 1. `--resume` now refuses it (the new server cannot drive it). The owner's 300.1785 test TEL is in that run's PlayerVault `0x7163081E1C8b04ABb784638dabb14315A8b9bE2e` and only the owner's wallet can withdraw it. The cashier has a "Balance in an earlier vault" row with a Withdraw button when the run is started with `-- --earlier 2026-12-21T23-15-00-259Z`; that row is unit-tested only, not yet tried in a browser or on the real chain.
- Proved on revision 2, all run by the main session: `forge test` 159 passed; `npm run check` exit 0 (shared 166, server 174, web 273, adiri 406) and `npm run e2e` 10 passed, both before the last page tweaks (web now reports 277 tests, not rerun in the full check); `adiri:table:breakages` 9 of 9 caught; `adiri:table:chain` PASS; `adiri:table:play:fork -- --guest` PASS (6 fee hands, 142 transactions, `Layout: 0 problems`); `adiri:table:fork` PASS (11 hands, 10 settled, 1 voided by force exit, 205 transactions).
- Phase 0 on the real chain is done: `ADIRI funded real: 14 passed, 0 skipped`, `ADIRI verify: 111 transactions checked in 2 files`, `docs/benchmarks.md` regenerated, PLAN §9 updated (derived mainnet cost: about 0.38 TEL per `act` at that day's base fee).
- Open, in order: (1) rerun `npm run check` and `npm run e2e`; (2) `npm run adiri:table:rescue:proof` and `npm run adiri:table:play:fork -- --guest-stays` on revision 2; (3) a cold adversary review of the revision 2 tooling (`adiri/`) and page (`web/`) changes and of the server's timeout-race fix (the contracts, engine and first server pass were reviewed: sign off with fixes, fixes applied); (4) deploy revision 2 on real Adiri with `npm run adiri:table:play -- --earlier 2026-12-21T23-15-00-259Z`, watch it in Chrome, close it and confirm `ADIRI table play real: PASS`; the owner must sign in, deposit and sit with MetaMask themselves on the new deployment; (5) PLAN §3.12 still says the hand fee is not built and describes block-counted timeouts as current: add the revision 2 paragraph; tick `tasks/todo.md`.
- Known gap: the server claims hand fees at stop, but the run tooling kills the server before that, so the tooling's own claim step collects them ("the relayer claimed … the server had left"). Harmless in a run; check the server's stop path before relying on it.

**Update, night of 2026-12-21 to 2026-12-22 (read this first; it replaces what the rest of this section says about the real chain).**

The slice has now played real hands on Adiri, including with the owner's own MetaMask wallet seated at the table.

- Real deployment in use (run id `2026-12-21T23-15-00-259Z`, keys in `~/.telcoinpoker/table-runs/`): HandLedger `0x284c30093586664768e79AE59A7D70a2FC7F4AE8`, PlayerVault `0x7163081E1C8b04ABb784638dabb14315A8b9bE2e`, ComplianceRegistry `0x6818E39765c4bE1Acaca3DA0913bC03d35Bdfcf8`, table 1. The owner's wallet `0x832A…Cfc6` holds about 300 test TEL as a lobby balance in that vault; only that wallet can withdraw it. Reopen the same contracts with `npm run adiri:table:play -- --resume 2026-12-21T23-15-00-259Z` (add `--film` to save frames of a seated bot's page under `adiri/results/<mode>/film/`). The stop file is `adiri/results/real/play.stop`.
- Real results: `npm run adiri:table` (scripted) failed once on its timeout hand, and a rescue recovered every stack. The first open table froze on the owner's first hand (seed not sent; block-counted timeout on a chain that makes blocks only on demand) and ended FAIL with one voided hand, every chip refunded. After the fixes, two resumed sessions ended `ADIRI table play real: PASS`: session `2026-12-21T23-48-06-226Z` (the owner seated and playing; 490 transactions re-read from the chain) and `2026-12-22T00-21-34-266Z` (583 transactions). The test wallet holds about 500 test TEL.
- Fixed in that work: the page waits for the chain to show the hand before sending a seed and reads real chains through the public RPC, never through the wallet; the run's test-only tick covers every block wait; `--resume` reopens a deployment, with the server's database kept per run so usernames survive; relayed-call reverts fail only that request; the server sends `actions` (exact per-hand action list) and `pots` (per-pot awards) and pauses `TABLE_HAND_GAP_SECONDS` (default 4) between hands.
- The table page was moved toward the prototype at the owner's request (choreography, sound, action tags and log, click pending states, pre-actions, showdown reveal, automatic username and session-key prompts). The owner's target picture is `docs/design/reference/table-target-owner-2026-12-21.png`; the owner said to use it as a reference, not to rebuild.
- Owner decisions recorded in PLAN §3.12: players pay the relayer's gas through a per-hand fee (not built); every timeout must count seconds, not blocks (not built; the contract builder has the edit list; until then the run sends test-only ticks, also by hand with `adiri/scripts/table-tick.ts`).
- Last state (2026-12-22, about 02:30 UTC): the owner sat at the real table with MetaMask and the main session played that seat through the page for 6 hands (21 confirmed actions). Session `2026-12-22T01-59-20-043Z` closed `ADIRI table play real: PASS`: 41 hands in the deployment's history (40 settled, 1 voided in the first session), 816 transactions re-read from the chain. The owner's lobby balance is 300.1785 test TEL; the test wallet holds 500.0214. The table is closed; reopen it with the resume command above.
- Proofs on the final code, all run by the main session: `npm run check` exit 0 (shared 161, server 150, web 238, adiri 349, `next build`), `npm run e2e` 10 passed, `forge test` 135 passed, `adiri:table:play:fork -- --guest` PASS with `Layout: 0 problems`, `--guest-stays` PASS, `adiri:table:fork` PASS (11 hands, 228 transactions), `adiri:table:rescue:proof` PASS (now with an outside owner), `adiri:table:breakages` 7 of 7 caught, `adiri:table:chain` PASS, the `ANVIL=1` server test 1 passed. The breakages, chain and forge runs were before the last two fix passes, which did not touch contracts or the audit's chain rules beyond the resumed-session rules.
- The open-table run measures the page in a real browser (`Layout: N problems`: overlaps, squeezed cards, cut labels, anything outside the table area) and a fork run fails on any. Use it for every layout change; three rounds of fixes judged from screenshots alone kept missing.
- Three cold reviews ran (verdict each time: sign off with fixes, no blocker); their findings are in `tasks/todo.md` and were fixed. The third review's fixes (session-key storage edge cases, closed-socket sends) are tested and run on the fork but not reviewed cold.
- Still open: the hand fee and the seconds-based timeouts (both need new contracts and a new deployment, which strands nothing because lobby balances can be withdrawn at any time); the funded phase 0 suite on the real chain (`npm run adiri:funded -- --pin`); `npm run adiri:table` (scripted) has not passed on the real chain.

**Testnet slice v0: built and proved on an anvil fork of Adiri (state at the start of that night).**

The slice plays real hold'em hands for test TEL with several wallets in several browsers. It is `contracts/src/` (`HandLedger` on `TableVault`, `PlayerVault`, `ComplianceRegistry`, `HandEvaluator`), the engine in `packages/shared/src/engine/`, the table server in `server/src/table/`, the page `/table/[id]`, and the run tooling in `adiri/src/table/`. It is a testnet slice, not the production contracts; PLAN §3.12 lists what it leaves out.

- `npm run adiri:table:fork` deploys the slice on a fork, funds three fresh player wallets from the test wallet, opens three Chrome windows with injected wallets plus a spectator, and plays 10 or more hands through the page: a pre-flop fold, a showdown, a side pot, a timeout fold, a leave in the middle of a hand, then a killed server and a `forceExit`. Everyone leaves and withdraws, the leftovers go back to the test wallet, and an audit that reads only the chain checks every deck, board, payout, rake, balance, fee and nonce. It prints `ADIRI table fork: PASS` or the list of problems. While it runs it prints a "Spectate:" address that any browser can open.
- `npm run adiri:table` is the same on the real chain. It has never run: the test wallet holds 0 TEL. Its preflight asks for 0.37 test TEL; a player that goes broke is topped up with about 0.12 more, so fund the wallet with 1 test TEL or more. Expect 15 to 40 minutes on real blocks (an estimate, not measured). The `forceExit` case is fork-only.
- Run keys (players, relayer) are generated per run and kept in `~/.telcoinpoker/`, never printed. `npm run adiri:table:sweep -- <runId>` returns a crashed run's test TEL.

Last proof results, all rerun by the main session on 2026-12-21 after the last fix:

| Command | Result |
|---|---|
| `npm run check` | exit 0: shared 160 passed and 8 skipped, server 132 passed and 2 skipped, web 50 passed, adiri 202 passed, `next build` compiled |
| `npm run e2e` | `10 passed` |
| `forge test` (in `contracts/`) | 135 passed, 0 failed (223-hand vector replay, 256 stateful invariant runs) |
| `npm run adiri:table:fork`, three times | `ADIRI table fork: PASS` each time: 11 hands (10 settled, 1 voided by force exit), 196, 202 and 178 transactions, deck checks ok 3 bad 0. The third run was after the last server fix. |
| `npm run adiri:table:chain` | `ADIRI table-chain fork: PASS` (11 hands, 199 transactions) |
| `npm run adiri:table:breakages` | `ADIRI table-breakages: 7 of 7 caught` |
| `ANVIL=1 npm run test:anvil -w @telcoinpoker/server` | 1 passed |
| `npm run adiri:wallet` | balance 0 TEL, nonce 0 |

Reviews: the adversary audited the goal before building, reviewed the contracts cold (one liveness hole, fixed with relayer-only `removeSeat`), reviewed the server, page, audit and runner cold at the end (sign off with fixes, no blocker), and reviewed that fix pass cold (sign off with fixes, no blocker). The fixes are listed in `tasks/todo.md` under "Goal in progress: end-to-end hands on Adiri". The last small pass (a cap of two reverted relayed requests per owner per ten minutes, the zero-fee check before the revert branch, a guarded error send) was checked by the main session with the tests and a fork run but has not been reviewed cold.

Working notes: the fork runs, `npm run check` and `forge test` together need several GB of memory; run them one at a time. A long background run was once stopped by the harness for low memory.

Known limits of the slice and its proof:

- The audit shares its deck and ranking code with the dealer (PLAN §3.12 Proof). The contract is the independent check on both.
- The browser run's orchestrator, coverage and privacy code have no unit tests. Every pass gate reads the chain, but a regression in those files would show only as a failing run.
- The hand still in play when the run's coverage is complete is audited on chain, but its result panel is not checked on the pages.
- A spectator's "Verify deck" needs a wallet on the table's chain; without one it answers "Could not read the seeds from the chain through your wallet."
- The page has no per-hand transaction list (the table state carries no transaction hashes).
- `foundry.toml` now compiles with `via_ir`, which changes the gas probe's bytecode and so its gas numbers. Rerun the phase 0 fork suite before comparing old and new probe gas.
- Files over about 300 lines: `server/src/table/tableLoop.ts`, `handPlay.ts`, `chain.ts`, `contracts/src/HandLedger.sol`.

## State from 2026-12-20

**Adiri phase 0 measurements: built and proved on a fork; the real funded run waits on test TEL.**

- Read-only suite on the real chain: `npm run adiri:read` printed `ADIRI read real: 10 passed, 0 skipped`. `npm run adiri:verify` and `npm run adiri:report` wrote `docs/benchmarks.md` from it. PLAN §9 holds the measured block interval, base fee, gas limit and feature probes.
- Funded suite (`adiri/test/live/funded.test.ts`, 14 tests): transfer with exact fee accounting, probe deploy, a signed `act`, first-included-wins, hole commitments and streets, settle for 2, 6 and 9 seats checked against the TypeScript reference, a 40-transaction burst in game order, a gapped nonce, EIP-170, EIP-7702 and derived mainnet cost. It has run only on an anvil fork of Adiri: `npm run adiri:fork` printed `ADIRI funded fork: 14 passed, 0 skipped`. Fork results live in `adiri/results/fork/` and never reach `docs/benchmarks.md` or PLAN.
- The test wallet is `0x81b1e90017843C690203DC011B572003bd34beA4`. `npm run adiri:wallet` shows its balance, which was 0 TEL. Its key is in `~/.telcoinpoker/adiri-test-key.env`, outside the repo. Never print or copy it.
- Wallet pages: `sendTestnetTel` in `packages/shared` refuses every chain except Adiri. The demo page (`npx vite demo` in `packages/shared`) and the live page https://claude.ai/artifact/C948phApvpt1UEW3UJZfHe have a "Fund the Adiri test wallet" section with the faucet link, the test wallet address and a send button.

**Login goal: review items closed.** The second review's verdict was "sign off with fixes", with no blocker, and its findings were fixed. Details are in `tasks/todo.md` under "Fix pass and second review".

**UI/UX design goal: done and signed off** (unchanged).

Proof results of 2026-12-20, kept for the phase 0 suites (the first two rows are superseded by the table above):

| Command | Result |
|---|---|
| `npm run check` | exit 0: shared 99 passed and 8 skipped, server 83 passed and 1 skipped, web 16 passed, adiri 149 passed, `next build` compiled |
| `npm run e2e` | `10 passed` |
| server tests with `TEST_DATABASE_URL` on a throwaway Postgres 17 container | 84 of 84 passed |
| `npm run adiri:read` | `ADIRI read real: 10 passed, 0 skipped` |
| `npm run adiri:fork` | `ADIRI funded fork: 14 passed, 0 skipped` |
| `npm run adiri:fork -- --block-time 20` | `ADIRI funded fork: 14 passed, 0 skipped (block time 20 s)`, 541 s |

## Next steps

1. Owner: fund the test wallet. The faucet at https://www.telcoin.network/faucet needs a connected wallet, so request test TEL for your own address, then send some to the test wallet with the live page's "Send test TEL on Adiri" button. The wallet may still show an "add Adiri network" prompt from this session's read-only balance check; approve or reject it.
2. When `npm run adiri:wallet` shows a balance of 1 test TEL or more: run `npm run adiri:table` and expect `ADIRI table real: PASS` after its verify step (real mode and that verify step have never run, so expect to fix something on the first try; a failed run leaves `adiri/results/real/table.<run>.failed.json` and `npm run adiri:table:sweep -- <runId>` recovers the TEL). Then run `npm run adiri:funded -- --pin` (the first real run pins the feature outcomes it observes into `adiri/expected/features.funded.json`), then `npm run adiri:verify`, then `npm run adiri:report`. Fill PLAN §9 and §8 from `docs/benchmarks.md` only, and tick the phase 0 items the run backs. Get the adversary's sign-off on the real results.
3. Owner decisions on `docs/UI-DESIGN.md` section 16 (action clock during resync, session-key spend cap, bounty and re-entry tournaments, the "needs contract change" rows).
4. Owner may reverse the login default: excluded players return 404 on the public profile, and the toggle hides a player from leaderboards only (PLAN §3.11).
5. Phase 4 (web app in the Lamplight design) has not started. The slice's engine and contracts are a start on phases 1 and 2, not their end: PLAN §3.12 "Left out" lists the gap. Two findings from the slice are open for the contract freeze: optimistic play with first-included-wins lets a seat replace its own pending action (the slice plays confirmed instead), and block-count clocks are coarse on Adiri's irregular blocks.
6. Ask on-ramp partners whether they deliver TEL on Telcoin Network.

## Decisions made in this work

- The funded suite never keeps sending after a failure: any failed send or wait poisons the rig, the run bails on the first failing test, and the nonce is re-read from the chain before every test.
- A real run writes `adiri/results/real/funded.json` only when every test ran and passed. Any other ending leaves a per-run file, `funded.<run start>.failed.json`, with the confirmed and the sent-but-unconfirmed transactions. It is written after each test once anything was sent, so a killed run still leaves it. Verify and report ignore every `*.failed.json`. `--pin` refuses to overwrite an existing pin file.
- The suite keeps at most 15 transactions pending from the test key. Reason: reth's default per-sender pool limit is 16, and it is not verified for Telcoin Network. The burst goes out in chunks, and its entry says so.
- Fees are capped at 1 gwei per gas, and the suite sets its own small priority fee. The real RPC suggested a priority fee of 0 wei and a gas price of 7 wei when read on 2026-12-21 UTC. If it ever wants a larger tip, the run fails cleanly at the first send and the message names the offered fees; raise the tip clamp in `adiri/src/funded.ts` then.
- "Rejected" and "unsupported" feature outcomes are recorded only for errors that name the cause. A network error, a rate limit or a timeout fails the test instead.
- Feature outcomes of the funded suite are pinned in their own file, so the read-only suite's pin file is unaffected.
- Login: `TRUSTED_PROXIES` is a fixed list and is required in production. `trustProxy: true` is never used.

## Working notes for the next session

- Deploy requirement for the login rate limits: an edge proxy in front of the web tier must overwrite or append `x-forwarded-for`, and the Next server must never be exposed directly. Next passes a visitor's own header through (`next/dist/server/base-server.js`, the `??=` on `x-forwarded-for`).
- The real chain's blocks are irregular: 1 s to 367 s apart in the sample. The live config allows 20 minutes per test and 10 minutes per receipt. `npm run adiri:fork -- --block-time 20` runs the funded suite against slow, regular blocks and takes about nine minutes.
- The E2E clients share one auth rate-limit bucket (10 per minute), so keep sign-ins in the E2E specs few.
- Docker Desktop is installed but not running by default. Start it for the real-Postgres race test and stop it afterwards.
- Never write file content with backslashes through a Bash heredoc or one-liner on this machine: they are silently lost. Use the editor tools.
- Design work notes (screenshots, `check.mjs`, `visual.mjs`, republishing the canvas) are unchanged; see `docs/design/` and CLAUDE.md.

## Known minor leftovers

- Login: BB/100 truncates centi-BB per hand; the `sampleData` flag is global; no test proves the server-component `x-forwarded-for` forward end to end; the expired-session delete (`for update skip locked`) was exercised on PGlite only.
- Adiri: three cold reviews covered the suite. The final small pass (per-run failed file, the write after each test, the every-test-passed gate) was verified by the main session with a kill-the-chain run but has not been reviewed cold; the review on the real results should cover it. The preflight wants the worst case at the 1 gwei fee ceiling, which is far more than the real cost, so fund the wallet with about 1 test TEL rather than sizing it from real fees.
- Adiri: anvil's slow-block mode is regular, so the 367 s outliers are covered by the timeouts on paper only.
- Design: the chain-fact lint in `check.mjs` is a heuristic; a bot that is all-in after earlier chips thinks slightly too fast; two revealed hands sit tight against their name plates in the replayer.
