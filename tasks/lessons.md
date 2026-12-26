# Lessons

Corrections and non-obvious decisions, each with the rule it leaves behind. When a lesson repeats, make it a test or a check (harness rule 6), not only a note here.

## Process

### L1. Read a check's result in its own step, then merge in a later command (2026-12-26)

Pull request 101 was merged while its check had failed on one unit test. The merge ran in the same command as the read of the check, so the failure was not seen. Nothing was deployed in between.

**Rule:** a merge command never runs in the same step as the read of a check. Read the result (`gh pr checks <n>` must show `SUCCESS`), then merge in a separate step.

### L2. Run the whole web unit suite after the last edit of a batch (2026-12-26)

The folders a batch touched passed; a test in `src/copyHomes.test.ts` outside them did not.

**Rule:** after the last edit of a batch, run `npx vitest run` in `web/`, not only the folders that changed.

### L3. Moving a sentence to a new file means updating the one-home-per-idea test (2026-12-26)

The sentence "bots join when you sit" moved from `TablePage.tsx` into `Watching.tsx`. `web/src/copyHomes.test.ts` lists where each idea may be said.

**Rule:** when a sentence moves, change its home list in `copyHomes.test.ts` in the same change.

### L4. Builders' hand-backs are claims, not results (2026-12-26)

A builder reported a "whitespace fix" that left a typo, so the typecheck broke, and reported the earlier green run as current. Another builder edited with a shell script, against the rule.

**Rule:** after every hand-back, rerun the typecheck and the affected tests yourself before relaying a claim. Builders edit with Edit and Write only.

### L5. Run one heavy job at a time in a working copy (2026-12-26)

A full `npm run check` was stopped by the system for low memory while another run was active.

**Rule:** only the main session runs `npm run check`, `npm run e2e` and the fork runs, one at a time, and only while no writer is active there.

## Product

### L6. Real hands show overlaps that the test fixture does not (2026-12-26)

The top bar's second line overlapped the test-network notice between hands on a seated phone. The browser tests use a fixture and passed. The fork run with real hands found it.

**Rule:** after any change to the table layout, run `npm run adiri:table:play:fork -- --guest` and read its `Layout:` line, not only the browser specs.

### L7. Status and numbers can disappear without a test noticing (2026-12-26)

On upright phones the table status ("Table closed", "Waiting for players") and the hand number were hidden by a change that shortened the bar. Tests passed, because they did not assert those texts.

**Rule:** a layout change asserts that every status text and the hand number are visible on each phone size it touches.

### L8. Trust sentences state the limit as the contract has it (2026-12-26)

Early wording said the operator "cannot choose the winner or the deck". A seat the operator controls, house bot or not, can pick its seed last and choose the deck. A later shortening tied that limit to bot tables only, and a reviewer had to catch it.

**Rule:** say "wherever the operator controls a seat". Read the contract source before stating what it does (`contracts/src/HandLedger.sol`, `web/src/lib/table/verifyDeck.ts`). The limit is recorded in `docs/PLAN.md` §3.5.

### L9. `requestAnimationFrame` does not fire in a hidden tab (2026-12-26)

The card chain waited for a paint before each card. In a hidden tab no paint happens, so a returning player could see the result before the board turned.

**Rule:** any sequence that waits for a paint needs a timer fallback (here 250 ms), and a test covers the case with no paint.

### L10. A timer can open two cards at once on a slow device (2026-12-26)

Independent timers 160 ms apart opened two board cards in one paint when a frame stalled. The flop test failed under load.

**Rule:** sequenced reveals chain on the previous step, never on independent timers.

### L11. `/login` does not return to a table (2026-12-26)

`/login` ignores any return address and lands the player in the lobby, which loses the table the visitor was watching.

**Rule:** "Sign in to play" at a table signs in at the table. Do not send a visitor to `/login` from a table.

## Design

### L12. The brass rim is under 3:1 on felt (2026-12-26)

The brass-700 rim `#8f6a26` is about 2.5:1 against the panel felts, below the 3:1 a control's edge needs. Text fields, checkboxes and the slider track had only the rim as their edge.

**Rule:** a control or mark without its own text takes the felt line (`--felt-line`, 4.5:1 on the panel felt). A labelled button keeps the brass rim, by the owner's choice of the picture. `contrast.test.ts` asserts the 3:1 edges it lists.

### L13. A brand guide claim is a test or it is removed (2026-12-26)

Three reviews of the rewritten color section each found false sentences: a border called "never a control's edge" that controls used; a count of bright-brass outlines that was one short; a contrast test described as covering edges it did not.

**Rule:** every factual sentence in `docs/design/brand/README.md` is either asserted by a test or re-checked against the code when the colors change. Describe only what the code does.

### L14. Compare with the picture the owner chose (2026-12-26)

Tests passed while the phone table's seated view differed from the target picture: the top area was too tall and the wrong-network card covered the player's cards.

**Rule:** after a visual change, look at the rendered screens (`TABLE_SHOTS`, Playwright screenshots) against the approved picture before calling it done.

## Repo

### L15. Keep the status in `README.md` and `CHANGELOG.md` current on every live change (2026-12-26)

The README status was dated 2026-12-23 while three batches had shipped.

**Rule:** each deploy updates the README status section, the changelog entry for the day and `tasks/handoff.md`, in the same pull request or in a records pull request right after it.

## Telegram bot

### L16. A text pattern may report a person, never punish them (2026-12-26)

The first scam filter deleted messages and gave warnings. The review showed that it removed honest warnings about scams and missed real ones.

**Rule:** a guess from the words of a message goes to the admins as a report. The bot acts by itself only on a countable fact: a flood, a link that is not allowed, or a listing by CAS.

### L17. An admin command that could mean two people does nothing (2026-12-26)

`/ban @otto`, sent as a reply to another member, would have banned the member replied to. Three reviews each found a further form of this.

**Rule:** before a ban, kick, mute or warning, every person the command points at (the reply, an @username, a mention, an ID anywhere in the text) must be the same one. Look at the person's status first: restricting a banned person may lift the ban.
