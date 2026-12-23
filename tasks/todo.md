# TelcoinPoker todo

Phases from `docs/PLAN.md` §7. Each phase ends on its exit test.

## Goal (owner, 2026-12-23): the dealer flips each card, all-in hands are shown, muck and show

Owner's words: "the dealer should flip each card, ensure the graphics do that", "should show hands pre-turn/river when all in" (Nick), "need to add a muck/show feature" (BZ33), "add some more intuitive options for this".

- [x] Every card comes from the deck by itself and turns over: hole cards, flop, turn, river, shown hands
- [x] An all-in run-out turns every street (before, only the last one was turned) and the settle no longer cuts it short
- [x] All-in hands with no more betting are tabled before the run-out cards turn
- [x] Showdown order, muck, and Show both / one card / Muck after a hand; setting "My cards after a hand"
- [x] Browser proof on the fork with the layout check
- [x] Deploy: web live on merge; the host runs server image `be63c4a`
- [ ] Watch one real all-in and one real Show on telcoinpoker.com

## Goal (owner, 2026-12-23): votes at the table

Owner's words: "make it so if i right click on a bot i can vote to remove it. also make a section where i can start a vote to increase blinds. this is votes for live users only".

- [x] Contract: `setBlindLevel`, bounded and between hands only; code size test
- [x] Server: votes, bot removal, blinds, reset when no person is left; proved against a real contract and a real bot process on anvil
- [x] Page: right-click menu, Votes tab, vote bar
- [ ] On the host: a server image with the votes
- [ ] On Adiri: a new `HandLedger` deployment, for votes on blinds

## Goal (owner, 2026-12-23): a new player gets chips and a seat without help

Owner's words: "asthraa is having a hard time figuring out how to add chips", "raise the claim to 10m chips", "ensuring that the process from someone joining for the first time to joining a game is seamless and intuitive".

Evidence: Asthraa signed in, went from the lobby to a table within seconds three times, never saw the claim (it was only in the lobby's steps) and asked in the chat. Quick seat led to table 1, whose smallest buy-in the old claim did not cover.

- [x] Claim raised to 10,000,000 chips (1 TEL) on the host and in `infra/launch/adiri.json`; claim wallet refilled with 200 test TEL
- [x] The six players who had claimed the old 50,000 chips got the difference (0.995 TEL each, from the Adiri test wallet; hashes in `~/.telcoinpoker/launch/claim-top-up-2026-12-23.json`)
- [x] The claim at the table (first prompt and cashier), an Add amount the wallet can send, what is missing in words, and the seats shown once the chips are in
- [x] Quick seat: a table with company that the player can pay for, or the way to the claim
- [x] Sign-in and the username form lead to the lobby; the steps show the claim at once
- [x] The table's sign-in button waits for the search for wallets instead of saying "Install a wallet"
- [x] Admin page: claims left, with a warning under 20
- [x] `npm run adiri:newcomer:fork` walks a second newcomer on a phone straight to a table (step 5b)

## Goal (owner, 2026-12-22): a chat room for all live players

- [x] Server: messages, posting limits, text rule, moderation, 30-day retention, send-only `/ws/chat`
- [x] Web: chat under the lobby's tables, Chat tab and unread mark at every table, hide a player
- [x] Tests: shared, server, web, and `web/e2e/chat.spec.ts` (two players and a visitor)
- [x] Hosted: the server image on the API host is updated and the chat is live (2026-12-23)
- [x] Always in view (owner, 2026-12-23): newest messages on the felt, on the phone table and in the lobby, a red unread badge, and a bubble at the portrait of a seated player who writes
- [ ] Hosted: set `CHAT_MODERATORS` in `infra/.env` (needs the owner's wallet address)

## Goal (owner, 2026-12-22): ready to launch on telcoinpoker.com on the Adiri testnet

Owner's words: "prepare for launching on telcoinpoker.com via adiri. be fully ready to launch", then "we will use netlify to deploy via github", "i own telcoinpoker", the Spaceship DNS panel, GitHub and Netlify are open in the owner's Chrome ("go ahead and do whatever you need to do"), repository https://github.com/fabcrowd/TelPoker (public).

**Hosting shape (decided):** web on Netlify at https://telcoinpoker.com, deployed from GitHub. The API server cannot run on Netlify (one long-lived process with WebSockets and the relayer key), so it runs as a container behind Caddy with Postgres on one Linux host at https://api.telcoinpoker.com. Browsers call the API and the WebSocket directly at the api host; the session cookie carries `Domain=telcoinpoker.com` so server components on Netlify can forward it. Testnet only: test TEL has no value, the slice is not audited and never goes to mainnet.

**End state (each with its proof):**
1. Code: `npm run check` exit 0, `npm run e2e` passes, `forge test` passes.
2. A long-lived table can be deployed and operated without the test runs: `npm run launch:rehearse:fork` prints `LAUNCH rehearsal fork: PASS` (launch keys, deploy from `infra/launch/adiri.json`, standalone server, two visitors play, audit, pause and unpause).
3. The server runs from its container image behind the proxy with Postgres: the rehearsal passes against the container stack, `/readyz` answers, a restart mid-hand recovers.
4. A seat that times out two hands in a row is removed (fork run shows it; audit passes).
5. Web builds for Netlify with the repo's `netlify.toml`; security headers and CSP in place; `/about`, `/terms`, metadata, first-visit help.
6. GitHub: code pushed, CI green on main.
7. Netlify site created from the repo and building; DNS at Spaceship pointing the apex and www at Netlify.
8. Real Adiri: the launch deployment exists (`infra/launch/deployment.adiri.json`), `launch:status` is clean.
9. `docs/LAUNCH.md` runbook; cold review of the launch work, findings fixed.
10. Owner-only: a Linux host for the API (IP and SSH), then `api` DNS record, stack up, go-live checklist.

- [x] Inventory of what hosted running needs (15 gaps; in the session report)
- [x] Local git repository, baseline commit pushed to GitHub (research notes, editor hooks and the local reference paths kept out)
- [x] Server production readiness (CORS, cookie domain, SSR client address, health, relayer balance watch, WebSocket caps, headers, production start)
- [x] Web for Netlify (split-origin client, netlify.toml, CSP, metadata, /about, /terms, first-visit help). `netlify build` passes in a Linux container; it fails on Windows inside Netlify's adapter (an unescaped path), which does not affect Netlify's own Linux builds.
- [x] Operator launch tooling and fork rehearsal: `LAUNCH rehearsal fork: PASS`
- [x] Hosting files (Dockerfile, compose, Caddy, backups), CI, runbook. CI passed on pull request 1.
- [x] Idle and offline seat removal: `ADIRI table play fork: PASS` with `--guest-closes`, `ADIRI table fork: PASS`
- [x] Container rehearsal: `LAUNCH rehearsal docker: PASS` twice (restart with a hand open, clean stop)
- [x] Cold review of the launch diff against `21cf986`: no critical or high finding, no exposed secret. Fixed: the server refuses to run tables off chain 2017; a signed action that arrives in time marks the seat present, so a chain error can no longer count a present player as timed out, and the player gets "The chain did not answer. Try again."; the web tier no longer vouches for a visitor-supplied `x-forwarded-for`; third-party workflow actions pinned to commits; `/terms` says there is no location check, identity check, deposit limit or self-exclusion tool; `/about` says open turns must be timed out before a void; the runbook has the real Netlify values, the `relayerLow` alert and the start-order behavior. Left as documented behavior, not changed: the server starts the table service before it listens.
- [x] Second cold review, of the fixes: accepted, and it found an older defect that one seated player could use to halt the table (a seed signature in high-s or `v` 0/1 form passed the server and reverted `startHand`). Reproduced on the old code against the real contracts on a local chain, then fixed: `hasContractSignatureForm` in the shared engine, applied to seeds and actions before they are stored or relayed. Proofs: `ANVIL=1 npm run test:anvil -w @telcoinpoker/server` 1 passed, `ADIRI table fork: PASS`, CI green.
- [x] Netlify site (project `telcoinpoker`, live at https://telcoinpoker.com with HTTPS; www and http redirect), DNS at Spaceship (`@` A 75.2.60.5, `www` CNAME telcoinpoker.netlify.app), real launch deployment (`infra/launch/deployment.adiri.json`, `launch:status` clean at block 558451)
- [x] Owner: Spaceship VPS ordered (Standard 1, pay-as-you-go, 2026-12-22)
- [x] Owner: root password typed in Spaceship's VPS setup form; machine created (Phoenix, Ubuntu 24.04, `153.79.232.241`)
- [x] `api` A record, server bring-up (`docs/LAUNCH.md` section 7) and go-live checks: `https://api.telcoinpoker.com/healthz` and `/readyz` 200 with table 1 running, lobby lists Table 1, `/table/1` connected, `/leaderboard` 200, sign-in and sign-out with a throwaway wallet, `npm run launch:status` clean (2026-12-22)
- [x] Owner: `SSR_SHARED_SECRET` in Netlify (pasted 2026-12-22). Proven on the live site after pull request 9: the API counts server-rendered calls for the real visitor, and forged address headers are ignored
- [ ] Owner: rotate `SSR_SHARED_SECRET` (its value was visible in a screenshot): new value in `infra/.env` on the host and in Netlify, restart the server, redeploy the site
- [x] A full path on the hosted site with real transactions (claim, sit, buy in, play against bots, leave, withdraw): `ADIRI newcomer real: PASS` on 2026-12-22. Still open for the owner: the same with a real MetaMask extension and a second human player
- [x] Restore drill on the host passed, and the database dumps were copied to the owner's PC once (`%USERPROFILE%\TelcoinPokerBackups\copy-dumps.ps1`, 2026-12-22)
- [ ] Owner: run that copy script at least once a week, or put it on a schedule
- [x] SSH password login switched off on the host at the owner's request; the key works and a password attempt is refused (2026-12-22)

### Goal in progress (owner, 2026-12-22): the new-player path, tested in a browser from top to bottom

Owner's words: "test in a browser, top to bottom: 1. creating a metamask wallet or confirming the user has one 2. auto adding adiri 3. auto adding testnet tel from my wallet (we will need to maybe put this tel on the server for people to 'claim' it and also we need to use hexadecimal so these carry a greater store value. the UI can keep it like regular tel if needed or a dollar amount. you choose) 4. confirming adiri is added, they have tel 5. confirming they can fully add and join a game 6. confirming multiple game lobbies are open, same with bots and some without".

Readings taken (the owner said "you choose"):

- "Claim": a signed-in visitor presses one button and the server sends test TEL to their wallet from a faucet key of its own. The faucet key is funded from the Adiri test wallet, which holds about 499.9 test TEL; the owner's MetaMask wallet is not needed. It is never the relayer key: a failed send on the relayer's nonce line would halt every table.
- "Hexadecimal, greater store value", and then the owner: "the supply needs to last a long time, but it needs to feel like a lot to the users". Amounts are already whole numbers of wei (18 decimals) on chain and in every layer, and the encoding adds no value. What makes the supply last is small amounts on chain; what makes them feel large is the unit the site shows. Decision: on Adiri the site shows **chips**, 10,000,000 chips to 1 test TEL (1 chip = 10^11 wei, a value of the network preset; mainnet shows TEL). A claim is 0.005 TEL, shown as 50,000 chips, at most 100 claims a day, so 500 test TEL cover 100,000 claims. The three new tables play 50/100 chips with a 2,000 to 10,000 chip buy-in (one hundredth of table 1, which becomes the high-stakes table at 5,000/10,000). Gas on Adiri is 7 wei per gas (docs/benchmarks.md), so gas does not drain the supply. The cashier states the rate once, because the wallet itself shows TEL.
- "Lobbies with bots and without": several tables on the one deployment, some with house bots that are labeled as bots wherever a player is shown. A bot is a separate process that plays through the public WebSocket like any visitor and never shares the dealer's memory. Bots are for the testnet only (PLAN §3.5: the operator knows the seed).
- A real MetaMask approval window cannot be driven by the browser tools. The browser test uses the injected test wallet, extended so that it first refuses the unknown chain and then accepts the add-network request, as MetaMask does.

Slices:

- [x] A. Shared contracts: the claim route's types, a `bot` mark on seats and tables, the onboarding state
- [x] B. Server: the test-TEL claim (own key, off unless set, signed-in only, once per account, per-address and daily caps, Adiri only), with tests
- [x] C. Web: the "get started" steps (wallet found or an install link, Adiri added, signed in, test TEL with a Claim button, pick a table), bot labels in the lobby and at the table, with tests and the layout checks
- [x] C2. Web and shared: the chips display unit from the network preset, used by every amount the site shows (table, cashier, lobby, leaderboard, profiles), with the rate stated in the cashier and on `/about`
- [x] D. Launch tooling: add tables to the live deployment (`createTable` by the operator), several tables in `infra/launch/adiri.json`, `TABLE_IDS`, faucet and bot keys and their funding, status
- [x] E. House bots: a long-lived bot process for the Compose stack (own keys, sits when a visitor sits, leaves when the table is empty of visitors), with tests against a local chain
- [x] F. Proof on a fork: a browser run where a wallet with no TEL goes through every step (add network, claim, deposit, sit at a bot table, play, leave, withdraw) and the lobby shows tables with and without bots; layout checks pass
- [x] Found by the fork proof and fixed: the Sit button is disabled until the game channel has proven the session key; on a phone the BOT tag is a badge on the avatar so bot names are not cut; the lobby's money panel reads again right after a claim. Accepted: a username too long for a phone seat plate ends in an ellipsis with the full name in its title
- [ ] Not built: `launch:sweep` does not return the faucet's and the bots' TEL (bot lobby balances need withdrawals signed by each bot)
- [x] G. Go live (2026-12-22: tables 2 to 4 created in blocks 558656 to 558658, faucet 25 test TEL, bots 0.05 each, image 7613c32 on the host, bots service running, `ADIRI newcomer real: PASS`, `launch:status` clean): deploy the server image, add the tables, fund the faucet and the bots, start the bots; the same browser run against telcoinpoker.com; `launch:status` clean
- [x] H. PLAN §3.12, `CLAUDE.md`, `docs/LAUNCH.md`, `/about` text and the handoff updated

## Goal: brand and landing polish (owner, 2026-12-22)

The owner: "enhance the landing page and enhance the branding package of the site. The table and lobby views look good, but the rest needs a more professional feel." Four designers in parallel on branch `brand-polish`, each with its own files; the table and lobby stay as they are.

- [x] A. Brand package and shell: logo mark and lockup, favicon, app icons, share image, metadata, header, footer, brand tokens, `docs/design/brand/`
- [x] B. Landing section for a signed-out visitor at the top of `/`, above the lobby
- [x] C. `/login`, `/welcome`, `/account`, `/players/[username]`
- [x] D. `/about`, `/terms`, not-found and error pages
- [x] Main session: look at every page at both sizes, `npm run check`, `npm run e2e`, a cold review, pull request, CI, merge, check the live site (pull request 12, merged as `60783a3`; `/`, `/login`, `/about`, `/terms`, `/leaderboard`, `/table/2` answer 200 and an unknown path 404)

## Fix: sign-in from the MetaMask phone app (owner report, 2026-12-22)

Two visitors could not sign in on the live site. The wallet refused `personal_sign` with -32602 "must provide an Ethereum address".

- [x] Show the wallet's own reason instead of "Sign-in failed" and send the message as hex (pull request 13)
- [x] Cause found: MetaMask mobile 8.18 and later permits a network the site added with no account on it (MetaMask/metamask-mobile issue 40127, open)
- [x] Reconnect the wallet once on that refusal and retry, for sign-in and for transactions (pull request 14)
- [x] A browser test with a wallet that imitates the MetaMask phone bug, at phone size (`web/e2e/mobile-wallet.spec.ts`)
- [x] The page shows the server's own words when a claim is refused for the day's per-network cap
- [x] Claim caps: the owner decided on 2026-12-23 that they stay as they are (`tasks/handoff.md`)
- [x] A sign-in from the MetaMask phone app on the live site: the owner reported "someone joined from their mobile" on 2026-12-23, and the server log shows the reconnection pattern at 04:36:56 to 04:37:02 UTC (`tasks/handoff.md`)

## Claim: 10,000,000 chips at most per profile (owner, 2026-12-23)

The owner: "top up the wallet, standardize chip balances so everyone gets 10m max per profile".

- [x] Claim wallet topped up (another session; about 223 test TEL on 2026-12-23)
- [x] Every recorded claim checked against the chain (9 of 9 match)
- [x] Server rule: an account below the current claim amount may claim the difference; never more than the amount in total
- [x] Merged (pull request 30, `a9f143d`); the new statements run on real Postgres 18
- [x] Host runs an image with the rule (`be63c4a`, deployed by another session); all 16 recorded transfers match the chain and no account is above 1 TEL. Not seen: an early account pressing the button for its difference on the live site

## Goal done: UI/UX design from the poker-room research (2026-12-20)

**End state:**
1. `docs/UI-DESIGN.md` specifies the player app's design: principles, art direction and tokens, screen inventory, table anatomy, a feature matrix that gives every competitor feature found in the research one status (v1, v1 client-only, later, or needs a contract change), motion and sound spec, on-chain presence, trust copy, accessibility and responsive rules.
2. A hi-fi design canvas (source in `docs/design/canvas/project/`, published as a Design artifact) holds one artboard per screen in the spec's inventory, with desktop and phone versions of the table and the lobby.
3. A playable table prototype (`docs/design/prototype/`, no dependencies) plays full hands against bots with the specified animations, sounds, animation-speed modes and reduced-motion support.
4. The research report is in `reports/`.

**Proof** (revised after the adversary's audit on 2026-12-20, which rejected the first version as too easy to pass):
- `node docs/design/check.mjs` passes. It checks all of these:
  - Feature matrix: at least 40 rows. Each row has one of the four statuses and a research source. A named floor list is present (rabbit hunt, run it twice, straddle, bomb pot, all-in insurance, hand replayer, hand-history export, notes and colour tags, multi-tabling, sit out all tables, four-colour deck, card size, bet presets, hotkeys, pre-action buttons, time bank, auto-muck, auto top-up, waitlist, built-in HUD, chat and emotes, fast-fold, rakeback, leaderboards, table themes, animation speed). Each "needs a contract change" row names the contract call it touches.
  - Artboards: every screen in the spec's inventory has a file that `canvas.json` lists and that exists. The table and the lobby each have a desktop and a phone artboard. Each file has the format lines, at least 40 lines of markup, and no filler text.
  - Honesty lint over the spec, the artboards and the prototype: a banned-phrase list (provably fair, verifiably fair, trustless, cheat-proof, unhackable, gasless, free transactions, instant finality, and claims that the operator cannot see cards) fails unless the line carries an allow marker. The spec must contain the four trust sentences (the operator can see live cards in v1; every card becomes public after the hand settles; we never sell TEL; the session key moves TEL only between the lobby balance and tables).
  - Exits: every artboard that shows a pause, limit, self-exclusion, blocked-region or KYC state also carries an enabled exit control marked `data-exit="enabled"`.
  - Prototype engine self-test under node: chips conserved over random hands, side-pot fixtures, hand-rank vectors, amounts as `bigint`.
  - The report exists in `reports/`, and PLAN §4 and CLAUDE.md point to the spec and `docs/design/`.
- `node docs/design/visual.mjs` (Playwright, already in the root `node_modules`) passes and writes screenshots to `docs/design/shots/`. It opens every artboard at its declared size and fails on a page error or on horizontal overflow. It plays the prototype for at least 10 hands in each speed mode at 1440×900 and 390×844 and fails on any console error. It asserts that cards and chips animate in normal mode, that the reduced-motion mode leaves no running animation, that the mute control works and that hotkeys play a hand.
- The main session looks at every screenshot. The adversary then reviews the spec, both scripts' output and the screenshots cold and gives a verdict per deliverable. Each round's verdict and open items are logged below.

**Constraints:**
- PLAN.md's design properties do not change. A feature that needs a contract change is listed as a proposal and is not added to PLAN §1. The prototype does not play such a feature as if it were v1.
- No invented Telcoin facts: block time, finality and fees appear as placeholders, never as plausible numbers. No live-looking counts from invented data: sample numbers carry a "sample data" label.
- v1 is never called "provably fair". The UI says plainly that the operator's dealer can see cards during a hand, and that every card becomes public after the hand settles.
- Money out is never disabled: Leave table, Withdraw, force exit and void stay enabled in every state. A blocked, excluded or limit-hit player loses only the money-in controls.
- Session-key copy says what the key can and cannot do. "Buy TEL" copy says a licensed partner sells it and that delivery on Telcoin Network is not yet confirmed.
- Country flags are SVG, never emoji (the login goal's decision: Windows Chrome has no flag emoji).
- TEL amounts in the prototype are `bigint` wei. `packages/shared`, `server/` and `web/` are untouched (another session is building the login goal there).
- No GSAP or Spine (licence risk for a rake-charging room). Art, fonts and sounds are original, CC0, Unlicense or OFL. Sounds are synthesized in the browser.

**Bound:** three review rounds per deliverable, and at most 30 builder turns in all. Stop a fix after the same failure twice and re-plan. If the bound is hit, the open items go in the final report.

**Review log:**
- 2026-12-20, round 1 (main session, artboards): viewed all 25 artboard screenshots at their declared size and the 12 page artboards at 390 wide. Sent one polish pass (11 files: signed-out header on first run, one story per hand number, lit all-in seats, private results graph, phone top seat, frame heights). After it: `node docs/design/check.mjs` printed `DESIGN CHECK PASS (46 checks)` and `node docs/design/visual.mjs --artboards-only` printed `VISUAL CHECK PASS (37 checks)`. Canvas updated to 25 artboards (https://claude.ai/artifact/1KCpeHcDEiSUryMoLbYjvx). Prototype and adversary review still open.
- 2026-12-20, round 2 (main session, prototype): played the prototype by hand in Chrome and read frame captures of four hand endings. First full proof run failed 1 of 14 (a favicon 404 logged as a console error). Sent one refinement pass: favicon, pot number shows the total, win moment (amount tag, result line, uncalled bet returned, result hold), calm action bar when not in the hand, receipt rake wording, varied think time and seat chat bubbles. Main session then stopped the receipt drawer opening by itself at hand end (it covered the right-hand seats). After that: `node docs/design/visual.mjs` printed `VISUAL CHECK PASS (51 checks)`, `node docs/design/check.mjs` printed `DESIGN CHECK PASS (46 checks)`, `node docs/design/prototype/smoke.mjs` printed `SMOKE PASS`, engine self-test printed `ENGINE SELF-TEST PASS (5171 checks)`. Prototype created as its own page (https://claude.ai/artifact/KYDq1tRpSeXLtjfCVSGxL9) and embedded live on the canvas. Leaderboard: removed the per-player trend column (the spec keeps results graphs private). Spec section 4 sizes synced with the artboards.
- 2026-12-20, round 3 (adversary, cold, all four deliverables): verdict ACCEPT WITH FIXES for the spec, the artboards, the prototype and the proof scripts; no blocker. Majors: win chances wrong on the all-in artboard and the motion storyboard (80/20 shown, the engine gives 98/2); hand #48,213, balances, limits and table stakes disagree between screens; copy that contradicts PLAN (a "paused" on-chain clock, a Claim step after `voidHand`, a self-excluded stack going to the lobby balance, a session-key spend cap); auto top-up ticked by default; lobby filters that do not match the list; no "Sample data" label on table artboards; prototype shows no side pots, cuts fractional TEL so splits do not add up, and has no tilted Seat view; three hotkey answers for B and Space; checks that could pass while those were broken. Fixes sent as three parallel passes (table artboards, page artboards, prototype) against one canonical data sheet; main session fixed the spec (hotkeys, rake placeholders, chain-state copy, withdrawal tracker, network warning, opt-in auto top-up, reminders that are not signed, three new open questions in section 16) and is adding checks for each rule the review showed was unguarded.
- 2026-12-20, round 4 (main session, after the three fix passes): looked at every changed artboard and the six new prototype screenshots. Fixed by hand: the four-table artboard's "At tables" total (15,600, the sum of its four stacks), the lobby preview of Adiri 1 (six seated, no open seat), a deposit hash that repeated a hand-open hash, three artboards the new checks caught (two missing "Sample data" labels, one Buy TEL block without the "not yet confirmed" sentence). Added to `check.mjs`: contract calls in the matrix must exist in PLAN, per-artboard copy rules, the engine's win chances on the all-in artboard. Added to `visual.mjs`: a card or chip must be seen moving, side pots must add up to the total, hotkeys F, B, R and Enter, no hotkey in a text field. Results: `node docs/design/check.mjs` printed `DESIGN CHECK PASS (48 checks)` and `node docs/design/visual.mjs` printed `VISUAL CHECK PASS (55 checks)`. Canvas and prototype page updated.
- 2026-12-20, round 5 (adversary, cold, second review): spec ACCEPT WITH FIXES, artboards ACCEPT WITH FIXES, prototype ACCEPT, proof scripts ACCEPT WITH FIXES; no blocker; every round-3 finding fixed. One major: rules no script guarded (emoji and labels in the prototype, Leave table in the prototype, animation libraries, session-key sentences, numbers shared between screens, chain facts stated as numbers). Minors: a waiting player at a table with an open seat, revealed cards touching the board on the all-in artboard, phone prototype overlaps. Missing from the feature matrix: jackpots, satellites and tickets, private tables, VIP tiers, sharing a hand. Main session fixed the artboards and the matrix (five rows added, each with its status and contract call; "Copy link" on the hand history), added nine checks (`DESIGN CHECK PASS (57 checks)`; a mutation of the cashier copy and balance failed two of them, as it should) and a Leave-table check in the browser pass. A last prototype pass was sent for opponent tempo, a light on the hero's turn and the phone overlaps.
- 2026-12-20, round 6 (adversary, final sign-off): first answer was DO NOT SIGN OFF with no blocker: one matrix row cited a note that did not support it, and six of the new checks were easy to slip past. Fixed: the row now cites GGPoker PokerCraft Hand Moments (`mainstream_benchmarks.md`); the checks pin numbers per artboard, require the session-key sentence on four screens, fail on any second reference to the Leave table button, any image file, any audio element and number-first chain facts. Four deliberate breakages each failed the check (`DESIGN CHECK FAIL (4 of 57)`), then the files were restored. Second answer: spec ACCEPT, artboards ACCEPT, prototype ACCEPT, proof scripts ACCEPT WITH FIXES (minor only), overall SIGN OFF. Final proofs: `node docs/design/check.mjs` printed `DESIGN CHECK PASS (57 checks)`, `node docs/design/visual.mjs` printed `VISUAL CHECK PASS (55 checks)`, `node docs/design/prototype/smoke.mjs` printed `SMOKE PASS`, the engine self-test printed `ENGINE SELF-TEST PASS (5171 checks)`. Left open, all minor: the chain-fact lint is a heuristic; a bot that is all-in after earlier chips this round thinks a little short; in the hand-history replayer two revealed hands sit tight against their name plates.

- [x] Research report written to `reports/`
- [x] `docs/UI-DESIGN.md`
- [x] Shared tokens and component styles (`docs/design/canvas/project/tp.css`)
- [x] Canvas artboards (inventory in the spec)
- [x] Table prototype
- [x] `docs/design/check.mjs` passes
- [x] Visual pass
- [x] Adversary sign-off; PLAN §4 and CLAUDE.md map updated

## Goal in progress: login, unique usernames with country flags, profile and leaderboard (started 2026-12-20)

**End state:** a player signs in with their wallet (SIWE) and picks a unique username and a country. The country shows as an SVG flag. Windows Chrome has no flag emoji, so the flags cannot be emoji. The player then sees a profile with the statistics that other poker rooms show, and a leaderboard that lists each player's username and flag.
**Proof:** `npm run check` at the repo root (typecheck and tests for shared, server and web, plus `next build`) passes. `npm run e2e` (Playwright, with an injected test wallet) also passes: sign in, then claim a username, then a duplicate username in different case is refused, then the leaderboard shows flags, then the public profile shows stats.
**Constraints:** the existing `packages/shared` tests still pass. No chain ID or address outside `presets.ts`. TEL stays as `bigint` wei. A profile adds no on-chain transaction: it changes no money, seat, hand or compliance flag, so add it to the PLAN §1 off-chain list. Update PLAN.md, CLAUDE.md ("Where things live", Commands) and this file in the same change.
**Bound:** stop after 6 builder rounds, or after the same failure has happened twice.

Design decisions (defaults chosen; record them in PLAN.md when built):
- [x] Root npm workspaces: `packages/shared`, `server`, `web`.
- [x] `packages/shared/src/identity/`: username rules and ISO 3166-1 alpha-2 country codes (names from `Intl.DisplayNames`), shared by browser and server.
  - Username rules: 3–16 ASCII characters (letters, digits, `_`) starting with a letter. Unique without regard to case. A reserved list: admin, support, staff, telcoin, dealer, operator, and others like them.
  - The username cannot be changed once set, as at PokerStars. The country can be edited.
- [x] `server/` (Fastify, `pg`, zod, viem):
  - SIWE login. The server builds the message with a single-use nonce that expires after 10 minutes. It verifies an EOA signature with `recoverMessageAddress`, with an ERC-1271 fallback through an injected public client.
  - Session cookie: httpOnly, SameSite=Lax, valid for 12 hours, stored as a sha256 hash. An Origin check runs on every request that changes data. Auth routes are rate limited.
  - The API uses the `{ success, data, error, meta }` envelope.
- [x] `server/src/stats/` (pure): `HandRecord` → per-player facts per hand.
  - The facts: VPIP, PFR, 3-bet and its opportunity, c-bet and its opportunity, postflop bets and raises against calls (for AF), saw flop, WTSD, W$SD, WWSF, net wei, net in centi-BB (for BB/100) and biggest pot.
  - A hand is refused unless Σnet + rake = 0.
  - Sums are stored in Postgres, and one TypeScript function turns them into ratios. Tests run on PGlite.
- [x] Cut on the adversary's advice: tournament stats (ITM, ROI). TournamentVault (phase 2b) has no data yet.
- [x] Leaderboards for 7 days, 30 days and all time. Metrics: net TEL, BB/100 (at least 500 hands) and hands played.
  - Excluded: players who chose "hide me", and players with an `excluded_reason` (staff, self-excluded, compliance).
  - Public pages never show the wallet address, so the board cannot link a username to an on-chain balance.
- [x] Adversary changes adopted (2026-12-20):
  - Stat checks:
    - Golden-vector stat tests, with the expected numbers written by hand.
    - A chip-conservation property test.
  - Database rules:
    - A UNIQUE index on the lowercased username, and UNIQUE on the address.
    - A test where two claims race for the same name. It runs on PGlite, plus a docker Postgres run with two connections, or it is marked unverified.
    - Wei is stored as NUMERIC(78,0) and carried in the API as a decimal string, tested with an amount above 2^53.
  - Sign-in rules:
    - The SIWE nonce is consumed atomically, and the server checks the exact message it issued.
    - A replayed signature is refused, and each login gets a new session.
    - The Origin check is strict on every request that changes data.
    - The challenge, verify and username-check routes are rate limited.
  - The end-to-end test checks that the flag SVGs are present and have non-zero size.
  - A "sample data" banner shows whenever the seed hands are the data source.
  - The country is display-only, and the UI labels it "Country".
  - If Playwright cannot run, report that and stop. Unit tests are not a substitute.
- [x] Dev seed script made of synthetic hands. It is refused when `NODE_ENV=production`. Real data comes from the HandLedger chain mirror in phase 3.
- [x] `web/` (Next.js App Router): `/login`, `/welcome` (username and country), `/account`, `/players/[username]`, `/leaderboard`. Use `country-flag-icons` SVGs and the wireframe styling (Inter, #F3F4F6, white cards, #2F5BEA, 44px targets). `/api/*` is rewritten to the server, so all requests are same-origin.
- [x] Adversary audits this goal before building, and reviews the diff at sign-off.
- [x] Proof, 2026-12-20:
  - `npm run check` exited 0. Shared: 78 passed, 8 skipped. Server: 63 passed, 1 skipped. Web: 12 passed. `next build` succeeded.
  - `npm run e2e`: 6 passed (23.2 s).
  - With `TEST_DATABASE_URL` on a docker Postgres 17, the server had 64 of 64 passing, including the two-connection race test.

Open, from the sign-off review (2026-12-20). The verdict was "reject until 1 is fixed and 2 is decided". These must be fixed before any public deploy:
- [x] 1. CRITICAL: rate limits key on the Next proxy's IP. Without `trustProxy`, every user shares the 10-per-minute auth limit.
  - Fix: forward the client IP from the web tier, and set Fastify `trustProxy` to a fixed proxy list.
  - Test with two different `x-forwarded-for` values.
- [x] 2. DECIDE: hidden, staff and self-excluded players still have a public profile at `/players/<name>`.
  - Option 1: make "hide me" a full privacy switch, so the profile returns 404 (or shows a minimal view).
  - Option 2: reword the toggle as "leaderboard only".
  - Excluded players should probably return 404 in either case.
- [x] 3. Expired `sessions` rows are never purged. Delete expired rows on create, or with a periodic job.
- [x] 4. Test the Origin/CSRF check through the real Next rewrite. Fail fast at startup if `WEB_ORIGIN` is not a bare origin.
- [ ] 5. Minor items (reserved-name rule and missing tests done 2026-12-20; BB/100 truncation and the global sampleData flag remain open):
  - BB/100 truncates centi-BB toward zero on every hand. Consider storing net_wei and big_blind_wei and dividing once in SQL.
  - The reserved-fragment rule over-blocks names such as "Stafford" and "Groot". Add tests for the false positives, or narrow the rule.
  - The `sampleData` flag is global.
  - Missing tests: a concurrent double-consume of a nonce, the cookie flags over https, and a malformed SIWE message.
- [x] 6. A large "Net won" value wraps inside its stat tile on the profile page (cosmetic, seen in a screenshot).

Fix pass and second review (2026-12-20):
- Decision taken as a default the owner can reverse (item 2): a player with any `excluded_reason` returns the unknown-player 404 on the public profile; the toggle hides a player from leaderboards only and now says so. Recorded in PLAN §3.11.
- Adversary verdict on the fix pass: SIGN OFF WITH FIXES, no blocker. Its findings were fixed in a second pass: the docs no longer allow the web tier to be the edge; the reserved-name rule refuses overlaps such as `grootelcoin` and `staffordealer`; the stat tile has a Playwright one-line check; the expired-session delete uses `for update skip locked` with a limit; PLAN says an excluded name stays claimed.
- Proof, main session: shared 99 passed, 8 skipped; server 83 passed, 1 skipped, and 84 of 84 with `TEST_DATABASE_URL` on a throwaway Postgres 17 container; web 16 passed; `npm run e2e` 10 passed.
- Deploy requirement, not a code gap: the per-visitor rate limit holds only when an edge proxy in front of the web tier overwrites or appends `x-forwarded-for`. Next passes a visitor's own header through, so the Next server must never be exposed directly. `TRUSTED_PROXIES` is required in production.
- Still open, minor: BB/100 truncation per hand; the global `sampleData` flag; no test proves the server-component `x-forwarded-for` forward end to end; the new session delete was run on PGlite only (the Postgres run above does not exercise it under concurrency).

## Goal in progress: real tests on Adiri, the phase 0 measurements (started 2026-12-20)

**End state:**
1. A new workspace `adiri/` holds a live test suite that runs against the real Adiri RPC (chain 2017, from the shared preset).
   - Read-only suite, no funds needed: the preset's chain ID, RPC and explorer match the live chain; blocks advance; the base fee is never zero; a block-time sample; feature probes by `eth_call` and `eth_getCode` (opcodes PUSH0, MCOPY, TSTORE; precompiles ecrecover, BN254 add, mul and pairing, P256VERIFY; ERC-4337 EntryPoint code; the CREATE2 deployer).
   - Funded suite, signed by a dedicated test key: a TEL transfer with exact fee accounting; deploy of the bench probe; an `act`-shaped call with an EIP-712 signature checked on chain; first included wins (a repeated `seq` returns `false` and does not revert, PLAN §3.2); a burst from one key in nonce order that must land in game order (PLAN §3.3); a `dealStreet`-shaped call; a `settle`-shaped call (seed check, Fisher-Yates deck, 7-card ranking for 2, 6 and 9 seats); an EIP-7702 probe whose result is recorded either way.
2. `contracts/` is a Foundry project that holds only `src/bench/AdiriProbe.sol` and its forge tests. The probe is a measuring tool. It is not PlayerVault, TableVault, HandLedger or HandEvaluator, and it holds no TEL.
3. `docs/benchmarks.md` is generated from the results file. Every number carries its date, sample size and conditions (public RPC `rpc.adiri.tel`, not our own observer node; probe contract, not the production contracts).
4. Wallet: the demo page in `packages/shared/demo` and the live page https://claude.ai/artifact/C948phApvpt1UEW3UJZfHe offer Adiri next to mainnet, show the test wallet's address, link the faucet and can send TEL from the owner's wallet to the test wallet.
5. PLAN §9 rows that these runs measure hold the measured values. Phase 0 items below are ticked only where a real Adiri run backs them. CLAUDE.md map and commands are updated.

**Proof:**
- `npm run check` at the repo root exits 0, with the existing shared, server and web tests unchanged.
- `forge test` in `contracts/` passes, including hand-rank vectors for all nine categories, the wheel, ties and kickers.
- `npm run adiri:read` passes against the real RPC with 0 skipped tests.
- `npm run adiri:funded` passes against the real Adiri chain with 0 skipped tests. Every receipt has `gasUsed × effectiveGasPrice > 0`. The run writes every transaction hash to the results file.
- `npm run adiri:verify` re-reads every recorded hash from the real RPC and checks the chain ID, the receipt status and the block, so a fork run cannot pass as a real run.
- Before the test key is funded, the funded suite passes against `anvil --fork-url https://rpc.adiri.tel`. Fork results are labelled as fork results and never reach `docs/benchmarks.md`.
- Deliberate breakages (a wrong chain ID, a fee of zero accepted, a burst out of order, a wrong winner) each fail a test.
- The adversary reviews the diff and the results cold at sign-off.

**Constraints:**
- The test key lives only outside the repo (see the audit changes below). It is never printed or logged. The signer refuses every chain ID except the Adiri preset's, so the key can never sign for mainnet.
- No chain ID, RPC URL or address outside `packages/shared/src/presets.ts`. TEL amounts are `bigint` wei.
- No invented Telcoin facts. A number enters `docs/benchmarks.md` or PLAN only from a recorded real run, with its conditions.
- Light load on the public RPC: one burst of at most 60 transactions per run.
- PLAN's design properties do not change. The existing tests are not edited to pass.

**Changes adopted from the adversary's audit (2026-12-20, verdict ACCEPT WITH CHANGES):**
- The results file carries `mode` (`real` or `fork`). `adiri:verify` rejects a fork file, reads only the preset RPC with no env override, and checks for every recorded hash that `from` is the test address, `to` is the recorded target and `gasUsed` is the reported number. `docs/benchmarks.md` is generated only from a verified `mode=real` file, and the generator refuses an entry without date, sample size or conditions.
- `adiri:read` and `adiri:funded` are runner scripts that set the live flag themselves and fail on any skipped test (read from the vitest JSON report). The live suites are not part of `npm run check`, which stays offline.
- Feature probes record present or absent. After the first real run the outcomes are pinned in `adiri/expected/features.json`, and a later run fails on a mismatch.
- Existing test files were hashed before any edit (24 files, snapshot in the session scratchpad). One file changed by design: `packages/shared/test/presets.test.ts` gained three tests for `loadTelcoinNetwork`; no existing assertion was edited.
- The duplicate Adiri values in `packages/shared/src/config.ts` are removed; `presets.ts` is the only place, with its source cited.
- The test key is kept outside the repo, in `~/.telcoinpoker/adiri-test-key.env`, because the repo is not under git and an ignore file would protect nothing. The results writer refuses to write any text that contains the key, and a unit test checks that errors from the signer do not carry it.
- Added measurements: `safe` and `finalized` tags and a re-read of recent block hashes; base fee before and after the burst; a gapped nonce; a deploy above 24,576 bytes (EIP-170); block-interval spread.
- "Lands in game order" means block number and transaction index rise with the nonce. Block time is reported from many blocks with the method stated, because timestamps have one-second resolution. Time to receipt includes the polling interval, which is stated.
- Hand-rank vectors come from an independent TypeScript brute-force ranker (best 5 of 21 combinations), not from the probe.
- Every evaluator number is labelled "probe evaluator, not the production HandEvaluator", with the algorithm and the seat count, for ranking alone and for the whole settle-shaped call. TEL cost is derived from gas × the mainnet base fee reading and marked "derived", because Adiri's 7 wei fee says nothing about cost.
- The wallet page's send button refuses every chain except 2017.

**Bound:** at most 8 builder rounds. After the same failure twice, stop and ask the adversary for the root cause. The owner funds the test wallet; that is the only step that needs a person.

**Not doing, with the reason:**
- An own observer node (`infra/` is planned). Throughput is measured through the public RPC and labelled so.
- A Sepolia to Adiri bridge test. The testnet source-chain contract addresses are not known, and they are never guessed.
- The server and web on Adiri. `loadTelcoinConfig({ TELCOIN_NETWORK: "adiri" })` throws without a source chain, and login touches no chain. It belongs to phase 4.
- The production contracts and the production evaluator (phases 1 and 2).

- [x] Adversary audit of this goal
- [x] `loadTelcoinNetwork` in shared (network values without source chains), demo page with Adiri (shared: 81 passed, 8 skipped; typecheck clean)
- [x] `contracts/` with `AdiriProbe.sol` and forge tests (`forge test`: 23 passed, 0 failed, 0 skipped; 3,320 rank vectors and 20 deck vectors from the TypeScript reference; runtime size 11,258 bytes; a broken wheel straight failed `test_rank7Vectors`)
- [x] `adiri/` workspace: key generation, read-only suite, funded suite, verify, report, wallet status (`npm run adiri:wallet`); adiri unit tests: 149 passed; typecheck clean (2026-12-20)
- [x] Read-only suite passes on real Adiri (`npm run adiri:read`, 2026-12-21 UTC: `ADIRI read real: 10 passed, 0 skipped`; `adiri:verify` and `adiri:report` then wrote `docs/benchmarks.md` from it)
- [x] Funded suite passes on the anvil fork of Adiri (`npm run adiri:fork`, 2026-12-20: `ADIRI funded fork: 14 passed, 0 skipped`, and the same line with 20-second blocks, `npm run adiri:fork -- --block-time 20`, in 541 s; results in `adiri/results/fork/funded.json`, labelled fork, never reported)
- [x] Wallet pages updated (2026-12-20): `sendTestnetTel` in shared refuses every chain except Adiri (shared: 96 passed, 8 skipped; typecheck clean); the demo page and the live page have a "Fund the Adiri test wallet" section with the faucet link (https://www.telcoin.network/faucet, which needs a connected wallet), the test wallet address and a send button. On the live page the read-only balance button ran as far as the wallet's "add Adiri" prompt.
- [ ] OWNER: approve "add Adiri" in the wallet, request test TEL at the faucet for your own address, then send some to the test wallet `0x81b1e90017843C690203DC011B572003bd34beA4` with the live page's "Send test TEL on Adiri" button. `npm run adiri:wallet` shows the balance (0 TEL on 2026-12-21 UTC).
- [x] (2026-12-22: `ADIRI funded real: 14 passed, 0 skipped`; `ADIRI verify: 111 transactions checked in 2 files`; `adiri:report` wrote `docs/benchmarks.md`. `adiri/expected/features.funded.json` was written by this run: EIP-7702 delegation unsupported, EIP-170 enforced, gapped nonce accepted. Verify first failed because it read the open-table result files `play.*.json`; `isVerifiableResultsFile` now skips `table.*` and `play.*`, with a test.) Funded suite passes on real Adiri (`npm run adiri:funded -- --pin` on the first run); `adiri:verify` passes
- [x] (2026-12-22: `docs/benchmarks.md` regenerated from the verified funded run; PLAN §9 rows for block time, gas and features carry the funded numbers, including the derived mainnet cost of about 0.38 TEL per `act`) `docs/benchmarks.md`, PLAN §9, CLAUDE.md, handoff
- [ ] Adversary sign-off on the real results (the two reviews below covered the suite before any real spend)

**Review log:**
- 2026-12-20, review 1 (adversary, cold): ACCEPT WITH FIXES. Two blockers for the real run: 180 s timeouts against blocks up to 367 s apart, with a timed-out test still sending; a failed send left a nonce gap. Majors: the first real run would fail for a missing pin file after spending; no fee ceiling; any exception counted as "rejected". Fixed: 20-minute tests and 10-minute receipt waits, bail on the first failure, a rig that stops sending once anything fails, at most 15 pending transactions per sender, a 1 gwei fee ceiling with a worst-case budget check before the first send, narrow classification with a 24,576-byte control deployment, a folded best hand and a capped rake exercised live, a wrong-signer call.
- 2026-12-20, review 2 (adversary, cold): SIGN OFF WITH FIXES; every finding of review 1 fixed or accepted. One major: a failed run lost its transaction hashes, and a failure during setup wrote an empty results file. Fixed: `funded.json` is written only when every test ran and passed; any other ending writes `funded.failed.json` with the confirmed and the sent-but-unconfirmed transactions, which verify and report ignore; the rig rechecks after waiting; send failures name the offered fees; `--pin` refuses to overwrite a pin file.
- 2026-12-20, main session, after the last pass: `npm run check` exit 0 (adiri 140 passed); `npm run adiri:fork` printed `ADIRI funded fork: 14 passed, 0 skipped`. Two deliberate breakages: the suite started with no chain wrote nothing and left `funded.json` byte-identical; the chain killed mid-run gave exit 1, an unchanged `funded.json` and a `funded.failed.json` with 58 confirmed and 5 unconfirmed transactions. The real Adiri RPC answered `eth_maxPriorityFeePerGas` with 0 wei and `eth_gasPrice` with 7 wei.
- 2026-12-20, review 3 (adversary, cold, the last pass only): SIGN OFF WITH FIXES, no blocker; all six claims of the pass held. Findings were about the record of a failed run: a later failed run could overwrite it, a killed process left no file, a failed write lost everything, and the completed gate did not prove every test ran. Fixed: the failed file is named per run (`funded.<run start>.failed.json`) and written after each test once anything was sent; a completed run deletes its own in-progress file; a failed write falls back to a fixed-text failed file; `funded.json` and the pin need every test in the suite to have passed; the pin file is created exclusively. Main session after that pass: `npm run check` exit 0 (adiri 149 passed); `npm run adiri:fork` printed `ADIRI funded fork: 14 passed, 0 skipped`; the chain killed mid-run gave exit 1, an unchanged `funded.json` and a per-run failed file with 58 confirmed and 3 unconfirmed transactions. This final pass has not been reviewed cold; the sign-off on the real results should cover it.

## Goal in progress: end-to-end hands on Adiri, several wallets in several browsers (started 2026-12-21)

Owner's request: "a complete end to end test on adiri, running and testing multiple hands", with several browsers and wallets, test TEL shared out between them. The design is PLAN §3.12 (testnet slice v0).

**End state:**
1. `contracts/src/`: `HandEvaluator`, `ComplianceRegistry`, `PlayerVault`, `TableVault`, `HandLedger` as PLAN §3.12 describes them, labelled a testnet slice.
2. `packages/shared/src/engine/`: the pure TypeScript hold'em engine (betting, side pots, deck, ranking, EIP-712 types) that the contracts agree with.
3. `server/src/table/`: dealer, relayer and table loop on a WebSocket. `web/`: a table and cashier page.
4. One command plays the whole flow in real browsers: `npm run adiri:table:fork` on an anvil fork of Adiri and `npm run adiri:table` on the real chain. Three players, one Chrome each, an injected wallet each: sign in, claim a username, deposit and authorize a session key, buy in, play at least 10 hands through the page, leave, withdraw. The hands must include a fold before the flop, a showdown, an all-in with a side pot, a timeout fold and a leave during a hand. On the fork the run also kills the server mid-hand and a player gets out with `forceExit`.
5. A chain-only audit ends the run and writes `adiri/results/{fork,real}/table.json` with every transaction hash.

**Proof:**
- `npm run check` exits 0 with the existing tests unedited.
- `forge test` in `contracts/` passes: unit tests, the engine's hand vectors replayed through `HandLedger` (stacks, rake and state after every step), invariant tests (table balance = Σ stack + Σ committed + unswept rake; vault balance = Σ lobby balances; chips conserved per hand; rake never above the cap), and the cheat tests that apply to the slice (a session key moving TEL anywhere but a table, a wrong winner, a replayed or raced `seq`, a dropped or replayed seed, a leave blocked by pause, a void that pays anyone more than they committed, a leave that escapes a losing hand, a staff address buying in, a board or commitment that does not match the deck, a relayed call replayed or past its deadline, a second `openHand` for a `handId`, a second `setTableVault`). `forge build --sizes` shows every contract under 24,576 bytes.
- `forge test --gas-report` runs with at least 256 fuzz runs; the invariant tests are stateful, driven by a handler that plays random legal and illegal steps. Hand-calculated pot fixtures (numbers written by hand, not produced by the engine) are checked in the engine's tests and in the forge tests.
- `npm run adiri:table:fork` prints `ADIRI table fork: PASS` only after the audit, with: hands played, transactions per hand, zero audit problems. The audit rebuilds each deck with the deck and ranking reference (not the betting engine), requires board, payouts and rake on chain to equal the expected values exactly, counts hands and transactions from the logs and compares them with the runner's counts, and fails if a required kind of hand is missing (the side-pot hand must have two pot layers whose payout differs from a single-pot split; the mid-hand leaver must be paid after settle). The fork run checks `eth_chainId` is 2017, mines blocks past `settleTimeout` for the `forceExit` case and writes only under `adiri/results/fork/`. Screenshots of every player's page go to `adiri/results/fork/shots/`.
- `npm run adiri:table` prints `ADIRI table real: PASS` only after a verify step has re-read every recorded hash from the real RPC. Its preflight prints the test TEL it needs before anything is sent. This needs test TEL in the test wallet. The faucet sits behind reCAPTCHA and a wallet connection, so the owner makes that request. The `forceExit` case is fork-only.
- `npm run adiri:table:breakages` runs each deliberate breakage and exits 0 only if every one is caught: a payout changed by 1 wei, a board card that is not the deck's, a fee of zero accepted, an action out of turn, a missing kind of hand.
- The main session watches a fork run in the owner's Chrome and reads the screenshots. The adversary audits this goal before building and reviews the diff and the results cold at the end.

**Constraints:**
- PLAN's design properties hold (CLAUDE.md list). No chain ID, RPC URL or address outside `packages/shared/src/presets.ts`; deployed slice addresses come from env. TEL is `bigint` wei.
- The test key and every generated player or relayer key stay outside the repo and are never printed. Signers refuse every chain except 2017.
- No invented Telcoin facts. Fork numbers never reach `docs/benchmarks.md` or PLAN §9.
- No transaction that changes no state. A refusal is shown with `eth_call`, not with a reverting transaction.
- Seed and hole-card material stays in the dealer module. The page never says "provably fair".
- Light load on the public RPC: at most 15 pending transactions per key.

**Bound:** at most 14 builder rounds. After the same failure twice, stop and ask the adversary for the root cause. The faucet request is the only step that needs the owner.

**Not doing:** the list at the end of PLAN §3.12.

- [x] Design written (PLAN §3.12)
- [x] Adversary audit of this goal (2026-12-21: ACCEPT WITH CHANGES; two proof blockers, the all-in blind rules and the `setTableVault` caller check, plus majors on betting-rule gaps, replay binding and void timing, all folded into PLAN §3.12 and the proof lines above; stats ingestion cut from scope)
- [x] Engine in shared, with property tests and hand vectors (2026-12-21, main session reran: shared 150 passed and 8 skipped, adiri 149 passed; 11 hand-calculated pot fixtures exact; `contracts/test/vectors/hands.json` holds 223 hands, 4,125 steps, 357 expected reverts)
- [x] Contracts with forge tests, parity vectors, invariants, sizes (2026-12-21, main session reran `forge test`: 131 passed, 0 failed, including the 223-hand replay, 6 stateful invariants over 256 runs and the cheat tests; runtime sizes HandLedger 23,105 bytes, PlayerVault 3,021, ComplianceRegistry 611; `foundry.toml` now compiles with `via_ir`, which also changes the probe's bytecode and gas)
- [x] Cold contract review (2026-12-21, adversary: no way found to take or strand TEL, both balance invariants hold; one major liveness hole, a seat that never signs a seed stalls the table forever, proved with a test). Fixed with relayer-only `removeSeat` (pays the full stack to the owner's lobby balance); HandLedger is now 23,260 bytes. The builder reports 135 forge tests passing; the main session reruns them in the final proof pass.
- [x] Chain tooling in `adiri/src/table/` (deploy, keys outside the repo, funding and sweep-back, direct hand driver, chain-only audit). Main session reran on the fork, 2026-12-21: `npm run adiri:table:chain` printed `ADIRI table-chain fork: PASS` (11 hands, zero audit problems) and `npm run adiri:table:breakages` printed `ADIRI table-breakages: 7 of 7 caught`. A real run needs 0.37 test TEL.
- [x] Server table service (`server/src/table/`, WebSocket, confirmed play). Main session reran: server 117 passed and 2 skipped, shared 160 passed and 8 skipped. The builder's `ANVIL=1 npm run test:anvil -w @telcoinpoker/server` (three WebSocket players on a local chain) passed once; the main session's rerun is in the final proof pass.
- [x] Web table and cashier page (`/table/[id]`). Main session reran: web 49 passed. Not yet run in a browser against the server.
- [x] Runner, browser E2E and chain audit; fork run passes (2026-12-21, main session reran after the last fix: `npm run adiri:table:fork` twice, both `ADIRI table fork: PASS`, 11 hands each (10 settled, 1 voided by force exit), 196 and 202 transactions, zero audit problems, deck checks ok 3 bad 0; `ANVIL=1 npm run test:anvil -w @telcoinpoker/server` 1 passed; `npm run adiri:table:chain` `ADIRI table-chain fork: PASS`; `npm run check` exit 0 with shared 160, server 132, web 50, adiri 202 passed (rerun with one more passing fork run after the last server fix); `npm run e2e` 10 passed; `forge test` 135 passed). An earlier rerun failed on a money snapshot taken while a hand was open; the snapshot now reads one pinned block and counts chips committed in the open hand, with a unit test.
- [x] Main session watches a fork run; deliberate breakages fail (2026-12-21: watched `/table/1` as a spectator in the owner's Chrome; a side-pot hand settled as calculated by hand: pot 0.093, rake 0.002 at the cap from the main pot, 0.055 to the short stack, 0.036 to the side-pot winner. Read the run's screenshots. `npm run adiri:table:breakages` printed `ADIRI table-breakages: 7 of 7 caught`.)
- [ ] OWNER: faucet request, then test TEL to `0x81b1e90017843C690203DC011B572003bd34beA4` (balance 0 TEL on 2026-12-21; the faucet needs a connected wallet and a reCAPTCHA)
- [ ] Real run passes and verifies; funded phase 0 suite run (`npm run adiri:funded -- --pin`). Blocked on the line above. Real mode of `npm run adiri:table` and its verify step have never run.
- [x] Adversary sign-off (2026-12-21: SIGN OFF WITH FIXES, no blocker). Fixed: a reverted relayed `buyIn` or `requestLeave` no longer halts the table (a player could cause that revert from their own wallet), and a second cold review of that fix added a cap of two such reverts per owner per ten minutes; the real-mode result file is written only after verify; the audit checks the void reason of the force-exit hand; the run's raise sizes use the seeded rng. Left open: no unit tests for the browser orchestrator, coverage and privacy code; the audit shares its deck and ranking code with the dealer (PLAN §3.12 Proof); a revoked session key stays authenticated on an open WebSocket (it cannot act). PLAN, CLAUDE.md and handoff updated.

### Extension (2026-12-21): the owner plays from their own MetaMask wallet

Owner: "i want to test on adiri, from that wallet" (their MetaMask account on Adiri, which holds test TEL). Reading taken: the owner's wallet is a real player at a real Adiri table. The run never holds that wallet's key; every transaction from it is approved in MetaMask by the owner.

**End state:** `npm run adiri:table:play` deploys the slice on Adiri, seats two bot players in headless Chrome, prints a "Play:" address and keeps the table open until stopped. Any wallet can sign in at that address, add TEL, sit and play. On stop the bots leave, outside seats get a grace period and are then removed with `removeSeat` (stack to the owner's lobby balance, which only the owner can withdraw), the bots' TEL is swept back and the chain-only audit runs.
**Proof:** `npm run adiri:table:play:fork -- --guest` prints `ADIRI table play fork: PASS`: a third browser with a wallet outside the run's key set sits through the normal page flow, plays, leaves and withdraws. A second variant leaves the guest seated and proves the `removeSeat` path. The existing `npm run adiri:table:fork` still passes.
**Constraints:** as the goal above. No check is loosened for the bots. The owner's key is never requested, stored or used.
**Blocked on the owner:** deployment and the relayer's gas need a key the server holds, so the test wallet `0x81b1e90017843C690203DC011B572003bd34beA4` needs test TEL sent to it once (a MetaMask approval).

- [x] First real run on Adiri (2026-12-21, main session ran `npm run adiri:table`): six hands settled on the real chain, then `ADIRI table real: FAIL` on the timeout hand. Cause: Adiri made blocks only when a transaction was waiting and the slice counts timeouts in blocks (PLAN §3.12 "First real run"). Stacks recovered with `npm run adiri:table:rescue -- 2026-12-21T21-05-59-232Z real` (`ADIRI table rescue real: COMPLETE`; test wallet 499.999999999883 TEL after, 500 before).
- [ ] Timeouts in seconds of chain time in the contracts, engine vectors, server and run tooling; `forge test` and the fork runs pass; the test-only chain tick is removed
- [x] First open table with the owner's MetaMask on Adiri (2026-12-21, run `2026-12-21T23-15-00-259Z`): the bots settled 11 hands; the first hand the owner was dealt into froze. The page did not send the owner's seed ("The chain does not show this hand as open", while `openHandOf(1)` on the chain returned that hand), the server then waited for blocks that Adiri did not make, and the run's tick only covered the betting phase. Main session sent three test-only ticks (`adiri/scripts/table-tick.ts`), the hand was voided (reason 1), every seat was paid, the ledger held 0 and the owner's 100 TEL sat in the lobby balance of that run's vault. Result `ADIRI table play real: FAIL` (the void); test wallet back at 499.9999 TEL.
- [x] (2026-12-21: fork `ADIRI table play fork: PASS`; real resumed sessions `2026-12-21T23-48-06-226Z` and `2026-12-22T00-21-34-266Z` both `ADIRI table play real: PASS`, the first with the owner seated and playing from MetaMask) Fixes from that session proved on the fork, then on Adiri: page polls for the open hand before it sends a seed and reads the chain through the public RPC on real chains; stage text per stage; Add TEL default from the table's buy-in range; tick covers every block wait; hand-count watcher; `--resume <runId>` reopens a table on an existing deployment
- [ ] Hand fee: players reimburse the relayer's gas (PLAN §3.12 "Who pays gas"): `handFee` in the table config, debited per dealt-in seat at hand start, claimable only by the table's relayer, refunded on a void; engine, vectors, invariants, audit and the table page updated
- [ ] Real run passes on Adiri after that (`ADIRI table real: PASS`)
- [ ] Lamplight table on live data (`/table/[id]`), checked in a browser against the prototype; `npm run check` and `npm run e2e` pass
- [x] Open-table mode built and proved on the fork with a guest wallet (main session ran `npm run adiri:table:play:fork -- --guest` to PASS four times on 2026-12-21; `--guest-stays` not rerun by the main session)
- [ ] Page checked for MetaMask differences from the test wallet (chain add or switch, log reads, account change)
- [x] OWNER sent 500 test TEL; the owner sat with MetaMask on Adiri and played hands (2026-12-21, session `2026-12-21T23-48-06-226Z`, PASS). The owner's lobby balance of about 300 TEL stays in that deployment's PlayerVault; `npm run adiri:table:play -- --resume 2026-12-21T23-15-00-259Z` reopens the same contracts.
- [x] (2026-12-22: seven review rounds from filmed frames; filmed fork runs PASS with `Layout: 0 problems`; seen live on Adiri in the owner's Chrome with the owner seated) Demo parity of the live table (owner 2026-12-21: animations, last actions, click feedback, layout per `docs/design/reference/table-target-owner-2026-12-21.png`, used as a reference and not as a rebuild): choreography, sound, action tags and log, pending states, pre-actions, showdown hold, server `actions` and `pots` fields, 4 s gap between hands. Reviewed by the main session through filmed frames (`--film`).

- [x] (fixes checked by the main session on 2026-12-22: `npm run check` exit 0 with shared 161, server 149, web 213, adiri 341; e2e 10 passed; filmed fork run PASS with 0 layout problems; real resumed session `2026-12-22T01-28-42-120Z` PASS, 694 transactions re-read) Cold review of the night's work (adversary, 2026-12-22, read-only): verdict "sign off with fixes". Sound: no hole-card, seed or key leak in `actions` and `pots`; the gap never delays a leave or a seed; `pots` sums match; `safeNext` is not an open redirect; money maths is bigint; no forbidden wording; signers refuse any chain but 2017. Findings sent to builders: (1) a halted table loop overwrote its status with idle or running; (2) the resumed-session audit accepted any earlier void, filtered earlier nonce gaps and used a weaker owner check; (3) a failed open-table run swept gas while seats were still occupied; (4) a click was not bound to the turn it was shown for; (5) the gap test and the pots property test proved less than they claimed; (6) a zero-amount pot entry; (7) the read-only reader was a block-list, the session key was overwritten before its authorization confirmed, one unredacted error print, no upper bound on the hand gap. Tick this when each fix is checked by the main session.

- [x] (fixes checked 2026-12-22: check exit 0 with server 150, web 224, adiri 349; fork open-table PASS with guest and with guest-stays; rescue proof PASS with an outside owner; scripted fork run PASS) Second cold review, of the fix pass (adversary, 2026-12-22): verdict "sign off with fixes", no blocker. Sent to builders: a pending session key was deleted when the receipt wait timed out; two tabs shared one pending-key slot; a rescued run could never pass a resumed audit (force-exit void, reason 4) and the owner set could miss earlier bots; `#recover` could overwrite a halt; a clean run could pass with a seat still occupied; a refused click gave no message; the layout check ran only with `--film`; the rescue tool did not free outside owners.
- [x] (proved 2026-12-22: check exit 0 with web 238; e2e 10 passed; `npm run adiri:table:play:fork -- --guest` PASS with `Layout: 0 problems`) Third cold review, of fix pass 2 (adversary, 2026-12-22): verdict "sign off with fixes", no money-safety or key-leak defect. Fixed in the page, unit tests only so far (web 238 pass): a well-formed but invalid stored key no longer breaks the wallet refresh; one in-flight guard for session-key requests; a click or seed answer on a closed socket is no longer reported as sent (a seed answer is retried on reconnect); only a named wallet refusal counts as a failed send; `withCandidateKey` has its own tests. This last pass has not been reviewed cold.
- [x] Real-browser layout check in the open-table run (`Layout: N problems`; a fork run fails on any overlap, squeezed card or cut label). Added after three rounds of layout fixes judged from screenshots kept missing.

### Goal in progress (2026-12-22): continue testing, improve the system, the table UI and speed

Owner: "continue testing where you left off, iterating and improving the system, the UI, and speed", then "my metamask is logged into the web browser, so use that ... do not ask me any questions, get it done." The main session directs; Opus agents review and build.

- [x] (2026-12-22, main session: `npm run check` exit 0 in 37 s with shared 166, server 174, web 277, adiri 406 and `next build` compiled; `npm run e2e` 10 passed) Rerun `npm run check` and `npm run e2e` on revision 2
- [x] (2026-12-22, main session: `ADIRI table rescue proof: PASS` in 39 s; `ADIRI table play fork: PASS` with 6 hands, 132 transactions, 1 outside owner, `Layout: 0 problems`, 187 s) `npm run adiri:table:rescue:proof` and `npm run adiri:table:play:fork -- --guest-stays` on revision 2
- [x] (2026-12-22: all 14 findings fixed by builders; the fixes are covered by the final proofs below) Cold review of the revision 2 server, tooling and page; findings fixed and checked. Review done 2026-12-22 (adversary on Opus, read-only): "sign off with fixes"; no path found that loses, double-pays or strands TEL. Sent to builders:
  - Server: (1) another account's `timeout` makes the server's own revert with `BadPhase` and halts the table; (2) one stale `lastProgress` read halts a healthy table; (3) stopping during recovery sends time-gated calls early; a seat with 0 < stack <= `handFee` counts as ready; a player who submits in time can be folded while the action is simulated; `guardOpen` opens a hand while stopping; graceful stop over stdin so the fee claim at stop really runs.
  - Tooling: (4) a tolerated reverted relayer transaction fails the audit; (5) a void caused by an outside wallet fails a real open-table run; (6) 90 s and 75 s waits against real block gaps of up to 367 s; the audit does not carry stacks from hand to hand; the audit trusts the on-chain fee; only one fee breakage (three added).
  - Page: a pending wallet transaction is called "failed" after 120 s and the earlier-vault Withdraw has no pending lock; a stale "counts blocks" comment in `ActionArea.tsx`.
- [x] (2026-12-22: "Revision 2" paragraph added at PLAN line 327 and nine stale sentences corrected; the main session confirmed the text is in the file. Left for a later pass: PLAN §3.2, §3.5, §3.6 still count production timeouts in blocks, §8 says rake repays the relayer's gas, `TableVault.sol` NatSpec omits the fees) PLAN §3.12 brought up to date with revision 2
- [x] (2026-12-22, measured on real Adiri after the work, in two sessions: 46 s and 49 s from one `openHand` to the next (median; p90 49 s and 52 s) against the 65 s baseline (p90 111 s), 2.5 to 2.7 s from send to receipt, 17 transactions per hand, 13 s from a settle to the next hand's first action. The rest of the time is the chain's: about 17 receipts of about 2.5 s each. Left out on purpose: showing the board when `dealStreet` is sent) Speed: measured per-hand time before and after; improvements built and proved on the fork. Baseline 2026-12-22 (analysis agent, from the block timestamps of 41 real hands, not rerun by the main session): 65 s from one `openHand` to the next (median, p90 111 s), 17 transactions per hand, 15 s from a settle to the next hand's first action, about 3.3 s per server-only step against a block floor of about 2.2 s. Fork: 22.8 s per hand in the open-table run. Planned, in order: receipt poll every 250 ms instead of 2 s; fewer serial RPC calls per step (sign locally, fees in the background, `lastProgress` from the receipt's block); count the hand gap from the settle receipt; send the start burst back to back; sweep and claim inside the gap; then, as its own reviewed change, publish the board when `dealStreet` is sent and queue the next act behind it.
  - Built 2026-12-22 (Opus builders; unit tests rerun by the main session: server 240 passed and 2 skipped): review fixes (a foreign `timeout` and stale reads no longer halt the table, nothing time-gated is sent after stop, graceful stop over stdin bounded at 55 s); speed pass (per-hand timing log line, receipt poll 250 ms with backoff, local signing and 4 RPC calls per act instead of 6 to 9, gap counted from the settle, hand-start transactions and sweep-plus-claim sent as a burst, the turn clock shown to players now follows the contract's deadline). Not yet measured on the real chain.
  - Left out on purpose (2026-12-22): showing the board when `dealStreet` is sent. The builder found that while a stalled deal is pending the hand is in AwaitDeal, where `voidHand` and `forceExit` are allowed after `settleTimeout`, so a player who had seen the cards could void the hand and take the bets back. PLAN §3.12 records it. It is a question for the contract freeze (a longer void timeout for a pending street deal, or none). Bursts are now signed up front and sent one by one, stopping at the first refusal, so no nonce gap is left; at start the relayer waits for an earlier process's pending transactions. Server tests rerun by the main session: 248 passed and 2 skipped.
- [x] (2026-12-22: all 11 fixed, plus three follow-ups in the audit: breakage "e" no longer flaky, the void rule also covers earlier sessions on `--resume`, a relayed act overtaken by the player's own transaction is a listed late act. Suites rerun by the main session after the fixes: server 253 passed and 2 skipped, web 574, adiri 562.) Cold sign-off review of this goal's changes (2026-12-22, adversary on Opus): SIGN OFF WITH FIXES, 11 findings, no path in the server's send code loses or double-pays TEL. Fixed: audit (void after `HandStarted` tolerated with an outsider dealt in; mid-hand `removeSeat` hides an early timeout; duplicate act passes as "late act"; reverted relayer calls tolerated by name only; two balances read at "latest"), server (stop reports clean with a relayed leave unconfirmed), page (wallet exits missing when the page opens with the server down; one failed probe moves reads to the wallet; exits disabled by the player's clock; "unknown" send shown as failed; cancelled withdrawal blocks the same amount).
- [x] (2026-12-22, main session: `Layout: 0 problems` in three fork runs on the final code, measured at 1440x900, 1280x1100 and on two 390x844 touch pages) UI: ranked gaps against the target picture and the prototype; improvements built; fork run `Layout: 0 problems`
  - Built 2026-12-22 (Opus builders; web unit tests rerun by the main session: 497 passed, was 277): one 56 px bar instead of 136 px of chrome, drawer tabs (Cashier, Receipt, Settings, Help), action tags at the seats, winning five lifted and the rest dimmed, pot chips and live side pots, portraits, quiet empty seats, a fixed-height action band with a visible slider thumb, pre-action checkboxes, hotkeys 1-6 / + / - / Enter / M, two-press guards for all-in and for a fold when checking is free, connection card with backoff, smooth turn ring, tick and stereo pan, mute, all-in run-out pacing, per-country flag files, no page-wide 200 ms re-render. Truth fixes: Withdraw is never disabled, deck verdict keyed to its hand, "Leaving" and "Sitting" only after the request was sent, raise percent of the pot, "Bet" versus "Raise to", stale pre-actions cleared, slow wallet transactions shown as pending and not failed.
  - Second round, built 2026-12-22: phone layout of the room (stage gets the larger share, action area 200 px, presets in one row, 52 px action buttons), text of at least 12 px on desktop and 11 px on a phone, amounts in big blinds (setting "Show amounts in big blinds"; signed amounts stay in TEL), receipts and reads through the public RPC, "Won" against "Returned", between-hands summary line, brass focus rings, the page's exits and withdrawals working from a remembered config while the table service is down.
- [x] (2026-12-22, main session, one at a time, all on the final code: `npm run check` exit 0 with shared 166, server 253, web 574, adiri 562 and `next build` compiled; `npm run e2e` 10 passed; `forge test` 159 passed; `ADIRI table-breakages: 14 of 14 caught`; `ADIRI table-chain fork: PASS` 11 hands 228 transactions; `ADIRI table fork: PASS` 12 hands 226 transactions `Layout: 0 problems`; `ADIRI table play fork: PASS` with `--guest --film` 5 hands 121 transactions and with `--guest-stays` 5 hands 105 transactions, both `Layout: 0 problems` and "server stop: clean stop, exit code 0"; `ADIRI table rescue proof: PASS`; `ANVIL=1 npm run test:anvil` 1 passed) Final proofs on the last code: `npm run check`, `npm run e2e`, `forge test`, `adiri:table:breakages`, `adiri:table:chain`, `adiri:table:fork`, `adiri:table:play:fork -- --guest`
- [x] Added by the owner mid-run (2026-12-22): "add to your goal using opus 5.6 agents in parallel to design the leaderboard and lobby of the page". Four Opus builders in parallel: site shell in the Lamplight style (header, globals, the account pages), the lobby at `/` with a public `GET /api/tables`, the leaderboard page with the caller's own rank, and a server recorder that writes each settled table hand into the stats store (until now the leaderboard only showed seeded sample data). Then: check, E2E, screenshots at 1440 and 390 px, fork runs, cold review.
  - Built 2026-12-22. Seen by the main session in Chrome on a live fork table: the lobby lists the table with its seats and pot, and the leaderboard ranks the three players from the hands the recorder wrote. Measured at 1440x900 and 390x844: no sideways scroll on any page.
  - Cold review of the four pieces (2026-12-22): sign off with fixes; no wrong net, no card, seed or address leak, no way for `meta.you` to reach another visitor. Findings: (1) the Postgres pool has no `error` listener, so a dropped idle connection would end the table server (real Postgres only, not PGlite); (2) one hung write stops all later hand recording; (3) a page render waits without limit on an API that never answers; (4) `hasSampleData` scans `hands` without an index; (5) PLAN did not say that a hand whose settle the server could not confirm is not recorded; (6) the lobby read any 404 as "no tables"; (7) "Hands per hour" understates after a restart and "At tables" leaves out chips bet in a hand in play.
  - Also found by the layout builder: the lobby's last column (Sit) can be cut with a 9-seat table or large buy-ins at some widths.
  - All fixed 2026-12-22: (1) `error` listeners on the pool and on a client checked out by `transaction`, a failed rollback closes the connection (`server/src/db/pg.ts`, `test/db/pg.test.ts` drops real sockets on a fake Postgres); (2) connect 5 s, statement 15 s and query 20 s limits on the pool and 30 s per recorder attempt, so a hang becomes a failed attempt that the retries handle; (3) `serverApi` gives up after 4 s (`SERVER_API_TIMEOUT_MS`); (4) migration `002_hands_seed_index.sql`; (5) PLAN §3.11 names the case; (6) only the API's own `NOT_FOUND` answer reads as "no tables"; (7) the column is "Hands, last hour" and "Your money" says chips bet in a hand are not counted until it ends. The lobby turns to cards at 900 px and moves its side column under the list at 1240 px; `web/e2e/site-layout.spec.ts` (new) checks sideways scroll, controls outside the window, 44 px tap areas on a phone and text under 11 px on the lobby (with mocked tables at six widths), the leaderboard, the login page and a profile. A profile's "Net won" keeps up to six decimals under 1 TEL like the leaderboard (it showed a real win as "0.00 TEL").
  - Left open by the fixes: migrations run under the pool's 15 s statement limit and the index is built inside a transaction (fine at today's size, wrong for a large `hands` table); hands are written one at a time, so a hand whose every attempt hangs delays the ones behind it by about 4 minutes.
- [x] (2026-12-22: deployed as run `2026-12-22T16-05-41-701Z`; its third session `2026-12-22T17-40-11-871Z` ended `ADIRI table play real: PASS` with 48 hands in the history, all settled, 775 transactions re-read from the real RPC, `Layout: 0 problems`, clean server stop, median 49 s per hand. Watched in the owner's Chrome; the owner's own MetaMask steps are left to the owner, see below) Revision 2 deployed on real Adiri (`npm run adiri:table:play -- --earlier 2026-12-21T23-15-00-259Z`), played through the owner's Chrome and MetaMask, closed with `ADIRI table play real: PASS`
  - First session 2026-12-22 (run `2026-12-22T16-05-41-701Z`, 25 minutes, bots only; the page was open in the owner's Chrome and showed live play): 32 hands, 32 settled, 0 voided, 567 transactions re-read from the real RPC, audit clean, `Layout: 0 problems`, "server stop: clean stop, exit code 0", leftovers swept back. Speed on the real chain: median 46 s from one `openHand` to the next (p90 49 s; baseline 65 s, p90 111 s), 40 s open to settle, 2.5 s send to receipt, 17 transactions per hand, 13 s from settle to the next hand's first action. Verdict FAIL on one bookkeeping check: the three contract creations were recorded with `to: null` and no contract address ("recorded neither to nor contractAddress"). Fixed in `adiri/src/table/auditFetch.ts` and `browser/finish.ts` with `test/unit/recordCreation.test.ts`; a resumed session on the same contracts must show PASS.
  - Second session 2026-12-22 (`--resume 2026-12-22T16-05-41-701Z`, session `2026-12-22T17-14-01-969Z`, 8 minutes): the bookkeeping check passed (no "verify failed"; 630 transactions), the audit of all 39 hands of the deployment was clean (39 settled, 0 voided), `Layout: 0 problems`, clean server stop, leftovers swept back. Verdict FAIL on the pages: 7 hands with 13 timeouts and 1 action. Cause, a tooling order bug that only a resumed table on revision 2 shows: after the bots sat, the run read the whole deployment history (about 50 s at 10 requests per second) before it started to drive them, the act clock (real seconds since revision 2) ran out for the first bot, and the wait for that late click then held the run's single loop for minutes while every later turn timed out. Fix: read the history before seating, and end the wait at once when the hand is over.
  - Seen in the owner's Chrome on the real chain during that session (signed in as the owner, nothing clicked): the lobby's "Your money" shows the wallet and lobby balances, and the table's cashier shows "Balance in an earlier vault 300.1785 TEL" with its Withdraw button.
  - Product note from that session: a seat that times out stays dealt in and times out again every hand (13 in a row here). A real table needs the seat to sit out after a timeout (PLAN §1 lists sit-out as an event; the slice does not build it).
  - The owner's MetaMask: the Chrome tools can open the page and press "Sign in with your wallet", but MetaMask's own window is outside what they can reach, so signing in, depositing and sitting with the owner's wallet is the owner's step.
- [x] (2026-12-22: built by an Opus builder. "Time out this turn" in the Exits section sends `timeout(handId)` from the player's wallet 18 s after the contract's deadline; the scripted fork run now kills the server in Betting and gets out through the control on every run; no audit rule changed, because the timeout rule never looked at the sender. Proof lines are in `tasks/handoff.md`) Found by the last regression pass (2026-12-22): `npm run adiri:table:fork` failed once at "the force exit button to be enabled" after the server was killed. The page has no control that calls `timeout`, which the contract opens to anyone once a turn's clock has run out, so a player whose table service dies while players are betting has no way out through the page (the start of a hand is now sent as a burst, so a hand killed in Opened can still reach Betting). Build the control in the Exits section, make the scripted run exercise the Betting case every time, and check the audit accepts a player-sent `timeout` after its deadline.
  - Cold review of the control and of the last tooling fixes (2026-12-22): sign off with fixes; no way to take chips, no server halt from a player's `timeout`, no double action in the tooling. Findings: (1) high: on real Adiri a block is made only when a transaction waits, so a wallet's gas estimate for `timeout`, `voidHand` or `forceExit` runs at a stale block time and answers TooEarly however long the player waited; the page sends no explicit gas (the server does); (2) a sped-up or cancelled transaction keeps the button locked for up to 20 minutes; (3) the 18 s grace does not cover the server's own worst-case margin, a fast computer clock removes it, and unknown facts enable the button; (4) the kill scenario can pass without pressing the control; (5) `BadPhase` is worded as "the wallet did not confirm"; (6) the run counts a timeout as the player's action; (7) an outside wallet's first deposit between the early history read and the snapshot is missed. All seven fixed by two Opus builders in parallel (page: fixed gas for `timeout`, `voidHand`, `forceExit`; grace 45 s counted from chain timestamps; press-time re-read; lock release; `BadPhase` wording. Tooling: the test wallet honors a supplied gas limit; a run that never pressed the control is a violation; a timeout is told from the player's own action by the `Acted` event; outside depositors since the early history read are added and the snapshot's block is pinned).
  - Second cold review, of those fixes (2026-12-22): sign off with fixes. The turn-timeout control is sound. Findings: (1) after a reload with the table service dead the page has no `seedTimeout` or `settleTimeout` (they came only from the service), so Void and Force exit are enabled at once, and with fixed gas an early press is mined, reverts and costs a fee; (2) the worst-case `forceExit` (nine seats, all leaving) measures 734,206 gas against the 800,000 limit, the comment said about 600,000, and no test pins it; (3) the turn clock restarts on a reload; (4) a comment about the lock is wrong; (5) a fresh table skips the outside-depositor read. All five fixed by the two builders (Void and Force exit read their timeouts from the contract, count from chain timestamps and re-read at the press; `contracts/test/ExitGas.t.sol` pins the gas; the reload note and the lock comment; the fresh-table read). Proofs on the final code: `npm run check` exit 0 (web 717, adiri 584), `npm run e2e` 26 passed, `forge test` 163 passed, `ADIRI table fork: PASS` with two turns timed out from the page, `ADIRI table play fork: PASS`.
- [x] (2026-12-22: three cold reviews, each "sign off with fixes", every finding fixed; `tasks/handoff.md` has a new first block, CLAUDE.md and PLAN §3.11 and §3.12 are updated. Not reviewed cold: the fixes to the third review and the last tooling fix, which are covered by tests, fork runs and the real PASS) Cold sign-off review of this goal's changes; handoff and CLAUDE.md updated

### Research note (owner, 2026-12-21): TRONbet and its mined ANTE token

Owner: "we need to explore tronbet where people can mine another token 'ante'. research only for now and how it works". Research only; no design or code follows from it until the owner decides.

- [ ] Research how TRONbet's ANTE mining and dividends worked, what became of it (WINk, WIN), the criticism and the legal questions; report to the owner with sources. First pass 2026-12-21 (helper agent, not checked by the main session): confirmed in outline (bet TRX to mine ANTE, 100M cap with 20% to the team, freeze ANTE for TRX dividends, mining ended 20 July 2019, ANTE moved to WIN at the WINk rebrand and Binance Launchpad sale). Not confirmed because the official Medium posts and archive.org were blocked: the TRX-per-ANTE rate and stage schedule, whether losing bets mined, the dividend share, the token standard and mint mechanism, how WINk poker mining was calculated. Second pass 2026-12-21 (helper agent through Wayback copies, reported to the owner, not re-read by the main session): rate 1,000 TRX per ANTE at launch, about 1,920 in Jan 2019 and 2,340 in Mar 2019; win or lose bets mined; TRC-20; frozen ANTE got daily TRX from house profit with a 24 h unfreeze; after the WINk rebrand WIN took the profit share and per-product tokens were mined (DICE, LIVE, and RAKE for poker, earned by wagering and by pots won, not by rake paid). Still open: the stage table, the official profit-share percent, whether ANTE was minted per bet, RAKE's fate, any legal analysis specific to these tokens. Owner (2026-12-21): "ante and wink are two of the games" for this research; ask which others if more are meant.

## Done
- [x] Research: crypto poker platform operations, Telcoin Network facts, on-chain poker fairness designs, OpRail (2026-12-20)
- [x] Plan: `docs/PLAN.md`
- [x] Wireframes: canvas https://claude.ai/artifact/V8cM9ampBHdiKpc4NrA13Q (source in `docs/wireframes/`)
- [x] CLAUDE.md
- [x] Transaction audit: every state-changing event in PLAN §1 has a contract call and a gas payer; added sit-out, deal per street, time bank, timeout, rake sweep, limits, self-exclusion, bond, compliance flags, session renewal, tournament seat moves and rakeback claims (2026-12-20)
- [x] Review blockers closed (2026-12-20): `openHand` seed window (B1), one money-in check plus leave-on-exclusion (B2), EIP-712 envelope with unordered nonces for relayed calls (B3). A second adversary review confirmed all three are closed.

## Phase 0: measure (blocks contract freeze)
- [x] Confirm the mainnet chain ID: 731 per ethereum-lists, the RPC's `eth_chainId` and OpRail (2026-12-20)
- [x] Automate "Add Telcoin Network" (MetaMask) and the legacy-upgrade-plus-bridge flow in `packages/shared`, with verified mainnet presets and read-only live checks (2026-12-20)
- [x] Prove the bridge on real Base contract code: `FORK=1` anvil-fork test runs upgrade, approve, quote and send, and emits OFTSent to EID 30469 (2026-12-20)
- [x] Connect-first wallet flow (EIP-6963 discovery, `eth_requestAccounts`, then switch or add), copied from telpets.xyz after MetaMask refused a switch from an unconnected site with 4100 (2026-12-20)
- [x] Live MetaMask check: the artifact page https://claude.ai/artifact/C948phApvpt1UEW3UJZfHe connected the owner wallet and reported chain 731 (2026-12-20)
- [ ] First real bridge of a small amount (for example 1 TEL from Base) through `bridgeToTelcoin` or the artifact page (blocked: the connected account holds no TEL or gas on any chain as of 2026-12-20), recording fee and arrival time in `docs/benchmarks.md`
- [ ] On Adiri (2017): block time, submit→receipt latency, gas for a transfer and for a contract call, base fee
- [ ] Gas for `act`, `dealStreet` and an on-chain 7-card evaluation, to choose on-chain versus optimistic settle (PLAN §3.4)
- [x] Minimum base fee: the node floors it at `MIN_PROTOCOL_BASE_FEE`. Adiri read 7 wei; mainnet read 4,570,157,498,571 wei per gas (PLAN §9, 2026-12-20)
- [ ] Decide which PLAN §1 "more transactions from the same data" options (per-seat seeds, antes, per-pot payouts) the rake covers
- [ ] Relayer throughput from our own observer node, with one key per table (demand is about 12–22 tx per hand × hands per hour, PLAN §1)
- [ ] Check ERC-4337, EIP-7702 and precompile availability (BN254 for a v2 zk shuffle)
- [ ] Ask the Telcoin Association about gaming policy on the network
- [ ] Ask on-ramp partners (MoonPay, Transak, ChangeNOW) whether they deliver native TEL on Telcoin Network; check whether a DEX is deployed there (PLAN §3.9)
- [ ] Write `docs/benchmarks.md` and decide whether one transaction per action is affordable

## Phase 1: engine
- [ ] Pure TypeScript hold'em engine: dealing, betting rounds, side pots, hand ranking, with property tests

## Phase 2: contracts
- [ ] PlayerVault, TableVault, HandLedger, HandEvaluator, ComplianceRegistry (PLAN §3.1–3.7, §3.9), with Foundry fuzz and invariant tests. Cheat tests must fail: wrong winner, `seq` replay, `leave` blocked by pause, a void that profits the operator, a `dealStreet` post that does not match the deck, a `buyIn` during self-exclusion. Full list in PLAN §7 phase 2.
- [ ] Before freezing the contracts, settle the review's should-fix items (2026-12-20):
  - Seeds: a colluding seat can withhold its seed to flip the deck (charge a forfeited blind and log cancels); the player pays gas for `postSeedDirect` (let anyone submit a signed seed); add `cancelHand` after `seedTimeout` and a Cancelled state; snapshot at `openHand`'s execution; require an unused `seedHash`.
  - Exclusion: define per-player seat and registration caps, and refund excluded entries at tournament start in batches so the start's work stays bounded; state that `requestLeave` pays straight to the wallet during exclusion; `unregister` and its refund are never blocked; rebuys and re-entries go through the money-in check; `until` only extends; `PlayerVault.receive()` reverts.
  - Replay: cap deadlines or add a per-seat counter so an old `sitIn` or `buyIn` cannot run after a newer `sitOut` or `requestLeave`; keep one nonce bitmap in PlayerVault.
  - From the first review: withdrawBond during the challenge window; tournament create, start and cancel; relayer key rotation; table config changes; rake sweep cadence; wireframe mismatches (PLO table, `Rakeback.distribute`, no `dealStreet` in the table's on-chain list); the unverified "tn-mainnet image".
- [ ] Phase 2b: TournamentVault (payouts from bust order) and Rakeback (Merkle distributor)

## Phase 3: server and relayer
- [ ] Table state machine, WSS, nonce manager with several keys, optimistic play and resync; bot soak on Adiri

## Phase 4: web app
- [ ] Onboard, lobby, table, cashier, history; Playwright E2E on Adiri

## Phase 5: compliance and back office
- [x] Read-only operator dashboard (`server/src/admin/`) at telcoinpoker.com/admin behind a password (owner's choice, 2026-12-23; the SSH-only version of the day before is gone)
- [x] Start the `admin` service on the API host (`docs/LAUNCH.md` section 9)
- [x] Dashboard: every registered player with balances, and giving a player chips (`server/src/admin/gifts.ts`, owner's request, 2026-12-23)
- [ ] Turn giving on at the API host: gift key, funding, `ADMIN_GIFT_KEY` (`docs/LAUNCH.md` section 9)
- [ ] Geo-IP, KYC tiers, wallet screening, responsible-gambling limits, admin

## Phase 6: audit and launch
- [ ] External audit, bug bounty, licence, mainnet behind caps
