# Teardown: product-first sites and poker app screenshots (2026-12-25)

Capture files (screenshots and structure dumps) are kept outside this repository; file names below refer to them. Sizes are CSS pixels from the JSON unless marked "estimated from the picture". Desktop is 1440x900, phone is 390x844. "tap <44" is the capture tool's count of phone tap targets under 44 px.

---

# Part 1. Sites that show the product signed out

## 1. Lichess

### Captured
| Label | URL | Desktop | Phone |
|---|---|---|---|
| lichess-home | https://lichess.org/ | rendered | rendered |
| lichess-tv | https://lichess.org/tv | rendered | rendered |
| lichess-leaderboard | https://lichess.org/player | rendered | rendered |
| lichess-tournament | https://lichess.org/tournament | rendered | rendered |

No cookie banner, wall or bot check was seen. The captures show the light theme.

### First screen, desktop (lichess-home.desktop.first.png, .json)
- Header 60 px, sticky: wordmark, PLAY, PUZZLES, LEARN, WATCH, COMMUNITY, TOOLS, DONATE, search, SIGN IN (text link), REGISTER (92x39, #1b78d0, radius 8), gear.
- Three columns. Left 339 px: a streamer line, two upcoming tournaments, one sentence on what the site is. Center 693 px: tabs "Quick pairing / Lobby / Correspondence" (33 px high, active one orange with underline), then a 3x4 grid of 12 tiles, each 225x133, radius 8, time control in 37.5 px light type over the speed name in 25 px. The last tile is "Custom". Right 339 px: three 339x54 buttons "Create lobby game", "Challenge a friend", "Play against computer", then "62,142 players / 26,757 games in play".
- Below the fold line (starts at y 680): a live game mini board (left), news, puzzle of the day (right), both boards 336 px.
- The first action is one click on a time control. About 17 competing actions in the play area, but the grid is one choice of one kind, so it reads as a single decision.

### First screen, phone (lichess-home.phone.first.png, .json)
- Header 60 px: hamburger, search, SIGN IN, REGISTER (80x35), gear. No wordmark.
- Tabs (26 px high), then the same 3x4 grid with 124x60 tiles, then the three 370x47 buttons. The whole lobby ends at y 531. Below it: streamer line, two tournaments, the one-sentence description, a news image.
- The whole "ways to start" set fits in the first 63% of the screen.

### The live game signed out (lichess-tv.*)
- Desktop: board about 696 px square in the center. Left: game info card (format, both names and ratings) and a list of 18 channels, each two lines (category, player and rating). Right: clock (40 to 50 px digits), player row, move list with replay buttons, player row, clock. A thin green bar shows the remaining time. Under the board: head-to-head score strip, then "Previously on Lichess TV" with two mini boards. No sign-in prompt anywhere on the page beyond the header.
- Phone (lichess-tv.phone.first.png): header, player row with clock at the right, full-width board (about 388 px), player row with clock, one-line horizontal move strip, score strip. The whole game state is on one screen. The channel list becomes a horizontal strip at the bottom of the page (.phone.full.png).
- A red muted-speaker icon appears in the header on this page (sound is off until the visitor acts; inferred).

### Leaderboard (lichess-leaderboard.*)
- Desktop: side menu (Leaderboard, Rating stats, Tournament winners, ...), an "Online players" column, then a 2-column grid of cards, one per game type, each with an icon and a 20.3 px / 600 title and the top 10.
- Columns: online dot (filled green or hollow), title badge in orange, name, rating right-aligned. No rank numbers, no header row, no avatars. Rows about 39 px with zebra striping (estimated from the picture). Font 14 px.
- No own-rank treatment visible signed out.
- Phone: the side menu becomes a horizontal scrolling tab strip with an orange underline; cards stack one per row (each block is 400 px in the heading offsets, so rows are about 35 px). The "Online players" list comes first, so the actual "Leaderboard" heading is at y 1783, more than two screens down. That is a fault.
- tap <44: 219 of 234.

### Tournament list (lichess-tournament.*)
- Desktop: a horizontal timeline (10-minute columns, an orange "now" marker) of colored bars 48 px high, radius 8. Green, violet and brown group the types (rated hourly, rating-capped, variants). Each bar: icon, name, time control, "Rated", player count. Past bars are faded. Below: a "Finished" list (icon, name, format line, time ago, winner with trophy, player count). Left sidebar lists upcoming events with "in 4 hours" or a date.
- Phone: the same timeline, clipped on both sides (bars up to 936 px wide positioned at x -864). The page itself does not scroll sideways (overflowX 0) but the timeline is cut mid-word ("t Arena", "He"). Bars are 45 px high.

### Navigation
- Desktop: one sticky top bar, 6 text items in capitals, account actions right.
- Phone: sticky top bar with hamburger; a drawer 312 px wide waits off screen at x -322 (lichess-home.phone.json). No bottom bar.

### Visual system
- Body rgb(237,235,233), surfaces white and white at 50 to 65% alpha, text rgb(77,77,77) and rgb(120,120,120).
- Blue #1b78d0 = primary action and links. Orange rgb(214,79,0) = active tab. Gold rgb(213,144,32) = player titles and donate. Green = online and time left. Red #c33 = live and error.
- Noto Sans for content, Roboto for headings and tiles. Desktop sizes: 14 px base, 11.9, 12.6, 16.4, 25, 37.5. Phone base 12.2 px, with 9.9 to 11 px in use.
- Radius 8 on tiles, buttons, cards. Dense.

### How it is built
- No framework hints (no Next, React root, Vue, Svelte). Scripts 42 to 66, stylesheets 5 to 7, all from lichess.org. No large canvas: the boards are DOM (`cg-container`, `cg-board` elements).
- 108 root custom properties, a compact token system: `--c-bg`, `--c-bg-mid`, `--c-bg-low`, `--c-bg-popup`, `--c-bg-input`, `--c-font`, `--c-font-dim/-dimmer/-clear`, `--c-primary`, `--c-primary-dim`, `--c-warn`, `--c-error`, `--c-live`, `--c-accent-*`. Variants are derived with `hsl(from ...)` and `color-mix`.

### Problems seen
- Phone text under 11 px (lichess-home.phone.json), tabs 26 px high, tap <44: 56 of 87 (home), 48 of 53 (TV).
- Phone timeline clipped (lichess-tournament.phone.first.png). Leaderboard buried on phone (lichess-leaderboard.phone.first.png). Names truncated in the score strip (lichess-tv.phone.first.png).

### Worth taking / avoiding
- Take: a grid of stake or table-type tiles as the lobby, with 3 secondary buttons beside it, and a live "players / games in play" count (lichess-home.desktop.first.png).
- Take: the watch page that needs no account and keeps names, clocks, board and history on one phone screen (lichess-tv.phone.first.png).
- Take: deriving dim and accent colors from a few tokens (lichess-home.desktop.json).
- Avoid: 26 px tabs and 10 to 11 px phone text; a desktop timeline reused on phone.

## 2. Chess.com

### Captured
| Label | URL | Desktop | Phone |
|---|---|---|---|
| chesscom-home | https://www.chess.com/ | rendered | rendered |
| chesscom-play | https://www.chess.com/play | rendered | rendered |
| chesscom-leaderboard | https://www.chess.com/leaderboard | rendered | rendered |

No wall or bot check was shown (the pages load a `challenges.cloudflare.com` script).

### First screen, desktop
- Home (chesscom-home.desktop.first.png): fixed left sidebar 170x900 (logo; Play, Puzzles, Learn, Train, Watch, Community, Other with color icons; Search; Sign Up 154x40; Log In 154x40; Help & Support; English). Then a board about 543 px next to an H1 of 42 px / 800, one sub-line, and one button "Get Started" 400x64, 22 px / 800, radius 10, green gradient. One main action.
- The board position differs between the first and full captures, so it plays moves by itself (inferred: a scripted animation, not a live game). A yellow "?!" badge marks a move.
- Play (chesscom-play.desktop.first.png): sidebar; board about 728 px with "Opponent" and "Player" placeholders above and below; a 300 px panel "Play Chess" with six option cards 268x116 (Play Online, Play Bots, Play Coach, Play a Friend, Tournaments, Chess Variants), each icon + 22 px title + one 14 px line; a 160 px ad with "Remove Ads". The page is exactly 900 px high: no scroll.

### First screen, phone
- Header 48 px sticky: hamburger (32x32), logo, Sign Up (82x32), Log In (72x32).
- Home (chesscom-home.phone.first.png): board 312 px, H1 28 px, sub-line, "Get Started" 312x64. All on one screen.
- Play (chesscom-play.phone.first.png): no board at all, only the six cards (342x100), then "Game History" and "Leaderboard" links (chesscom-play.phone.full.png). The phone drops the preview to show the choices.

### Leaderboard (chesscom-leaderboard.*)
- Desktop: H1, banner ad, two dropdowns 64 px high ("All Game Types", "Global"), then one card per type with the type icon and name in a left column and a top 5 with "See All". Right column: ad, then big counts (players, games today, playing now, masters playing).
- Columns: rank (gold, silver, bronze 40 px squares for 1 to 3, "#4" text after), 40 px avatar, title badge + membership icon + name + flag, rating right. No header row. Rows 48 px (estimated from the picture). No own rank visible signed out.
- Phone: identical row (48 px), card title moves above the rows. Long names truncate ("WanderingPup...").
- A sticky bottom promo covers the list: 185 px on desktop ("Ready to Play Chess?" + QR code), 209 px on phone ("Get the Chess.com App!"), about a quarter of the phone screen. Each has a 40x40 close button.

### Navigation
- Desktop: fixed left sidebar, icon + label, account buttons pinned at the bottom.
- Phone: 48 px sticky top bar with hamburger. No bottom bar.

### Visual system
- Body rgb(48,46,43); panels rgb(38,36,33) and black at 20%; text white at 100/85/72/50%. Green gradient = the one primary action; dark grey raised = secondary; blue = remove ads; gold/silver/bronze = ranks; dark red = title badges.
- "Chess Sans" for headings and buttons, system font for body. Sizes 12, 14, 16, 17, 22, 28/36/42.
- Radius 10 on large buttons and cards, 5 or 3 on small buttons. Raised look (inner top highlight, bottom shadow). Low density on home, medium on leaderboard.

### How it is built
- DOM boards (largeCanvas false). Scripts 53 (home) to 83 (pages with ads), stylesheets 27 to 33. 693 to 707 root custom properties (`--color-bg-*`, `--color-transparent-white-50`, `--color-gold-75`, `--motion-distance-*`, sound-set URLs). Many ad script hosts on play and leaderboard.

### Problems seen
- Ads and sticky promos (chesscom-leaderboard.phone.first.png). Phone header buttons 32 px high. tap <44: 25 of 36 (home), 6 of 12 (play), 36 of 89 (leaderboard), mostly footer links and 24 px social icons.

### Worth taking / avoiding
- Take: "ways to start" as large cards with one explanatory line each (chesscom-play.phone.first.png). It fits a poker lobby: play now, play bots, friends, tournaments.
- Take: a dark theme built from one warm near-black plus white at fixed alpha levels (chesscom-home.desktop.json).
- Take: medal squares for ranks 1 to 3 and large live counters (chesscom-leaderboard.desktop.full.png).
- Avoid: a bottom banner over the content.

## 3. Polymarket

### Captured
| Label | URL | Desktop | Phone |
|---|---|---|---|
| polymarket-home | https://polymarket.com/ | rendered | rendered |
| polymarket-market | https://polymarket.com/event/fed-decision-in-january-20260729233815502 | rendered | rendered |
| polymarket-leaderboard | https://polymarket.com/leaderboard | rendered | rendered |

The market URL came from a web search limited to polymarket.com.

### Odd behavior
- The header's primary button points to a regional site and the captures show no Log In or Sign Up button (region-based treatment; inferred).
- The home full-page captures have a large blank area below the first rows of cards (lazy or virtualized list; inferred): polymarket-home.desktop.full.png, .phone.full.png.
- No text addressed to AI tools was seen. Some market titles on the home page mention Claude models; they are market names only.

### First screen, desktop (polymarket-home.desktop.first.png)
- Header 112 px sticky, two rows: logo, "Predict | Perps", a 480 px search field, blue pill pointing to a regional site (216x32), help, menu; then a category strip (Trending, Combos, Breaking, New, Live with red dot, Politics, Sports, ...) with a scroll arrow and "More".
- Featured carousel (about 906 px) holding a LIVE game: team badges, score "10 - 9", red "Q4 - 12:58", two team buttons, spread and total selectors, a live two-line price chart with current percentages, a floating "+ $97" trade ticker, volume. Right column: "Breaking News" (3), "Hot topics" (5 with dollar volume), "Explore all". Then "All markets", topic chips, a 4-column card grid.
- A visitor can press a price right away. Many competing actions (dozens).
- The market card: thumbnail, 14 px title, up to 2 outcome rows (name, percentage, small Yes/No 40x27) or two 163x40 buttons, footer with volume, "LIVE" or game time, bookmark. Binary cards have a half-circle percentage gauge.

### First screen, phone (polymarket-home.phone.first.png)
- Header 104 px sticky: logo, blue pill, scrolling category tabs.
- Swipe carousel of featured cards with dots, "All markets" + filter button, scrolling chips (32 px high), full-width market cards.
- Fixed bottom bar 60 px: Predict, Perps, Search, More (icon over label). Header plus bar leave 680 of 844 px.

### Market page (polymarket-market.*)
- Desktop: left column 922 px: thumbnail, breadcrumb, H1 24 px / 600, date chips, legend, line chart, range buttons (1H 6H 1D 1W 1M ALL), outcome rows 72 px (name + volume, large percentage with change, "Buy Yes 0.7c" and "Buy No 99.4c" 136x48), Rules, comments, FAQ. Right: a sticky ticket 372 px wide: Buy/Sell tabs, Yes/No, "Amount $0", quick-add +$1 +$5 +$10 +$100, a full-width blue "Trade", and "By trading, you agree to the Terms of Use". The ticket is shown complete to a signed-out visitor. The title block also sticks (922x72).
- Phone: title, date chips, legend, full-width chart, volume and range buttons, then each outcome as a block: name and volume left, large percentage right, two 173x44 buttons below. No ticket on the page; bottom bar stays.

### Leaderboard (polymarket-leaderboard.*)
- Desktop: H1 32 px with an info button (says what profit/loss includes), tabs Predictions/Perps/Combos, a segmented control Today/Weekly/Monthly/All (36 px), a category dropdown, a "Search by name" field, sortable columns. Sticky right card 380x600 "Biggest wins this month" (name, market, stake -> payout in green).
- Columns: rank, 40 px avatar (medal ribbon for 1 to 3), name, Profit/Loss, Volume (smaller grey). Rows 89 px with hairline dividers. 20 rows per page, numbered pagination. No own-rank row visible signed out.
- Phone: period becomes a dropdown, the Volume column is dropped and "Profit/Loss" becomes a sort dropdown, addresses truncate with "...", row height stays 89 px (only about 5 rows visible), the side card becomes a floating pill "Biggest wins" (147x48) above the bottom bar, where it covers part of row 5.

### Navigation
- Desktop: two-row sticky top bar. Phone: top bar + scrolling category tabs + 4-item bottom bar.

### Visual system
- White background, near-black text lab(15.5), two greys lab(47.7) and lab(60.3), chip and segment fill about rgb(244,245,246). Blue = primary action; green and red = Yes and No, as 9 to 15% tints with colored text, solid when selected; red dot = live.
- Inter (`interCore`) and `PM Geist Mono` for a few numbers. Sizes 12, 13, 14, 16, then 24/28/32. Radius: full pills for header button and chips, 7.2 px on Yes/No, 9 to 12 on controls and cards. Dense, flat, hairline borders.

### How it is built
- Next.js (`nextFlight`). Scripts 217 to 327, stylesheets 6 to 11. About 855 root custom properties (`--border`, `--color-neutral-*`, `--color-pk-*`, `--shadow-pps-minimal`, `--font-weight-pps-strong`), Tailwind variables (`--tw-*`). DOM page, no large canvas.

### Problems seen
- tap <44: 145 of 182 (home), 190 of 229 (market), 62 of 84 (leaderboard). Home card Yes/No buttons are 40x27.
- Off-screen carousel controls stay in the DOM with negative x positions (home desktop JSON).

### Worth taking / avoiding
- Take: the live state on the lobby's first screen (score, clock, moving chart, ticker) (polymarket-home.desktop.first.png).
- Take: showing the full action panel to a signed-out visitor with quick-amount chips (polymarket-market.desktop.first.png).
- Take: phone leaderboard rules: drop a column, turn segments into dropdowns (polymarket-leaderboard.phone.first.png); and a 4-item bottom bar.
- Avoid: 89 px leaderboard rows on a phone, 27 px bet buttons, a floating pill over rows.

---

# Part 2. Poker table screens from App Store listings

## Captured
| Label | URL | Desktop | Phone |
|---|---|---|---|
| appstore-pokerstars | https://apps.apple.com/us/app/pokerstars-play-money-poker/id606944207 | rendered | refused (ERR_ABORTED, 301, blank page) |
| appstore-fanduel-pokerstars | https://apps.apple.com/us/app/fanduel-poker-pokerstars/id6746925342 | rendered | refused, same |
| appstore-wsop | https://apps.apple.com/us/app/wsop-texas-holdem-poker-game/id719525810 | rendered | refused, same |
| appstore-888poker | https://apps.apple.com/ca/app/888-poker-texas-holdem-online/id534130702 | rendered | refused, same |
| appstore-zynga | https://apps.apple.com/us/app/zynga-poker-texas-holdem/id354902315 | rendered | refused, same |

The phone refusals were not worked around. No GGPoker page was captured. The screenshots are about 210 px wide on the listing; I cropped and enlarged them from the captures (`crop-pokerstars-table.png`, `crop-fanduel.png`, `crop-wsop.png`, `crop-888.png`, `crop-zynga.png`). Enlarging adds no detail: large elements and button labels are readable, small text is not. Only the first 2 to 4 screenshots of each listing are visible. They are publishers' marketing images and may differ from the shipped app. All sizes in this part are estimated from the pictures, as a share of the in-app screen width.

## PokerStars play money (crop-pokerstars-table.png): the clearest table
- Portrait. 6 seats: top center, upper left and right, middle left and right, hero bottom LEFT (not center), outside the felt.
- Table: a tall rounded "stadium" about 90% of screen width; green felt, dark rail, dark grey surround, faint brand mark in the middle.
- Opponent seat: round avatar with a black plate over its lower half (name, then stack), two card backs peeking behind the avatar. Plate about 20% of width.
- Board: three cards in the LOWER half of the felt, each about 12% of screen width, large rank at top left and large suit below. Pot "264,000" in a small dark label right above the board, plus a chip pile with the same number near the top of the felt. Dealer button beside its seat.
- Hero: two face-up cards, each about 13% wide, overlapping the top of the hero plate.
- Sizing row (above the buttons, right of the hero plate): value box "30K", red minus, slider with a red thumb, red plus. No pot-fraction presets on this screen.
- Action row: three equal buttons filling the width, each about 30% wide and at least 16% of width tall: "Fold", "Check", "Bet 30,000" (label over amount). All three are the same red.
- Top bar: menu circle, a mini-card tab for the current table, a plus circle (add a table).

## FanDuel Poker: PokerStars, real money (crop-fanduel.png)
- Same skeleton in the "Spin & Go" shot: portrait, tall stadium table, two opponents at upper left and right, hero bottom CENTER with cards above the plate. Pot label "Pot: 1,375" at center.
- Action row identical: "Fold", "Check", "Bet 30,000", three equal red buttons. A small line above them at the left shows the hand strength ("One pair - 2s"). An emoji button and a chevron sit just above on the left. A top bar has menu, logos and "Exit".
- Lobby shot: header with logo, "Log In" (outline) and "Join Now" (green); a scrolling pill row (Search, Cash Games, Casino...); promo banners; "Featured" with "View all"; bottom tab bar with 5 icons (Home, Promotions, Casino, Blackjack, Spin & Go). No cash-table list with stakes and seats is shown.

## 888poker (crop-888.png)
- Portrait, tall oval table, seats around the sides with avatar, name and stack in money. Current-table mini-card tab at top left.
- Right edge: a vertical column of bet presets "MAX", "66%", "33%" and a "+" control, within thumb reach.
- Hero bottom left with face-up cards; a round countdown badge ("13", "+30") near the hero; a hand-strength line ("High Card: Ace").
- The fold/call/raise buttons are hidden behind the marketing overlay: not judged.
- Lobby shot: header with menu, logo, avatar and balance; a banner with "Get your seat!"; "Get in the game"; a 2-column grid of game-type tiles, each with an info "i" (Blast, Mystery Bounty, Tournaments, Hold'em, Omaha, Snap). Game type first, not a table list.

## WSOP (crop-wsop.png)
- Portrait, but the table is wider than the screen in the art; large 3D avatars, dealer figure with a "Tip dealer" button.
- Seat: big round avatar, league shield badge, name, stack, level star, gift icon. Bets in cream tags with a chip ("100K"). Winner gets a glow and a "WINNER!" tag. Acting tag "Call" above a seat. Pot with a chip icon.
- One video frame shows a row "CALL", "FOLD", "RAISE" in dark buttons with a small indicator bar on each; CALL is lit. Inferred: these are pre-action toggles. No sizing control and no lobby are shown.
- The other three shots are cropped hero art, so card-to-screen proportions from them are not reliable.

## Zynga Poker (crop-zynga.png)
- LANDSCAPE, unlike the other three. 5 players: dealer at top center, two upper seats, two lower side seats, hero bottom center with a green timer ring around the avatar.
- Red felt. Board cards are small, each about 5% of screen width; pot chip and amount above the board; each bet as chip + amount in front of the seat.
- Actions bottom right as three ROUND icon buttons with labels above: "Fold" (red X), "Call" (teal, amount inside), "Raise" (gold chevron), each about 4% of width. "Show" toggle left of the hero; menu and chat bottom left. Stacks are tiny text.
- Raise panel (video frame): a right-side drawer with the total at the top ("$400M"), stacked outline pills "ALL IN", "FULL POT", "1/2 POT", "+" (and a second round button below), a vertical chip-stack slider topped by "ALL IN", "Confirm" at the bottom. Over the board a banner asks "CALL For $180M?".

## Common to the poker screens
- Portrait is the norm for the three operator-style apps (PokerStars, FanDuel, 888); Zynga is landscape.
- A tall table that uses nearly the whole width; hero at the bottom; hero cards face up and at least as large as the board cards.
- Order is Fold, Check or Call, then Bet or Raise with the amount written on the button (PokerStars, FanDuel, Zynga; WSOP's frame differs: Call, Fold, Raise).
- Sizing sits directly above or beside the raise button: slider with minus and plus (PokerStars), vertical percent presets (888), drawer with presets and vertical slider (Zynga).
- Money-mode lobbies lead with game type and promotions; none of the visible shots shows a row-by-row table list.

---

# Cross-site

## Shared patterns
1. The product is on the first screen: a lobby grid (lichess-home), a board (chesscom-home, chesscom-play), a live game with score and chart (polymarket-home). Sign-up is a header button, not a gate.
2. One lobby of a few large choices first; long lists come later (lichess-home, chesscom-play, appstore-888poker).
3. Leaderboards: rank or status, identity, one right-aligned number; top 3 marked; filters for type and period above. No page showed an own-rank row to a signed-out visitor.
4. Phone navigation: hamburger (Lichess, Chess.com) or a bottom bar of 4 to 5 (Polymarket, FanDuel app). All keep the header sticky.
5. Every site fails the 44 px tap size widely. It is not a bar to copy.

## Three most useful things for our build
1. Phone table: tall stadium table at about 90% width, hero at the bottom outside the felt with cards at about 13% of width each, board cards about 12%, pot label touching the board, then a sizing row (value, minus, slider, plus) and a full-width row of three equal tall buttons "Fold / Check or Call / Bet or Raise + amount" (crop-pokerstars-table.png, crop-fanduel.png). Add percent presets as in crop-888.png. Inferred: our own colors should set Fold apart from Bet; PokerStars uses one red for all three.
2. Signed-out home: a watchable live table or a tile lobby with live counts above the fold, the whole set of choices within one phone screen (lichess-home.phone.first.png, lichess-tv.phone.first.png, polymarket-home.desktop.first.png).
3. Leaderboard: 48 px rows (chesscom-leaderboard), rank + name + one number on phone with secondary columns dropped, period and type filters above (polymarket-leaderboard.phone.first.png), and the board itself first on the page, not after an online-players list (the fault in lichess-leaderboard.phone.first.png). A pinned own-rank row is our own addition; no capture shows one.
