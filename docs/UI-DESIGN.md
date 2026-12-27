# TelcoinPoker: UI and UX design

Status on 2026-12-20: design, with a hi-fi canvas and a playable table prototype. No production UI code follows this spec yet. The login goal in `web/` still uses the wireframe styling and moves to this system later.

- Canvas source: `docs/design/canvas/project/` (artboards `*.dc.html`, shared styles `tp.css`, index `canvas.json`). Live canvas: https://claude.ai/artifact/1KCpeHcDEiSUryMoLbYjvx
- Prototype: `docs/design/prototype/` (run `node docs/design/serve.mjs`, then open the printed address). Live page: https://claude.ai/artifact/KYDq1tRpSeXLtjfCVSGxL9
- Research behind every decision: `reports/Crypto poker room web UI design.md` and the notes in `research_notes/Crypto poker room web UI design/`.
- Architecture and contract calls: `docs/PLAN.md`. This spec changes no contract. A feature that needs one is listed in section 12 and section 16 as a proposal.

## 1. What the player should feel

Six goals. Every screen is judged against them, in this order when they conflict.

1. **You are at a table with people.** Opponents have a face, a flag, a tempo and a history with you. The table is a place with light and weight, not a form.
2. **The table is always legible.** Cards, names, stacks and whose turn it is can be read at a glance on one table and on nine. No decoration may shrink or cover them.
3. **The player is in control.** Every effect has a switch. Settings never reset. No pop-up appears that the player cannot turn off for good.
4. **Every action leaves a mark on chain, quietly.** The chain is present as a small seal on each action and a receipt after each hand. It never blocks play and never asks for a wallet pop-up during a hand.
5. **Honest about trust.** The UI says what the contract enforces and what it does not. It never claims more than the design gives.
6. **Money out is always one step away.** Leave table and Withdraw are enabled in every state the app can be in.

## 2. What the research says, and what we do about it

| Finding | Source note | Design response |
|---|---|---|
| The loudest 2026 complaints were redesigns that shrank cards, names and labels (GGPoker, April 2026) and small buttons with fold next to exit (PokerStars on FanDuel). | `player_forum_voice.md` | Card size and UI scale are settings from day one. Leave table sits in the top bar, far from the action buttons, and asks once. |
| Players ask for at least five custom bet buttons. Most rooms give three, and players buy third-party tools to get more. | `player_forum_voice.md` | Six presets per street, each editable, plus slider, nudge keys and a typed amount. |
| CoinPoker's March 2026 client was called a clone with visual overload. It removed hand-history export and drew complaints across at least five threads. | `player_forum_voice.md`, `crypto_native_rooms.md` | An original, quiet look. A built-in replayer and one-click export of every hand. |
| "Childish" decoration (card peeling, emoji everywhere, throwables) is the most repeated style complaint. Clean layouts get the praise. | `player_forum_voice.md`, `mainstream_benchmarks.md` | Social features are small, rate-limited and off in Focus mode. Throwables are not in v1. Card squeeze is optional and off by default. |
| Operators publish no animation timings. Players ask for speed settings, and PokerStars shipped a single-frame "Mercury Lite" theme for multi-tabling. | `animation_and_tech.md` | Four motion modes (Off, Fast, Normal, Cinematic) with an automatic drop when several tables are open. Our timings in section 6 are starting values to tune in play tests. |
| Every project that put each action on chain and made the player sign it was called too slow. The closest working pattern uses a browser session key. | `web3_onchain_poker.md` | The session key signs table actions with no pop-up (PLAN §3.2). The UI is optimistic and shows chain progress as a seal, never as a spinner over the table. |
| No competitor ships a "verify this hand" screen inside the client. BCPoker lists hands in a fairness panel and Stake shows seeds for its own games. | `web3_onchain_poker.md`, `crypto_cashier_trust_ux.md`, `visual_references_library.md` | A hand receipt after every hand with a working Verify step that rebuilds the deck in the browser. |
| Crypto players praise fast payouts and complain about withdrawals held in review with no time shown. | `crypto_cashier_trust_ux.md`, `player_rated_features.md` | Withdraw is one wallet transaction to the owner's own wallet with no review step. The cashier shows each transaction's chain status. |
| Built-in stats are now standard (888poker 2025, GGPoker, PokerStars on FanDuel, CoinPoker 2026). | `mainstream_benchmarks.md` | A free built-in HUD and notes. Every hand is public on chain, so the room gives everyone the same stats. |
| Crypto rooms look alike: dark flat chrome with one saturated accent. Mainstream rooms use heavy per-format skins and gold "WIN" banners. | `visual_references_library.md`, `visual_assets.md` | One art direction that is neither: a lamp-lit private card room (section 3). |

## 3. Art direction: Lamplight

**The idea.** A private card room at night with one lamp over the felt. Realism lives on the table: felt weave, a leather and walnut rail, chips with weight, large cards. Everything around the table is flat, quiet and dark, so the table is the only bright thing on screen. The single memorable device is the brass inlay in the rail, which carries a pulse of light when the chain confirms a hand.

**What it avoids, by name.** Neon rims and glow. Gold "WIN" banners. Per-format cartoon skins. Glossy 3D badges. Pill-shaped filter clusters. Purple gradients. Emoji as interface glyphs.

### 3.1 Colour

The values of the app live in `web/src/app/globals.css` as custom properties ("Felt and wood"; `docs/design/brand/README.md`, "Color", has the rules). The table below is the summary.

| Role | Token | Value | Use |
|---|---|---|---|
| Room | `--ink-900` | `#18100c` | App background: wood, with a faint grain |
| Footer | `--ink-950` | `#100b09` | Footer ground |
| Bars | `--wood-800` | `#251a15` | Header, table top bar, tab bar |
| Well | `--ink-850` | `#08262c` | Inputs, seat plates, Fold |
| Panel | `--ink-800` | `#0d3239` | Cards, drawers, tables of data, the action area |
| Marked row | `--ink-750` | `#0f3a42` | Hovered and marked rows |
| Button | `--wood-600` / `--wood-500` | `#3d2c22` / `#4d382b` | An ordinary button, at rest and hovered, with a `--brass-500` edge |
| Raised | `--ink-700` | `#103e46` | Toasts and pop-ups |
| Hover | `--ink-600` | `#12454d` | Tags and tracks |
| Line | `--line` | `#1f5a62` | Dividers inside felt |
| Rim | `--line-strong` (`--brass-700`) | `#8f6a26` | Borders of panels and tags, and of the table's icon buttons outside its action area and drawer |
| Felt line | `--felt-line` | `#5f9ea4` | Borders of form fields, checkboxes, switches, slider tracks, buttons with no fill, the action controls and presets in the action area, the icon buttons of the action area and the drawer, and portraits |
| Text | `--text` | `#f3ead7` | Primary text |
| Text 2 | `--text-2` | `#d6cbb4` | Secondary text |
| Text 3 | `--text-3` | `#bcb39f` | Labels |
| Brass | `--brass-500` | `#e9b44c` | The one warm accent: the pot, the primary action (bet and raise), the seat whose turn it is, the edge of an ordinary button, and (as `--brass-300`) text links |
| TEL blue | `--tel-600` / `--tel-400` | `#1c76b8` / `#4cc2ff` | Marks of what is on chain and the "Call" mark at a seat. Never a control (a design decision of 2026-12-26 that the owner has not ruled on; the owner asked only that links are not blue) or a text link |
| Final | `--mint-400` | `#5bd6a0` | A transaction that is final, success |
| Warning | `--amber-400` | `#f2c14e` | Needs attention |
| Danger | `--coral-400` | `#ff7a6b` | Errors, the last five seconds of the clock, all-in tags |

Brass and TEL blue are the only two accents. They differ in lightness as well as hue, so the pair survives red-green colour blindness. No meaning rests on colour alone: action tags carry a word, seals change shape and suits have shapes.

**Felt themes** (a player setting): Adiri teal (default, `#17636c`), Classic green (`#1c6b45`), Night blue (`#1f4687`), Wine (`#6b2433`), Slate (`#333d44`). The rail stays dark walnut and leather in every theme.

### 3.2 Type

One family, Archivo (SIL Open Font License, served by Google Fonts), used at three widths.

| Style | Width | Weight | Size | Use |
|---|---|---|---|---|
| Display | 118% | 800 | 44 | Brand moments, page titles on marketing surfaces |
| H1 | 112% | 750 | 30 | Screen titles |
| H2 | 108% | 700 | 21 | Section titles |
| Body | 100% | 400 | 15 | Copy |
| Small | 100% | 400 | 13 | Help text |
| Label | 100% | 600 | 12, upper case, +0.04em | Column heads, field labels |
| Number | 88% | 700 to 800 | varies | Stacks, pots, bets, balances, card indices |

Numbers always use tabular lining figures, so a stack that changes does not shift its neighbours. The narrow cut lets a nine-seat table carry full stack values at a readable size.

### 3.3 Shape, depth, icons

- Corner radius: 6 (tags), 10 (buttons, inputs), 14 (panels), 20 (sheets). Segmented controls are squared. Nothing is a full pill except the table itself.
- Depth is used on the table (chips and cards cast real shadows) and for sheets that sit above it. Panels on pages are flat with a one-pixel line.
- Touch targets are at least 44 px, and the three action buttons are 64 px tall on desktop and 56 px on a phone.
- Icons: Lucide (ISC licence), 1.75 px stroke, drawn inline as SVG. Suits are our own SVG paths, never font glyphs, so they look the same on every system.
- Country flags are SVG from `country-flag-icons` (the login goal's decision), never emoji.

### 3.4 Cards

- Face: warm white, a large index in the top-left corner (rank over a small suit) and one large suit in the lower right. No court-card paintings: at table sizes the index is what players read.
- Four-colour deck by default: spades near-black, hearts red, diamonds blue, clubs green. A two-colour deck is a setting. Deck variants (index size, suit palette) are a setting, because ACR is praised for the depth of its four-colour options.
- Sizes: S 40, M 56, L 68, XL 86 px wide. The hero's hole cards are 104 px in Seat view. The size is a setting and never changes on its own when the layout changes.
- Back: teal with a brass lattice and a cream border. A custom back is a later cosmetic.
- Dimmed (folded or not in the winning five): brightness 50%. Winning five: lifted 8 px with a brass outline.

### 3.5 Chips

Chips are a visual shorthand. The number beside them is the truth. Denominations by colour: 1 cream, 5 red, 25 green, 100 charcoal, 500 violet, 1,000 brass, 5,000 TEL blue. A bet is drawn as one stack of at most five chips, chosen from the largest denominations that fit, with the amount in a dark label next to it.

Amounts show in TEL with thousands separators, or in big blinds when the player turns on "Show in BB". Table amounts show at most two decimals. The cashier and every receipt show the exact 18-decimal value on request.

### 3.6 Avatars

v1 ships a set of 24 original preset portraits (simple, drawn, no brand lettering) and a monogram fallback on a coloured disc. Uploads and NFT avatars come later because they need moderation. A seat shows the avatar, the SVG flag, the username and nothing else by default.

## 4. Screen inventory

Every row is one artboard in the canvas. Sizes are CSS pixels.

| Id | Artboard | Size | Shows |
|---|---|---|---|
| foundations | `Foundations.dc.html` | 1440×1500 | Colour, type, buttons, cards in four suits and four sizes, chips, seat states, seals, felt themes |
| table-turn | `Main.dc.html` | 1440×900 | Table, Seat view, six seats, the hero to act: action bar, six presets, slider, pre-actions for the next seat, the hand ledger drawer |
| table-showdown | `TableShowdown.dc.html` | 1440×900 | All-in on the turn: lamp dimmed, hands face up, win percentages, river still to come |
| table-win | `TableWin.dc.html` | 1440×900 | The pot pushed to the winner, winning five lifted, hand receipt with Verify and the rabbit-hunt cards |
| table-classic | `TableClassic.dc.html` | 1440×900 | Classic (flat) view, nine seats, built-in HUD line and note colours on every seat, amounts in big blinds |
| table-buyin | `TableBuyIn.dc.html` | 1440×900 | Empty seat chosen: buy-in sheet over the table, from the lobby balance, with Add TEL inline when short |
| table-chain | `TableChain.dc.html` | 1440×900 | Four chain states side by side: relayer slow with direct send, resync pause, voided hand with bond share, force exit |
| table-multi | `TableMulti.dc.html` | 1440×900 | Four tables tiled, one needing action, the global bar with "Sit out all tables" |
| lobby-desktop | `Lobby.dc.html` | 1440×1280 | Cash games list with filters, a table preview, the lobby balance, rakeback progress |
| tournaments | `Tournaments.dc.html` | 1440×1220 | Tournament and Sit and Go list, one detail panel with payouts and blind levels |
| cashier | `Cashier.dc.html` | 1440×1720 | Three balances (wallet, lobby, at tables), Add TEL, Withdraw, Buy TEL, session key, activity with chain status |
| get-tel | `GetTel.dc.html` | 1440×1220 | The guided route from another chain: buy, upgrade, bridge, arrive, deposit |
| onboard | `Onboard.dc.html` | 1440×1200 | Connect wallet, add the network, sign in, age and terms, username and country |
| limits | `Limits.dc.html` | 1440×1380 | Deposit and buy-in limits, session reminder, cool-off, self-exclusion, verification tier |
| blocked | `Blocked.dc.html` | 1440×1040 | Three states where money in is off and money out stays on: blocked region, self-excluded, room paused |
| hand-history | `HandHistory.dc.html` | 1440×2240 | Hand list, replayer, per-action transactions, Verify, export |
| profile | `Profile.dc.html` | 1440×1400 | A player's public profile: stats, your head-to-head record and results graph against them, your private note |
| leaderboard | `Leaderboard.dc.html` | 1440×860 | Leaderboards for 7 days, 30 days and all time |
| settings | `Settings.dc.html` | 1440×2780 | Table view, felt, deck, card size, bet presets per street, motion, sound, hotkeys, pop-ups |
| trust | `Trust.dc.html` | 1440×1880 | "How this room is secured": what the contract enforces, what the operator can see, how to check a hand |
| motion | `Motion.dc.html` | 1440×1300 | Storyboards with timings: deal, bet, street, all-in run-out, pot push, chain seal |
| table-phone | `PhoneTable.dc.html` | 390×844 | Portrait table, the hero to act, one-thumb action area |
| table-phone-win | `PhoneTableWin.dc.html` | 390×844 | Portrait showdown result with the hand receipt sheet |
| lobby-phone | `PhoneLobby.dc.html` | 390×844 | Lobby on a phone |
| cashier-phone | `PhoneCashier.dc.html` | 390×844 | Cashier on a phone |
| site-map | `SiteMap.dc.html` | 1760×1000 | Site structure: the pages, the header and footer links, what each page shows and what it folds |
| home-out | `HomeOut.dc.html` | 1760×1660 | Home, signed out: hero, facts row, lobby. The page is 1440 wide, with notes beside it |
| home-out-phone | `PhoneHomeOut.dc.html` | 710×2000 | The same on a phone. The page is 390 wide, with notes beside it |
| home-in | `HomeIn.dc.html` | 1760×1240 | Home, signed in with chips: lobby first, money panel beside it |
| help | `Help.dc.html` | 1760×2280 | Help page: setup check, the questions in three groups, one answer open |
| help-phone | `PhoneHelp.dc.html` | 710×2100 | Help page on a phone |
| header-states | `HeaderStates.dc.html` | 1760×1060 | Header with the Help menu and the account menu open, desktop and phone |
| page-folds | `Folds.dc.html` | 1760×1820 | The folds of sign-in, leaderboard, statistics and the table drawer, closed and open |

The back office is out of scope here. Its wireframe stays in `docs/wireframes/`.

## 5. The table

### 5.1 Four views

| View | When | What changes |
|---|---|---|
| **Seat view** (default) | One table on a desktop | The table plane tilts 24° away from the hero. Far seats are 8% smaller. The hero's cards are large and close. Seats, cards and text stay flat on screen, so nothing is blurred by the tilt. |
| **Classic view** | The player's choice, and the default for nine seats | Flat oval seen from above. Denser. All seats the same size. |
| **Tile view** | Two or more tables open | Classic view scaled to the tile. Chat, ledger drawer and felt mark are hidden. Card size and name size keep the player's setting until the tile is under 480 px wide, then step down one size and no further. |
| **Portrait view** | Phones | A tall oval, the same shape at every height (a browser's bars only change its size). The hero sits at the bottom centre, with small cards by default. Each bet stands by its own plate, at least 1.5 times as far from every other. The action area is the bottom 166 px, inside one thumb's reach. |

The hero always sits at the bottom centre. The table is rotated for each player.

### 5.2 Geometry

Positions are the centre of each seat, in percent of the stage (the area between the top bar and the action bar). They are starting values, checked on the canvas.

| Seats | View | Positions (x, y) starting from the hero and going clockwise |
|---|---|---|
| 6 | Seat view | (50, 88) (11, 63) (22, 20) (50, 9) (78, 20) (89, 63) |
| 9 | Classic view | (50, 90) (22, 84) (6, 58) (10, 26) (32, 8) (68, 8) (90, 26) (94, 58) (78, 84) |
| 2 | Seat view | (50, 88) (50, 9) |
| 6 | Portrait view | (50, 91) (9, 62) (9, 30) (50, 7) (91, 30) (91, 62) |

Fixed places on the felt: the pot total at (50, 27), the board at (50, 44), each seat's bet on the line from the seat to the centre at 62% of the way, the dealer button beside the seat on the rail side.

### 5.3 The seat

A seat is an avatar with a timer ring, and a plate with the name and the stack.

| State | How it reads |
|---|---|
| Waiting | Avatar, plate, two card backs in front of the seat |
| To act | Brass ring that drains clockwise, brass plate border, a soft pulse. The ring turns coral for the last five seconds. |
| Acted | A tag above the plate with a word and a seal: `RAISE 400`, `CALL 400`, `CHECK`, `FOLD`, `ALL-IN` |
| Folded | The whole seat at 45% opacity, cards gone |
| All-in | Coral `ALL-IN` tag, cards face up once no more betting is possible |
| Winner | Plate turns warm, stack counts up in brass |
| Sitting out | Plate reads "Sitting out", avatar greyed |
| Leaving | Plate reads "Leaving after this hand" |
| Away (connection lost) | A small broken-link icon and "Away"; the clock keeps running, as PLAN §3.2 requires |
| Empty | One solid wood tile with the gold edge: "Sit here" and the minimum buy-in. For someone who cannot sit, a small quiet dot. The board's empty places are bare felt. |

Optional lines the player can turn on: the HUD line under the plate (`VPIP 24 · PFR 18 · 3B 7 · 212 hands`), a note colour square beside the name, the stack in big blinds.

### 5.4 The action bar

Three buttons in fixed places that never move or resize: **Fold** on the left (quiet grey), **Check** or **Call** in the middle (an ordinary button, with the amount), **Bet** or **Raise** on the right (brass, with the amount it raises to).

Above them is the sizing row:
- Six preset buttons. Before the flop the defaults are 2.2×, 2.5×, 3×, 4×, Pot, All-in. After the flop they are 25%, 33%, 50%, 75%, Pot, All-in. Every preset is editable in Settings, per street, and stays as set.
- A slider with a large thumb, stepped in small blinds, with a typed amount beside it and plus and minus nudges of one big blind.
- The raise button always shows the total it raises to and the percentage of the pot.

**Pre-actions** appear in a separate row with a checkbox look while it is not the hero's turn: Fold, Check or fold, Check, Call [amount], Call any. A pre-action is cancelled when the amount it named changes. Nothing is signed until the turn arrives.

**Misclick protection**, each a setting that is on by default:
- Fold when a check is free asks "Check instead?" in place, with no modal: the check button takes those words and the fold button reads "Fold anyway".
- All-in, however the amount was set, needs a second press within 3 s. After the first press the button reads "Confirm all-in"; when the time runs out it goes back to its normal words and nothing is sent.
- The buttons become active 150 ms after they appear and never appear under a moving cursor: their places are reserved from the start of the hand.
- Leave table, Sit out and settings are in the top bar. Nothing destructive is within 120 px of an action button.

**Hotkeys**, all editable: F fold, C check or call, R focus the raise amount, 1 to 6 the presets, plus and minus nudge, Enter confirm, T time bank, B toggle big blinds, M mute, Space tick or clear the highlighted pre-action. Sit out has no hotkey, so it cannot be hit by accident. A hotkey never fires while a text field has focus. The all-in confirm is a second press within 3 s, the same with mouse, touch and keyboard; a held key does not count as the second press.

### 5.5 The clock

The ring drains around the avatar of the seat to act and as a bar on the top edge of the hero's action bar. When the base time ends, the time bank starts on its own (one `useTimeBank` call signed by the session key) and the ring shows the bank in a second colour with the seconds left. At five seconds the ring turns coral and a tick sounds each second. No animation ever covers or pauses the clock. The length of the clock in seconds is set per table from block counts measured in phase 0; the canvas shows `[CLOCK]` where a number would be.

### 5.6 The top bar and drawers

Top bar, left to right: back to lobby, table name, game and stakes, hand number. Then on the right: session key time left, lobby balance, a Cashier button (this slice has no top-up at the table), a mute button, Sit out (a menu: next hand, next big blind, all tables; not in this slice), settings, and Leave table, separated from the rest.

- **Table drawer** (right on a wide window; on a narrow one a sheet that unfolds downwards into the room's place, under the top bar and the vote bar and above the action area, or left of it on a phone on its side, so Leave table and the action controls stay uncovered; a notice of the room, such as a halted table, stands at the sheet's bottom edge). The one sheet holds either the menu or the chat, never both. The **Chat** button opens the chat alone (title, the Table and Global switch, the field, Close); the menu button opens the menu, which has no chat. Opening one trades it for the other, and a draft is kept. On an upright phone the sheet ends at 55 % of the screen and is not a dialog: the table under it stays live and undimmed, a tap on bare felt or Escape closes it, its head holds the button that leads to the other (it lies over the felt's own two), while a hand is on its lower edge is a 36 px strip with no control (the pot, the board's cards small, and whose turn it is, always, with the newest action before it from 393 px wide; a long name is cut with an ellipsis), the sheet ends above the viewer's own cards where 55 % would cover their rank and suit, and on the player's turn with the keyboard up a bar "Your turn · N s" stands over the field. The controls ignore taps for the first 300 ms of a turn that begins under it. The invite panel behaves the same way there, and the key, balance, sound and "How this table works" row is in Settings and Help (a key about to end also shows at the sheet's top). The menu has five tabs. **Cashier**: balances, Add TEL, Withdraw and the session key. **Receipt**: the last hand's receipt with Verify deck; then the hands on the chain (2026-12-26, at the owner's request): the running hand's transactions as they come, and each past hand seen while the page is open with one "View on explorer" link to its settle transaction and the others folded under "Other transactions" (a hand older than the last 5,000 blocks gets no link; a settlement not yet readable is asked for again four times with growing pauses, one hand at a time and only while the tab is open); and the player's own wallet transactions. **Votes**: raise the blinds, add a bot or remove one (hidden when the server has no votes). **Settings**: the table's display and sound settings. **Help**: the exits (leave from the wallet, void a stalled hand, force exit) for a seated player, the trust facts, and one quiet line "Adiri testnet. Test TEL has no value." (the top bar carries no testnet notice since 2026-12-26, so the room goes to the table).

- **Votes** (PLAN §3.12). A right-click on a bot's seat opens a menu with one entry, "Vote to remove <name>"; the Votes tab does the same for keyboards and phones. A right-click on an empty seat offers "Vote to add a bot here". The tab's "Add a bot" section has "Vote to add a bot"; at a players-only table it says "This table is for players only." and has no button, and a server without the vote gets no section. A seat kept for a voted bot reads "Kept for a bot" and offers no sitting. A running vote is a bar in a row of its own above the table, so it never covers a card or a control: who asks for what, the count ("1 of 2 needed"), the seconds left, and Yes and No (44 px) for a player who has not voted; with the drawer open over the table it stands in the drawer's notice slot (an upright phone's sheet leaves the table in view, so there the bar stays above the table and the sheet starts under it). While the player's voice is wanted, the Menu button and the Votes tab carry a dot. The result stays 5 seconds. The Votes tab says at its top why a button cannot be used ("Take a seat to vote." with a button that closes the drawer to the seats, "Another vote is running.", "Wait 40 s before the next vote."), and a spectator sees no vote buttons. A pressed button reads "Starting…" until the vote's card stands at the top, or the refusal does. A host (admin pass) sees "Remove", "Add a bot", "Double the blinds", "Halve the blinds" and "Back to the start level" instead, acting at once; a change of blinds needs a second tap while other people are seated, and everybody reads what the host did. While a hand interrupted by a restart is voided, the action area says so and counts down.

- **Player chat** (built 2026-12-22, always in view since 2026-12-23): one room for the whole site. The newest message never leaves the screen. On the wide stage a panel in the felt's bottom-left corner, across from "This hand", shows the last four messages (`chatDockBox`; up to six seats), and a visitor's sign-in request moved from that corner into the action band. On the narrow stage one line stands between the bar and the felt, away from the action buttons. In the lobby a bar stays at the bottom edge and opens the whole chat over the page. A red badge with a white count, as on a phone's home screen, sits on each of these and on the bar's chat button. It counts messages of others since this browser last read the chat, on any page, also while the browser tab is in the background; opening the chat clears it, and so does the pointer over the felt's panel. PLAN §3.11 has the rules. A seated player's message also pops up as a bubble at their portrait: up to three lines and 80 characters, a longer text ending in "..." at a word, for six seconds and up to about four more for a long one (`bubblePlace`, `speechPreview`, `speechMs`). On a phone it takes the first free place near the seat that leaves the viewer's cards, the pot, the board, the corner buttons, the bets and every other seat's name and stack free, narrower or two lines where three wide ones have none, with a tail toward its own seat. Where a newer bubble would lie on an older one, the older one goes. In the phone's cashier the deposit button is gold, not blue. A bubble that would cover the cards its seat has just shown stays away (`bubbleOverRevealed`; the phone's side seats). Pressing any of these opens the chat in the drawer. The next line is the later design for talk at one table.
- **Chat and reactions** (left, collapsed to one line): table talk in speech bubbles from the seat, six quick phrases ("nh", "gg", "ty", "wp", "gl", "ul"), and five small drawn reactions. One reaction per player every ten seconds. Mute one player or everyone. Focus mode hides all of it. Built (2026-12-26): the full chat at a table has the tabs "Table" (written by the seated players) and "Global" (the whole site), a segmented control, 44 px on touch, arrow keys; the lobby has Global only.
- **Hand ledger** (right, collapsed to the last three lines): every transaction of this hand with its seal and a Telscan link. Collapsed by default on tables after the first.
- **Players** (inside the chat drawer): the seats, the rail (spectators) and the waitlist.

### 5.7 Presence: what makes it feel like a table

- **People, not seats.** A portrait, a flag and a name on every seat. Tapping a seat opens a small card: the HUD stats, your notes, and **head to head** ("You and Mika: 132 hands, you are up 4,200 TEL"), computed from hand history.
- **Tempo is visible.** Everyone sees the ring drain on the seat to act. A snap call and a long tank look different, as they do live. In the prototype each simulated opponent keeps a rhythm of their own, so the table reads as five different people.
- **Cards have owners.** Two card backs lie in front of every live seat and slide to the muck on a fold. The hero's cards sit in the hero's hand, large, and lift slightly on hover. After the hand, Show and Muck rise over those cards, not in the action band.
- **Chips have weight.** A bet is a stack that leaves the player's side and lands on the felt with a sound panned to that seat. Stacks beside the plates grow and shrink with the money.
- **The lamp reacts.** When players are all-in the room dims and the lamp narrows to the board. A pot of 100 big blinds or more gets a longer push and a low thump. A walk gets almost nothing. Feedback scales with the pot, measured in big blinds.
- **Everyone cuts the deck.** Before each deal, every seat's seed is mixed into the shuffle (PLAN §3.5). The table shows it as a half-second ritual: a brass dot lands on the deck from each seat, the deck is squared, the deal begins. It is the real mechanism, shown once per hand.
- **A rail.** Spectators and waitlisted players are listed, and their count shows in the top bar. Spectators never see hole cards before the hand settles, except the tabled hands of an all-in with no more betting (5.8), which everyone sees.
- **Table talk.** Chat bubbles come from the seat that spoke, and go after six to ten seconds, longer for longer text.

### 5.8 All-in and showdown

1. The last call lands. The room dims over 300 ms and the lamp narrows to the board.
2. The live hands turn face up, one seat at a time, 120 ms apart. A win percentage appears beside each hand and a thin bar under the board shows the split.
3. Each remaining board card waits 700 ms face down (the sweat), then turns over 300 ms. Percentages move to their new values as the card turns. A player who is drawing dead dims.
4. At the river the best five cards of the winning hand lift, the other cards dim, and the hand is named in plain words above the board: "Full house, kings full of fours".
5. The pot travels to the winner in an arc (520 ms), the stack counts up, and the lamp returns.

**Side pots.** When stacks are unequal the middle shows the total and, under it, one labelled chip row per pot: "Main 3,000", "Side 4,000" (Side 1, Side 2 when there are several). At the end the pots are awarded one at a time, each with its own result line ("Main pot: Sven wins 3,000 with a flush") and its own amount tag on the winner. The receipt lists every pot with its amount, the players eligible for it and who won it. Amounts on the table show up to two decimals whenever they are not whole, so the parts always add up to the total shown.

The cards shown in step 2 arrive from the dealer over the game channel, together with the rest of the board (PLAN §3.12 "Show and muck"). The contract checks them against the deck when the hand settles (PLAN §3.4, step 7). The receipt states the result of that check.

A click or tap on the felt during steps 2 to 5 finishes the sequence at once. Keys and clicks elsewhere (mute, settings, chat) never skip it. In Fast mode the sweat is 250 ms. In Off mode the board and the result appear together.

Run it twice, insurance and cash-out offers are not part of v1 (section 12).

### 5.9 After the hand: the receipt

When `settle` is final the brass inlay carries one pulse of light around the rail and a receipt card slides out of the ledger:

- Hand number, the pot, the rake taken and its rule ("[RAKE %], capped at [RAKE CAP], none if no flop"). The rate and the cap are table configuration that is not set yet, so artboards show the placeholders and the prototype labels its own figure as a prototype rule.
- The count of transactions for this hand and one line: "Settled by the contract".
- **Verify.** One button. The browser takes the revealed server seed and the players' seeds, rebuilds the deck with the shared deck code, and compares the board and the shown hands. It reports "Deck matches" with the seed values and a Telscan link, or it reports the mismatch and what the player can do next.
- **Rabbit hunt, free.** If the hand ended early, the receipt shows the cards that would have come. They are derived from the same public deck. No other room can give this away, and paid rabbit hunts are resented.
- **All cards.** Every card becomes public after the hand settles, so the receipt can show the folded and mucked hands too, behind "Show mucked cards". This is the same for every player. It is off on the table by default to keep the pace, and always available in the replayer.

### 5.10 Chain states at the table

Each action carries a seal with four steps. The shape changes with the step, so it does not rely on colour.

| Step | Seal | Meaning |
|---|---|---|
| Signed | Hollow ring | Signed by your session key and applied at the table |
| Sent | Dotted ring | Broadcast by the relayer |
| Included | Ring with a centre dot | In a block |
| Final | Solid mint disc | Final |

Play never waits for a seal. Four situations do change the table, and each has its own design on the `table-chain` artboard:

1. **The relayer is slow.** A thin amber line above the action bar: "The relayer is slow. Your action is signed but not on chain yet. Your browser will send it itself in [K] s." with a "Send it directly from your wallet" button, then "Sent directly from your browser." The player pays that one fee, and the line says so. The action clock is counted in blocks on chain (`actTimeout`, PLAN §3.2), so the line never says the clock is paused.
2. **Resync.** A transaction failed and the table pauses: the felt dims slightly and a centre card reads "Checking the chain. Your chips are safe in the table contract." New actions wait while the server reads the chain again, and play resumes from the last valid action. The card does not promise a frozen clock: the on-chain clock keeps counting blocks, and whether a resync can cost a player their turn is an open question for PLAN (§16).
3. **Voided hand.** The centre card reads "Hand voided. Everyone's chips for this hand are returned, plus a share of the operator's bond." Each seat shows its refund and its bond share as two labelled amounts. `voidHand` pays both in the same transaction (PLAN §3.6), so there is no claim step: the card links to that transaction.
4. **Force exit.** If the operator stops settling, the top bar's Leave table becomes "Force exit" with a short explanation of what it does. The button is enabled as soon as the contract allows it, and until then the page shows the reason and the time left; "Leave from my wallet" is always enabled.

Session key: the time left shows in the top bar. Fifteen minutes before it ends, and only between hands, a line offers "Renew session" (one wallet transaction). If it ends, the player is sat out, not removed, and the buttons are replaced by the renew prompt.

### 5.11 Several tables

- Tile and stack layouts, up to the limit the room sets. A tile that needs action gets a brass frame and comes to the front of a stack.
- A global bar above the tiles: lobby balance, "Sit out all tables" (next big blind or next hand), "Leave all", and the session key.
- Motion drops to Fast at two tables and to Off at four unless the player has pinned a mode.
- On a phone, a strip of mini tables sits above the table. The strip shows the hero's cards and the clock on each, and a brass edge on the one that needs action.

## 6. Motion

Operators do not publish their timings, so these are our own starting values at Normal speed. They are tuned in play tests and kept in one file.

| Moment | Duration | Easing | Detail |
|---|---|---|---|
| Cut (seeds mixed) | 500 ms | out | One brass dot per seat lands on the deck, 40 ms apart |
| Deal | 240 ms per card, 70 ms stagger | out | From the deck to each seat, one card at a time starting left of the button. Hero cards turn face up on landing (260 ms). |
| Bet, call, raise | 280 ms | out | Chips leave the stack and land on the bet spot. The stack counts down over the same time. |
| Check | 120 ms | settle | Two quick knocks: the plate dips 3 px twice |
| Fold | 200 ms | in-out | Cards slide to the muck and fade. The seat dims over 150 ms. |
| Street ends | 360 ms, 40 ms stagger | in-out | Bets slide to the pot. The pot total counts up over 300 ms. |
| Flop | 240 ms slide plus 260 ms turn per card, 160 ms apart | out | The dealer deals and turns each card by itself |
| Turn, river | 240 ms slide plus 260 ms turn | out | One card slides in from the deck and turns |
| Your turn | 200 ms | out | The action bar rises 10 px into place, the plate border turns brass, the lamp leans toward your seat, your two cards lift 6 px and settle, one chime |
| All-in run-out | 700 ms wait plus 260 ms turn, per card | in-out | Section 5.8 |
| Winner | 180 ms lift, 520 ms pot push, 600 ms count-up | out, then settle | Chips arc to the winner, 50 ms apart |
| Big pot (100 BB or more) | adds 800 ms | in-out | The lamp warms and widens once. No shake, no confetti. |
| Seal step | 150 ms | out | The seal changes shape |
| Hand final | 600 ms | in-out | One pulse travels the brass inlay |
| Seat joins or leaves | 240 ms | out | The seat fades and rises 10 px |

**Speed modes.** Off: no travel, states change at once. Fast: half the durations, sweat 250 ms. Normal: as above. Cinematic: 1.4 times the durations and a slower sweat, meant for one table. Cinematic is the default until the player picks another mode. The mode is a setting in the table's own menu, not buried in a page.

**Rules.**
1. No animation hides, pauses or delays the clock.
2. Every sequence longer than 400 ms ends at once on a click or key press.
3. Feedback scales with the pot in big blinds. Frequent events stay short.
4. Sound and picture start on the same frame.
5. The player's reduced-motion setting, or Off mode, replaces travel and turning with a 120 ms fade, and stops every looping animation.
6. Only `transform` and `opacity` animate.

## 7. Sound

All sounds are synthesized in the browser with the Web Audio API, so there is no audio file to license. Each sound is panned to the seat it comes from. Sound starts on the player's first click or key press, as browsers require, so a keyboard-only player hears it too.

| Sound | Recipe | When |
|---|---|---|
| Card | 60 ms of filtered noise, band-pass sweeping down from 3 kHz | Each dealt card, each board card |
| Chips | Two to four 25 ms clicks at 2.2 to 3.4 kHz, 30 ms apart, a touch of random pitch | Bet, call, raise. Capped at four clicks so a raise war does not smear. |
| Check | Two soft 90 Hz knocks, 110 ms apart | Check |
| Fold | 120 ms of soft noise, low-pass | Fold |
| Your turn | Two sine notes, E5 then A5, 90 ms each | The hero's turn starts |
| Clock tick | 1 kHz, 30 ms | Each of the last five seconds |
| Pot | A run of chip clicks rising in pitch, 400 ms | The pot reaches the winner |
| Big pot | Adds a 70 Hz thump, 300 ms | Pots of 100 BB or more |
| Final | A single soft bell, 880 Hz, 500 ms decay, quiet | The hand's settle is final. Off by default. |
| Room tone | Very quiet filtered noise with sparse, soft, distant chip clicks | While seated. Its own switch, on by default; follows master volume and mute. |

Settings: master volume, a switch per group (cards and chips, alerts, chain), and "Alerts only" for multi-tabling. Mute is one key (M) and one button.

## 8. Lobby and tournaments

**Lobby.** The lobby opens on the cash games list. One primary action per row: "Sit" or "Join waitlist".
- Filters are a single row of segmented controls: game, table size, stakes band, "Hide full". The filter state is remembered.
- Columns: table name, stakes in TEL, buy-in range in big blinds, seats (drawn as small filled and empty dots as well as a count), average pot in big blinds, hands per hour, players waiting. Average pot and hands per hour come from settled hands and show a dash until a table has enough hands.
- Selecting a row shows a live preview of the table on the right with its seats and names. A "Quick seat" button takes the first open seat at the chosen stakes.
- Tables with live players stand at the top of the list, and each of those rows or tiles has a 2 px gold border (`--brass-500`). A person seated, or a seat held for a person, counts; house bots alone do not. The order inside each group stays as listed.
- At 900 px wide and under, the list is tiles in two columns (2026-12-26, at the owner's request). A tile shows the name with its tag, the blinds as the largest number, the buy-in range, the seats, and Sit beside Watch. It leaves out the average pot, the hands per hour and the sentence about joining bots, which screen readers still hear. The preview appears only after a tap on a tile, across both columns under that tile's row.
- The right column holds the lobby balance with Add TEL, Buy TEL and Withdraw, and the rakeback meter for the week.
- A live line of recent transactions links to Telscan. It shows real transactions only. If there are none it reads "No hands yet today".
- Stakes are whole TEL amounts and always show the token: "50 / 100 TEL".

**Scheduled tables and tournaments** (PLAN §3.18, built 2026-12-26). Every countdown runs by the server's time (the date of a response), so a phone's wrong clock changes nothing, and it is right again when a background page returns. A countdown is never a live region; "Table 3 is open" is one.
- Lobby: a tile with a game ahead shows its name and "Opens in 42:10", or "Opens Sat 8:00 PM" in the reader's zone when more than a day off. No Sit while the table takes no new players ("No new players"). Above the list, only when a game is ahead, a slim strip names up to three games with "See table", then "and N more". Tournament tables are listed only while an event is ahead or running there, marked "Tournament".
- Closed table, without a seat: a calm card over the room with the name, the countdown, the day and time, the sign-in when signed out, and what is played (for a tournament five short rules). On a phone the card stands above the room, never over seats or cards, and what is played is folded under "What is played". A running vote's notice has the place above the room to itself. It gives way to the seats by itself. If the server still says "not yet", the card reads "Opening now..." for a few seconds and no notice is shown.
- With a seat, and in a tournament's seating and running time: one slim strip above the room, never over the table. Seating: "Seats are open. Starts in 09:40. 3 of 6 seated, 3 needed". Running: level, next blinds and time to them, players left, "You finished 3rd". Over: the winner and places. Called off: why, and that every buy-in is back in the lobby balance.
- Tournament buy-in: the start stack, no slider, and beside the button "If you leave, you take the chips you still have and you are out." No top-up, vote or host's button. The page never says that the contract runs the tournament.

**Tournaments and Sit and Go** (PLAN phase 2b). A list with start time or "Late registration, [N] min left", buy-in plus fee, entrants, prize pool. The detail panel shows the payout table, fixed at registration, the blind levels, which run from block time, and the note "Payouts are computed by the contract from the order players bust." Registration is one transaction.

## 9. Money

### 9.1 Three balances, always named

| Balance | Where it is | Who can move it |
|---|---|---|
| **Wallet** | The player's own wallet | The player |
| **Lobby balance** | `PlayerVault`, under the player's address | The player can withdraw it to their own wallet. The session key can only move it to a table and back. |
| **At tables** | `TableVault` escrow, per table | Returns to the lobby balance when the player leaves |

The header shows the lobby balance. The cashier shows all three with one sentence each. A pending amount shows with its seal and never as a fourth mystery number.

### 9.2 Add TEL, Withdraw, Buy TEL

- **Add TEL.** An amount field with quick amounts, the wallet balance beside it, then one wallet transaction. A line beside it says the room uses TEL on Telcoin Network only (chain 731, from `packages/shared` presets) and that TEL on another chain must be bridged first, with a link to Get TEL. The first deposit also registers the session key in the same transaction, and the sheet says so in one line.
- **Withdraw.** An amount, "to your wallet 0x7a3…91c" (the only destination there is), then one wallet transaction. No review, no minimum, no hold. The copy reads: "Withdrawals go only to the wallet that owns this balance. Nothing here can block one." After signing, a tracker shows four named stages (You signed, Sent to the network, Included in a block, Final), who acts next at each stage, the transaction link and "Usually final in [FINALITY TIME]". The research names a staged withdrawal tracker as the feature players miss most at crypto rooms; here every stage is a fact read from the chain.
- **Buy TEL.** We never sell TEL. The button opens a licensed partner's widget, and the sheet says who the partner is. No partner is confirmed to deliver TEL on Telcoin Network yet, so the sheet shows the guided route in `GetTel.dc.html`: buy on another chain, upgrade if needed, bridge, arrive, deposit. Each step shows its own status, and the bridge fee is the quoted value, never an estimate of ours.
- **Activity.** Every deposit, withdrawal, buy-in, leave and rakeback claim, with amount, seal and Telscan link. A filter by type. Export as CSV.

### 9.3 The session key, in the player's words

The session card says exactly this:

> Your session key lets you play without a wallet pop-up on every action. It can sign your table actions and move TEL from your lobby balance to a table and back. It cannot withdraw and cannot send TEL anywhere else. It expires at the time shown. You can end it now.

Deposits, withdrawals, limits and self-exclusion always need the wallet. The relayer pays the network fee for table actions, and that cost is covered by the rake. The UI does not call play free of fees.

### 9.4 Buy-in

Choosing a seat opens a sheet over the dimmed table: an amount slider between the table's minimum and maximum in big blinds, quick picks (Min, 60 BB, Max), "from your lobby balance", and the Sit button. It needs no wallet pop-up. If the lobby balance is short, the sheet shows the shortfall and an inline Add TEL step. Options on the sheet: auto top-up to a chosen level between hands, wait for the big blind. Auto top-up is off until the player turns it on, at this table or as a default in Settings. It is a money-in path: every top-up passes the same limit and exclusion check as a buy-in, and a compliance flag hides the option where a regulator forbids automatic top-ups (the research cites UKGC RTS 14).

## 10. Account

- **Onboarding.** Five short steps with a visible count: connect a wallet, add or switch to Telcoin Network, sign in (a signature, no transaction), confirm age and accept the terms, choose a username and a country. The terms step carries the three trust facts from section 11 in plain words before the player accepts. A player with no TEL is taken to Get TEL.
- **Profile.** Public: username, flag, member since, hands played, and the standard stats (VPIP, PFR, 3-bet, c-bet, aggression factor, went to showdown, won at showdown, BB per 100). A results graph is shown to the owner only. The wallet address is never on a public page.
- **Head to head.** On another player's profile: hands together, net result, the last five hands between you with links to the replayer.
- **Leaderboards.** 7 days, 30 days, all time. Net TEL, BB per 100 with a 500-hand minimum, hands played. Winnings and BB per 100 count only chips between players, never chips won from or lost to bots, and bots are not listed. A "hide me" setting. Sample data is labelled as such.
- **Hand history.** A list with filters (date, table, stakes, "showdown", "won", "big pots"), a replayer with step and autoplay controls, the per-action transaction list beside it, Verify, "Copy link" (a settled hand is public, so the link opens the same replay for anyone), and export of one hand or a range in a standard text format that trackers can read.
- **Settings.** Everything on one page with a live table preview: view, felt, deck and card size, big blinds or TEL, bet presets per street, pre-action defaults, misclick protections, motion mode, sounds, hotkeys, chat and reactions, pop-ups. Settings are stored with the account and follow the player to every device. A redesign of ours never resets them, and a "Classic layout" switch keeps the old arrangement for at least one release.

## 11. Trust and responsible play

### 11.1 The trust facts, word for word

These four sentences appear on the Trust page, in the terms step of onboarding and in the table's information sheet. They are never softened.

1. The operator can see live cards in v1.
2. Every card becomes public after the hand settles.
3. We never sell TEL.
4. The session key moves TEL only between your lobby balance and tables.

What the Trust page says the contract does enforce, each with a link to its transaction on a real hand:
- The deck is not chosen by anyone: the dealer commits its seed first and every player adds a seed.
- The betting is legal: the contract checks every action.
- The contract, not the operator, ranks the hands and pays the pot.
- Your chips sit in the table's contract, not with the operator.
- You can always leave, and if the operator stops, you can exit without it.

What it does not: the dealer's server knows the cards while a hand is played, as at every live room today. Staff and operator addresses are barred from seats, and that is a policy control, not a mathematical one. The page uses these words. It does not use the marketing phrases that claim more. <!-- allow-claim -->

Phrases the product never uses about v1: "provably fair", "trustless", "the house cannot see your cards", "gasless", "instant finality". <!-- allow-claim -->

### 11.2 Responsible play

All of these are first-class screens, reachable from the header menu in one step. Limits, breaks, self-exclusion and the verification tier each map to a contract call in PLAN §1. The session reminder and the loss reminder are kept by the app, and the screen tags them "Reminder, not signed": PLAN defers a contract net-loss limit, so the design does not present one as enforced.

- **Limits.** Deposit limit and buy-in limit per day, week or month. A lower limit applies at once. A higher limit applies after 24 hours and a second confirmation, and the screen shows the pending change with its time.
- **Session reminder.** A reminder every 30 or 60 minutes, as the player chooses, with the session's time and net result. It must be acknowledged before the next hand is dealt to the player.
- **Cool-off and self-exclusion.** A period from 24 hours to permanent: "Take a break" offers 24 hours, 7 days and 30 days, and self-exclusion offers 6 months, 1 year, 5 years and Permanent. It can be extended and never shortened. The screen says what happens to money: the lobby balance and any stacks return to the wallet.
- **Verification tier.** The current tier, the cumulative buy-in used against it, and the next step. Verification gates money coming in only.

### 11.3 When money in is off

Three states turn off the money-in controls: a blocked region, an active self-exclusion or limit, and a paused room. In each of them:
- Buy in, Add chips, Add TEL, Buy TEL and Register are disabled, each with a one-line reason.
- **Leave table, Withdraw and Force exit stay enabled.** The screen says so in its first line: "You can still withdraw everything."
- A hand in progress is played out.

Every artboard that shows one of these states marks its enabled exit control with `data-exit="enabled"`, and the check script fails if one is missing.

## 12. Feature matrix

Status is one of four values. **v1**: in the first release and backed by a call in PLAN §1. **v1 client-only**: in the first release and needs no contract call. **later**: planned, no contract change to the v1 contracts. **needs contract change**: not in v1, and the named call would have to change or be added first.

| Feature | Seen at | Status | Contract call | Source |
|---|---|---|---|---|
| No-limit hold'em cash tables, 2, 6 and 9 seats | All rooms | v1 | `TableVault.createTable` | `crypto_native_rooms.md` |
| Pick a seat and buy in | All rooms | v1 | `TableVault.buyIn` | `crypto_native_rooms.md` |
| Add chips between hands | CoinPoker, ACR, GGPoker | v1 | `TableVault.topUp` | `crypto_native_rooms.md` |
| Auto top-up | GGPoker, PokerStars | v1 | `TableVault.topUp` | `mainstream_benchmarks.md` |
| Sit out next hand or next big blind | All rooms | v1 | `TableVault.sitOut` | `player_forum_voice.md` |
| Sit out all tables | Requested at CoinPoker and GGPoker | v1 | `TableVault.sitOut` | `player_forum_voice.md` |
| Action clock | All rooms | v1 | `HandLedger.timeout` | `mainstream_benchmarks.md` |
| Time bank | All rooms | v1 | `HandLedger.useTimeBank` | `mainstream_benchmarks.md` |
| Fast withdrawals with no review | Stake | v1 | `PlayerVault.withdraw` | `crypto_cashier_trust_ux.md` |
| Staged withdrawal tracker (stage, who acts next, time to final) | Asked for by players; no room surveyed shows one | v1 client-only | none (reads the `PlayerVault.withdraw` transaction) | `crypto_cashier_trust_ux.md` |
| "This network only" warning on deposit | Recommended by the research (wrong-network losses at multi-chain rooms) | v1 client-only | none | `crypto_cashier_trust_ux.md` |
| Buy crypto from the cashier | Stake, CoinPoker | v1 | none (partner widget, then `PlayerVault.deposit`) | `crypto_cashier_trust_ux.md` |
| Deposit and buy-in limits | GGPoker, regulated rooms | v1 | `PlayerVault.setLimits` | `crypto_cashier_trust_ux.md` |
| Cool-off and self-exclusion | Regulated rooms | v1 | `PlayerVault.selfExclude` | `crypto_cashier_trust_ux.md` |
| Waitlist | All rooms | v1 client-only | none | `mainstream_benchmarks.md` |
| Bet presets, six per street, editable | Requested everywhere | v1 client-only | none | `player_forum_voice.md` |
| Bet slider, nudge and typed amount | All rooms | v1 client-only | none | `mainstream_benchmarks.md` |
| Pre-action buttons | All rooms | v1 client-only | none | `mainstream_benchmarks.md` |
| Hotkeys | PokerStars, third-party tools | v1 client-only | none | `player_forum_voice.md` |
| Four-colour deck with variants | ACR, CoinPoker, partypoker | v1 client-only | none | `visual_assets.md` |
| Card size and UI scale | Requested after the GGPoker update | v1 client-only | none | `player_forum_voice.md` |
| Table themes: felt, card back, view | Stake, CoinPoker, partypoker | v1 client-only | none | `visual_references_library.md` |
| Amounts in big blinds | CoinPoker, GGPoker | v1 client-only | none | `crypto_native_rooms.md` |
| Multi-tabling: tile and stack | All rooms | v1 client-only | none | `mainstream_benchmarks.md` |
| Animation speed modes and a light mode | PokerStars Mercury Lite | v1 client-only | none | `animation_and_tech.md` |
| Sound settings and mute | All rooms | v1 client-only | none | `animation_and_tech.md` |
| Hand replayer | GGPoker PokerCraft | v1 client-only | none | `mainstream_benchmarks.md` |
| Hand-history export | Removed at CoinPoker, missed | v1 client-only | none | `player_forum_voice.md` |
| Notes and colour tags on players | All rooms | v1 client-only | none | `mainstream_benchmarks.md` |
| Built-in HUD | 888poker, GGPoker, CoinPoker | v1 client-only | none | `mainstream_benchmarks.md` |
| Player profile and stats | CoinPoker, GGPoker | v1 client-only | none | `visual_references_library.md` |
| Leaderboards | BCPoker, GGPoker | v1 client-only | none | `visual_references_library.md` |
| Head-to-head record | New here | v1 client-only | none | `player_rated_features.md` |
| Chat and quick phrases | All rooms | v1 client-only | none | `mainstream_benchmarks.md` |
| Reactions (emotes) | GGPoker, partypoker | v1 client-only | none | `mainstream_benchmarks.md` |
| Card squeeze, optional | GGPoker | v1 client-only | none | `animation_and_tech.md` |
| Hand-strength label | partypoker, 888poker, CoinPoker | v1 client-only | none | `mainstream_benchmarks.md` |
| Win percentages when all-in | partypoker, Natural8 | v1 client-only | none | `visual_references_library.md` |
| Rabbit hunt, free | GGPoker (paid elsewhere, resented) | v1 client-only | none (the deck is public after `settle`) | `player_forum_voice.md` |
| Auto-muck and show cards | All rooms | v1, built (PLAN §3.12 "Show and muck") | none (cosmetic: every card is public after `settle`) | `mainstream_benchmarks.md` |
| Per-hand verification screen | BCPoker BC Shield, Stake | v1 client-only | none (reads `settle`) | `visual_references_library.md` |
| Stream mode (hide your cards on screen) | Stake | v1 client-only | none | `visual_assets.md` |
| Spectating (the rail) | All rooms | v1 client-only | none | `mainstream_benchmarks.md` |
| Session reminder | Regulated rooms | v1 client-only | none | `crypto_cashier_trust_ux.md` |
| Portrait one-hand play on phones | GGPoker, partypoker | v1 client-only | none | `mainstream_benchmarks.md` |
| Sit and Go and tournaments | All rooms | later | `TournamentVault.register` (PLAN phase 2b) | `mainstream_benchmarks.md` |
| Late-registration and overlay markers in the tournament lobby | WPT Global | later | none (display of `TournamentVault` prize pool against the guarantee) | `mainstream_benchmarks.md` |
| Bounty and re-entry tournaments | GGPoker, ACR | needs contract change | `TournamentVault.register` (no bounty or re-entry call in PLAN §3.8) | `mainstream_benchmarks.md` |
| Rakeback | CoinPoker, ACR | later | `Rakeback.claim` (PLAN phase 2b) | `crypto_native_rooms.md` |
| Fiat value beside TEL | Stake | later | none (needs a price source) | `crypto_cashier_trust_ux.md` |
| Throwables | GGPoker Splash, PokerStars | later | none | `animation_and_tech.md` |
| Custom and NFT avatars | GGPoker | later | none | `visual_assets.md` |
| Missions and daily rewards | GGPoker | later | none | `player_rated_features.md` |
| Voice and video clips | GGPoker SnapCam | later | none | `visual_references_library.md` |
| Per-format table skins | GGPoker | later | none | `visual_references_library.md` |
| Pot-limit Omaha | CoinPoker, Stake | needs contract change | `HandEvaluator`, `HandLedger.dealStreet` | `crypto_native_rooms.md` |
| Antes | Tournament and ante tables | needs contract change | `HandLedger.postAnte` (an option in PLAN §1) | `mainstream_benchmarks.md` |
| Straddle | GGPoker, Stake | needs contract change | `HandLedger.postBlind` | `player_forum_voice.md` |
| Bomb pots | ClubGG, CoinPoker | needs contract change | `HandLedger.postBlind`, `HandLedger.startHand` | `visual_references_library.md` |
| Run it twice | GGPoker, Stake | needs contract change | `HandLedger.dealStreet`, `HandLedger.settle` | `player_forum_voice.md` |
| All-in insurance and EV cash-out | GGPoker | needs contract change | `HandLedger.settle` plus a new escrow | `animation_and_tech.md` |
| Fast-fold pools | GGPoker Rush and Cash, WPT Global Flash | needs contract change | `TableVault.buyIn`, `HandLedger.openHand` (a seat pool across tables) | `mainstream_benchmarks.md` |
| Lottery Sit and Go with a prize spinner | GGPoker Spin and Gold, 888poker BLAST | needs contract change | `TournamentVault.register` plus a random multiplier | `visual_references_library.md` |
| Staking and backing | GGPoker | needs contract change | `TournamentVault.register` plus a new escrow | `player_rated_features.md` |
| Anonymous tables | Ignition | needs contract change | `HandLedger.act` (seats are public addresses today) | `player_rated_features.md` |
| Share a hand by link | GGPoker (PokerCraft Hand Moments) | v1 client-only | none (a settled hand is public, so the link opens the replayer for anyone) | `mainstream_benchmarks.md` |
| Tiered VIP program | GGPoker | later | `Rakeback.claim` (tiers would be worked out off chain and paid through the weekly root) | `player_rated_features.md` |
| Satellites and tournament tickets | WPT Global | needs contract change | `TournamentVault.register` (it takes TEL only; PLAN §3.8 has no ticket) | `mainstream_benchmarks.md` |
| Bad-beat jackpot | SwC Poker | needs contract change | `HandLedger.settle` plus a new jackpot pool funded from rake | `crypto_native_rooms.md` |
| Private tables for invited players | Telegram and TON poker apps | needs contract change | `TableVault.buyIn` (PLAN has no invite list for a table) | `crypto_native_rooms.md` |

Notes on the list. Third-party trackers cannot be barred, because every hand is public on chain, so the built-in HUD exists to give every player the same numbers. For the same reason the HUD counts every settled hand, not only hands the player watched: GGPoker's "hands you observed" rule works where hand data is private, and here it would only favour players who scrape the chain. Auto top-up is in v1 but off by default (§9.4). Features in the matrix without an artboard of their own (stream mode, card squeeze, auto-muck and show, reactions, the rail and the waitlist) reuse components that are drawn elsewhere: each has a switch in the Settings artboard's "At the table" group, and its behaviour is specified in §5.7 and §8. Anonymous tables would be a false promise for the same reason.

## 13. Accessibility

- Text contrast is at least 4.5:1, and 3:1 for text of 24 px or more. The label grey passes on every surface it is used on.
- Every control is a real button, link or input and is reachable by keyboard in a sensible order. Focus is a 2 px light-gold outline (`--brass-300`). The lobby's list takes the focus on `/#tables` without one, as it is no control.
- A polite live region announces table events in words: "Your turn. 400 to call. Pot 1,450." "Flop: ace of spades, nine of hearts, four of clubs." "Mika raises to 1,200."
- Suits differ in shape. The four-colour deck is a second cue, not the only one. Seals differ in shape.
- The reduced-motion setting of the system is honoured, and Off mode is one click away.
- Nothing flashes more than three times a second.
- Card size, UI scale and big blinds are settings, and the layout holds at 200% zoom on the pages.

## 14. Responsive behaviour

- Pages (lobby, cashier, account) are fluid from 360 px to 1,440 px and beyond. Side columns stack under the main column on a phone. Data tables scroll sideways inside their own box.
- The table has its own layouts and does not reflow: Seat or Classic view from 900 px wide, Portrait view below. In landscape on a phone (below 1000 px wide and at most 500 px high) a low, wide version of the Portrait view takes the screen, with the action bar in a column on the right (presets in two rows; no slider under 400 px high). Fold, Call and Raise never leave that column's screen, and the vote bar stays over the felt; the smallest phones also drop the top bar's "How this table works" link (under 620 px wide) and the pot odds (under 340 px high). Without a seat, and unless a seat is held for the viewer, the phone's action area is only as tall as its one line and the sign-in or network button, which stand there instead of on a card over the felt.
- The phone action area keeps Fold, Call and Raise as three full-width-thirds buttons, 44 px tall on an upright phone (52 px on its side), with the presets in one row above and the slider under the presets.
- An upright phone is kept uncrowded. It has four quick raises in one row (before the flop 2.5×, 3×, Pot, All-in; after it 25%, 50%, Pot, All-in). The pot odds are in what the "?" opens (with tips switched off there is no "?", and they stand beside the hand's name). The felt names the hand number only while the viewer holds no cards. The viewer's plate says "YOUR TURN" without the clock, and on the low oval the name then takes a row of its own.
- When the viewer's cards match the chain, a check mark beside them says so on hover, focus or tap, on every screen size. While the check runs, or when it cannot start, nothing is drawn (screen readers hear "Checking chain..."). A mismatch or a check that could not be made keeps its words on the felt.
- The table's height is the height that can be seen, measured by the page again after load and when the browser app comes back, because a phone browser can lay out `100dvh` higher than that.

## Page structure and copy budgets

Rules for the site's pages, so that they do not grow back. The picture of them is the "Site structure, 2026-12-24" group of the canvas (section 4). The table itself follows section 5.

**One home per explanation.** An idea is explained in one place. Everywhere else says it in a line at most, or links to it.

| Idea | Home |
|---|---|
| How a hand goes on the chain | `/about` ("How it works") |
| Chips have no value | `/about` and `/terms`; the answers on `/help` (removed from the landing on 2026-12-26 at the owner's request) |
| Getting chips, the wallet and the network | The get-started steps and the answers on `/help` |
| The session key | `/about` and the cashier |
| Cash-out, and what happens if the server stops | The table's drawer and one answer on `/help` |
| Bots | `/about` and one answer on `/help` |

The footer's trust facts and testnet line, and the facts of 11.1 where 11.1 puts them, are notices, not explanations. They stay word for word.

**What the menus hold is not repeated (2026-12-26, at the owner's request).** The landing is the headline, one line and two buttons. The lobby has no line under its title, no sign-in box, no "How a seat works" fold and no help links; the get-started steps have no links to How to play or the practice table; `/login` has no fold about signing in; the footer has no slogan.

**The landing is the home page for everybody (2026-12-26, at the owner's request).** Signed in or out, the hero with the table stands above the lobby, and nothing in it asks a signed-in player to sign in. Its one brass action "Take a seat" does what "Quick seat" does for a signed-in player, and goes to the list otherwise. The logo leads to the top of this page. "Tables", "Cash games" and the ways back from a table, the practice table and My hands lead to the list itself, `/#tables`; signing in on `/` ends there too. A signed-in player sees no get-started card: without chips and without a claim one row with the claim stands in its place. A claim made in this visit keeps the row, with what became of it, "Pick a table" and "Close". A player who has claimed and is short of every table gets one line with the public faucet. Otherwise nothing stands there.

**When to fold.**
- Fold what only some people need.
- Never fold what everyone needs, a trust fact, a warning, a balance, or a control that moves money out. There is no exception: "How this table works" in the table's drawer holds the four facts of 11.1 and stays open, like "If the table stops".
- A fold is a native `details` element, so the browser's find-in-page can open it. It opens by keyboard. A link to a folded answer opens it.

**Navigation stays visible.**
- The header holds the mark with the name, Cash games, Leaderboard, Help, and Sign in or the account menu. The mark and the name show at every width, down to 360 px. At 520 px and under, Cash games and Leaderboard are inside the menu, whose button reads "Menu" instead of "Help". No item hides behind an icon.
- A menu is a button with `aria-expanded`. It closes on Escape.

**Paths, not subdomains.** Every page is a path of the one site. A wallet's permission and the sign-in message are bound to the exact site address, so a second host would ask the player to connect and sign again.

**Budgets.** The word and height budgets of each page are kept in `web/e2e/site-shape.spec.ts`. A budget is raised only with a reason written there.

**Button names.** An answer quotes the real name of a button. Change the answer and the button together.

**Sources (read 2026-12-24).** Folding and menus: https://www.nngroup.com/articles/accordions-on-desktop/, https://design-system.service.gov.uk/components/accordion/, https://design-system.service.gov.uk/components/details/, https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/, https://www.nngroup.com/articles/hamburger-menus/, https://www.nngroup.com/articles/utility-navigation/, https://www.nngroup.com/articles/footers/. How much people read, and the home page: https://www.nngroup.com/articles/how-little-do-users-read/, https://www.nngroup.com/articles/scrolling-and-attention/, https://www.nngroup.com/articles/homepage-design-principles/, https://www.nngroup.com/articles/duplicate-links/. Steps and questions: https://design-system.service.gov.uk/components/task-list/, https://www.nngroup.com/articles/onboarding-tutorials/, https://www.nngroup.com/articles/faqs-deliver-value/, https://www.nngroup.com/articles/faq-ux-deconstructed/. Paths, not subdomains: https://web.dev/articles/same-site-same-origin, https://eips.ethereum.org/EIPS/eip-4361, https://eips.ethereum.org/EIPS/eip-2255, https://developer.mozilla.org/en-US/docs/Web/Security/Attacks/Subdomain_takeover.

## 15. Notes for the build

- The table is DOM and CSS, animated with the Web Animations API through one small timeline helper. A table has under 60 moving things, which does not need a canvas renderer. PLAN §3 names PixiJS: keep that option for particle effects only if a play test asks for them.
- No GSAP (its licence excludes products that charge users) and no Spine runtime (it needs an editor licence).
- One source of truth for timings and tokens: the token file. The motion mode multiplies durations in one place.
- The client applies an action at once and attaches the seal. The seal reads its step from the relayer's messages and then from the chain mirror.
- Settings are saved on the server per account, with a local copy for speed.
- The prototype in `docs/design/prototype/` is a design tool. Its engine is not the phase 1 engine, and its deck uses SHA-256 where the real one uses keccak through `packages/shared`.

## 16. Proposals that need a decision in PLAN.md

None of these is in PLAN §1 today. Each is listed in section 12 as "needs contract change".

1. **Run it twice.** A second board from the next cards of the same deck. It changes `dealStreet` and `settle`. Players ask for it and dispute it in equal measure, so it is not urgent.
2. **Straddle and bomb pots.** Extra forced bets through `postBlind`. Cheap to add once antes exist.
3. **Antes.** Already an option in PLAN §1. Tournaments need it.
4. **Showing folded hands on the table.** Not a contract change. It is a product decision this spec makes: off on the table by default, on in the replayer, the same for everyone. PLAN §3.5 already records that mucked cards become public.
5. **A price source for fiat values.** Needed before any dollar figure appears. Until then the UI shows TEL and big blinds only.
6. **The action clock during a resync or a slow relayer.** The clock is counted in blocks on chain and anyone can call `timeout`. A player who signed in time can still be timed out if the relayer is slow or the table is resyncing. The UI offers "Send it directly from your wallet" and never claims the clock is paused. PLAN should decide whether `timeout` honours a signed action that arrives late, or whether the direct send is the only protection.
7. **A session-key spend cap.** PLAN gives the key an expiry and limits where it can move TEL. A cap on how much it can move into tables per session would bound a stolen browser key further. It is not in PLAN, so the cashier does not show one.
8. **Bounty and re-entry tournaments.** PLAN §3.8 has no call for either. The tournaments artboard shows freezeouts only.

## 17. Assets and licences

| Asset | Source | Licence |
|---|---|---|
| Typeface | Archivo, Google Fonts | SIL Open Font License 1.1 |
| Icons | Lucide | ISC |
| Flags | `country-flag-icons` | MIT |
| Suits, cards, chips, felt, rail, avatars | Drawn for this project in CSS and SVG | Original |
| Sounds | Synthesized with Web Audio | Original |
| Brand: logo, app icons, share image | Drawn for this project; guide in [`docs/design/brand/README.md`](design/brand/README.md) | Original |

Counsel should confirm each licence against real-money gambling use before launch. The research found no exclusion clause, and it did not read every licence in full.
