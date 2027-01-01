# Changelog

Notable changes, newest first. Each date lists what was added, changed, fixed and removed. The live commit of each day is in `tasks/handoff.md`.

## 2027-01-01

### Added

- An optional service of the Compose stack, `hd-live` behind the profile `hd`: public data for the owner's other site, holderdistribution.com, served under `HD_DATA_SITE_ADDRESS`. It is no part of the poker room: it has no key, no volume and no network of the room, and a test holds the compose file to that. Off until it is started by name (`docs/LAUNCH.md` section 9c). Not on the host yet.

## 2026-12-27

### Added

- Scheduled games: the dashboard's Games page sets a time for a table to open, or a one-table tournament. The lobby and the table show a countdown. Telegram posts when a game is planned, one hour before, ten minutes before, at the start, and a tournament's result (pull request 120).
- Tournaments on tables 9 and 10: one fixed stack, no rake, no rebuys, blinds by the clock, one winner. No votes, host actions or bots (pull request 120).
- A chat for the table beside the global chat, with a toggle (migration 011, pull request 119).
- The holder of the admin pass acts at a table at once, without a vote. Everybody sees that a vote started, on what, and how it ended (pull request 119).
- Past hands in the table's menu link to the chain explorer (pull request 119).
- Telegram: a silent update while people play, at most one per 45 minutes and 8 a day; it replaces the one before (pull request 118).
- `launch:recycle-rake`: collected rake pays for new players' free chips.

### Changed

- Rake is 1 % instead of 5 %, on new tables that keep the old tables' numbers. The cap stays two big blinds.
- Phone table: smaller cards, each bet beside its player, no boxes on empty seats, an oval at every height. Chat and menu cover at most about half the screen (pull request 119).
- The landing with the poker table is home for everybody, and asks a signed-in player for nothing (pull request 119).
- The leaderboard started again from zero: real players only, without chips won from bots (migration 010, pull request 119).
- Up to 8 seconds to show or muck (pull request 116).
- Large pots on Telegram: up to 3 an hour, and a pot larger than all others of the day always goes out (pull request 118).
- No control is blue any more; Call is wood with a gold edge.

### Fixed

- Joining from a Telegram link on an iPhone, and "Needs attention" on the wallet of a signed-in player (pull request 117).
- A bubble in the table chat points at the seat of the player who wrote it, also on a sideways phone.

## 2026-12-26

### Added

- Free chips without a network fee: a new player signs one message and the chips are in the lobby balance. Their wallet sends no transaction. This needed new contracts (revision 4); balances left in the earlier ones can be withdrawn in the table page's cashier (pull request 114).
- Sign-in from Chrome on a phone: the site opens MetaMask for the signature and the player stays signed in in Chrome (pull request 114).
- An Invite button at the table that copies a link to that table (pull request 113).
- The phone's menu folds down from the top (pull request 111).
- Telegram posts: the weekly leaderboard, large pots and a daily recap (pull request 110).
- "How a hand is checked" page (`/how-a-hand-is-checked`): what the contract decides, what the operator can and cannot do, and how to check a hand yourself. Linked from the landing, the table banner, About, the FAQ and the header's help menu.
- A bottom tab bar on phones, 520 px and narrower: Tables, Practice, Leaderboard, Account. Hidden on the table and practice pages.
- Watching a table without signing in: "You are watching", one gold "Sign in to play" that signs in at the table, "Other tables", and on an upright phone the last three lines of the hand log. Running tables in the lobby have a "Watch" link.
- Color version C, "Felt and wood": wood page ground, teal felt panels and controls, brass-700 rims, cream text, bright gold for the one main action. The table page's control block and seat plates are felt, a step darker than the table's own felt.
- Felt-line edges for every control and mark without its own text (fields, selects, the pre-action box, toggles, slider track, progress segments, empty-seat marks, icon-only buttons on felt).
- Rules tests: `contrast.test.ts` asserts 3:1 for those edges; `brandRoles.test.ts` reads inline styles and fallback forms; `web/src/lib/table/dealCard.test.ts` covers the card chain.
- Phone leaderboard rows (rank, player, one number; 52 px). The money panel names the network it works on.
- The hand number on the felt, during a hand and during its result.
- `CHANGELOG.md` and `tasks/lessons.md`.
- Telegram bot: answers go to the member's private chat, with a short note in the group and a "More topics" button for people who have not started the bot yet (pull request 106).
- Telegram bot: table alerts. When a player sits down, the group gets the table, the open seats and a "Join" button; at most one per table in 30 minutes, 3 an hour and 12 a day (pull request 106).
- Telegram bot: a welcome that names the person who joined, says what the group is for and gives the website (pull request 106).
- Telegram bot: admin commands `/warn`, `/unwarn`, `/warns`, `/mute`, `/unmute`, `/kick`, `/ban`, `/unban`, `/del` and `/raid`; a check of new and first-time writers against the CAS list of known spammers, with an automatic ban; reports of possible scam texts and look-alike names to the admins; raid mode (pull request 108). The CAS check is off until `TELEGRAM_CAS_KEY` is set.

### Changed

- Buttons that are not the one main action are wood with a gold edge, and links are gold. They were felt and blue, too close to the table and outside the palette (pull request 107).
- The Telegram group's flood limit is 10 messages in 15 seconds; the 11th mutes for 10 minutes.
- The landing has one gold action, "Take a seat"; the other two are secondary.
- The landing, the table banner, About and the FAQ say what the operator can do wherever it controls a seat: it can choose the deck, and it can drop a hand before it settles. The earlier wording ("the operator cannot choose the winner or the deck") overstated the trust the contract gives.
- The upright phone table is redrawn: one top bar and a slim test-network line (about 69 px), an oval that fills the room, a 188 px control block (timer, one preset row, one amount row with the slider, three equal buttons that carry the amount), Cashier and Leave table in the bar, Chat and Menu on the felt.
- The wrong-network notice for a seated player is a strip under the bar, no longer over the player's cards.
- Short screens get a lower, wider oval; seat, bet and pot text has an 11 px floor that does not shrink with the table.
- On phones the chat line above the felt is gone; the Chat button's badge carries new messages.
- The bar's second line shows the stakes during a hand and the table's status otherwise.
- Board cards turn in a chain: each waits for the paint of the card before it. A 250 ms timer takes over in a hidden tab.
- Money and network copy: the money panel names the Adiri testnet and says that the wallet is asked to switch.
- Site colors: the surface, line and text tokens of `web/src/app/globals.css` take color version C. `GROUND_COLOR` in `web/src/lib/site.ts` (the browser bar and the manifest) is the wood ground.
- The brand guide's color section is rewritten for version C and checked sentence by sentence against the code.
- Page-shape budgets for `/about`, `/leaderboard`, `/help`, `/login`, `/terms` were raised by a tenth of a screen to fit the tab bar and one footer link; no word budget was raised.

### Fixed

- A flop could show two cards open in one paint on a slow device.
- Between hands, the bar's second line overlapped the test-network notice (found by the real-hand fork run, not by the browser tests).
- Seat text could fall under 11 px on small phones, and the tests allowed it.
- On a phone the About page scrolled sideways: the whole corrected sentence was one link that did not wrap.
- The lobby offered "Watch" on stopped and halted tables and beside "Return to your seat".
- `main` was red for one unit test after pull request 101 was merged on a failed check: the sentence "bots join when you sit" moved into `Watching.tsx`, and the one-home-per-idea test did not list that file (pull request 102).

### Removed

- The chat ticker on upright phones (replaced by the Chat button's badge).
- The three equally styled home actions.

### Not built

- Limits, a session reminder and take-a-break controls. Nothing in the product would enforce them, and `/terms` says the site has none.

## 2026-12-25

- Design research on poker and gambling sites: round 1, from articles, was rejected by the owner; round 2, from first-hand captures of real pages, replaced it (`docs/design/research/`). Four color versions (`docs/design/canvas/project/Color*.dc.html`).
- Hand history on the account page; the Telegram group and bot; the admin dashboard and pass NFT; the table votes; the eight six-seat tables with house bots and without.
- Deployed commit `bc1ac93` (web, server, admin, bots).
