# Teardown: crypto casinos (captured 2026-12-25, signed out)

Capture files (screenshots and structure dumps) are kept outside this repository; file names below refer to them. Names are `<label>.<desktop|phone>.<first|full>.png` and `<label>.<viewport>.json`. Sizes are CSS px from the JSON. "Inferred" marks anything not seen directly.

Two limits apply to everything below:

- No site showed a poker table. No seat layout, card size on a table, or poker action bar was seen. Stake's Poker page lists game tiles only.
- On Stake desktop the page scrolls inside an inner container, so `full.png` equals the first screen (900 px). Stake's below-the-fold content comes from the phone captures. The capture tool found no decline button on any site, so there are no `first-clean` images.

## Block summary

| Site | Result |
|---|---|
| stake.com | Renders. A region modal appeared on one page only (`stake-fair.phone`). |
| rollbit.com | Cloudflare check, HTTP 403, desktop and phone. Stopped there. |
| shuffle.com | Region modal on every page, content blurred behind it. |
| bc.game | Region modal on every page, content dimmed behind it, partly readable in `full.png`. |
| roobet.com | Region modal on every page. Desktop content readable behind it; phone modal covers the whole screen. |

Nothing was dismissed, clicked or bypassed. Behind a modal, `full.png` shows the parts of the page below the fixed overlay; that is what was read.

---

## 1. Stake (stake.com)

### Captured

| Label | URL | Desktop / phone |
|---|---|---|
| stake-home | https://stake.com/ | both rendered |
| stake-lobby | /casino/home | both |
| stake-game | /casino/games/mines | both |
| stake-poker | /casino/group/poker | both |
| stake-rg | /responsible-gambling (landed on /responsible-gambling/stake-smart) | both |
| stake-fair | /provably-fair/overview | desktop rendered; phone showed the region modal over the page |
| stake-deposit | /?tab=deposit&modal=wallet | both: sign-in wall |

The phone fairness URL was rewritten to add the visitor's region and `modal=restrictedRegion`.

### First screen, desktop (`stake-home.desktop.first.png`)

- Left: a sidebar 260 wide. A pill holds collapse, Home, Casino and Sports icons; below it a second panel holds the menu.
- Top: header 81 high with logo, "Sign In" (89x44, grey) and "Register" (99x44, blue).
- Hero card 1094x375: headline (32px/600), "Register" (350x44), "Or Continue With" and three 111x44 buttons (Google, Facebook, Kick).
- Two 48-high bars: "Casino 43,863 playing" and "Sports 11,961 betting".
- Search field 1094x50 with a "Ctrl + K" hint.
- "Trending Sports" row of eight 124x166 tiles with 32x32 previous and next buttons.
- Cookie card 500x164 fixed at bottom left, "Accept" only.
- First action: Register, shown twice. Competing actions: Sign In, three social buttons, two activity bars, search, tiles.

### First screen, phone (`stake-home.phone.first.png`)

- Header 60 high, fixed: logo, Sign In, Register (both 44 high).
- Hero 367x550 with art, headline (28px), full-width Register (335x44), social buttons.
- Cookie card 390x188 fixed, over the social buttons.
- Bottom navigation 69 high, fixed: two floating pills, icons only, no labels. Home, Casino, Sports, then For You, Chat, Search, Menu (36x36 each).
- Fixed layers take 60 + 188 + 69 = 317 of 844 px (the card and bar boxes abut).

### Navigation

- Desktop: left sidebar, context-sensitive. Home level: Casino, Sports, Promotions, Challenges, VIP Club, Affiliate, Sponsorships, Responsible Gambling, Blog, Forum, Live Support, grouped under "Rewards" and "Inside Stake" (`stake-home.desktop`). Inside Casino the same panel swaps to a back arrow plus Casino Home, Saved Games, Following, Continue Playing and so on (`stake-lobby.desktop`). Rows are 232x40 with a full pill radius; the active row has a lighter fill.
- Phone: top bar for auth plus the icon bottom bar. The footer is six accordions: Casino, Sports, Support, About Us, Payment Info, FAQ (`stake-home.phone.full.png`).

### Visual system

- Backgrounds: page rgb(18,23,27); panels rgb(25,31,36) and rgb(34,42,48); secondary buttons rgb(52,64,72) and rgb(62,75,85).
- Blue rgb(20,117,225) is used for the primary action (Register, Bet). Green rgb(0,234,183) is the live "playing" dot.
- Text: rgb(240,242,244) primary, rgb(155,176,193) muted. No borders on cards; fields have a 1px grey border.
- Font: proxima-nova throughout; "JetBrains Mono" for the formula block on the fairness page.
- Sizes: 12, 14, 16, 20, 24 or 32px. A very short scale.
- Shapes: buttons 44 high with radius 12; segmented tabs and nav rows are full pills (999px).
- Density: medium; tiles gap about 15.

### How it is built

- Svelte (class hints). DOM for the game: Mines tiles are DOM controls (96x96 desktop, 62x62 phone, radius 12), with no large canvas on the game page.
- A canvas 1094x375 sits over the home hero (falling snow, inferred).
- 13 to 15 scripts; 84 to 170 stylesheet and style elements.
- 1563 root custom properties (2119 on the game page), prefixed `--edge-` and `--color-`. Useful: `--edge-radius-full: 999px`, `--edge-border-width-strong: 2px`, `--edge-color-surface-fg-subtle: #9bb0c1`, `--edge-color-state-hovered: #f0f2f40d`, `--edge-scale-28`, `--ease-in`.
- Third parties seen: Google Tag Manager, Intercom, useinsider, Cloudflare insights.

### Product pages

- **Lobby** (`stake-lobby`): three promo cards, search, a horizontal pill tab row (Casino Home, My Casino, Only on Stake, New Releases, Stake Originals, Slots, Live Casino), then carousels. Eight tiles per row on desktop, three and a sliver on phone, so the cut tile shows it scrolls. Each tile has a "1,634 playing" line. The whole tile is the action; there is no per-tile button.
- **Poker list** (`stake-poker`): title banner, search, "Filter: Publishers" and "Sort: Popular" (40 high), grid of eight per row on desktop, three on phone. Unavailable live-dealer tiles are dimmed.
- **Game page, desktop** (`stake-game.desktop.first.png`): a control column about 300 wide on the left, board on the right. Order: Manual / Auto pill, bet amount with joined "½" and "2x" buttons (45x42, 50x42), slider, primary "Bet" (276x44), disabled secondary "Random Pick", profit field. A strip under the board holds a "Fairness" button at right.
- **Game page, phone** (`stake-game.phone.first.png`): board first, then the full-width "Bet" (343x44), then the amount and settings below it. The primary action is above its settings.
- **Live feed:** tabs "My Bets / All Bets / High Rollers" (44 high pills) over a Game / Payout table with a rows-per-page selector (`stake-lobby.phone.full.png`, `stake-poker.desktop.first.png`).
- **Wallet** (`stake-deposit`): signed out there is only a small dialog, "Wallet" / "You need to be signed in to do that...", with Sign in and Register (44 high). No deposit information is public here. The close button is 20x28.
- **Fairness** (`stake-fair.desktop.first.png`): a left sub-menu 187 wide with 48-high rows (Overview, Implementation, Conversions, Game Events, Unhash Server Seed, Calculation); a text column with one formula block and a third-party verifier link. On phone the sub-menu becomes a back button plus a dropdown (44 high).
- **Responsible gambling** (`stake-rg`): linked from the sidebar as a first-level item, and from the footer line on phone (gamblingtherapy.org). Left sub-menu (Stake Smart, Recognise the Signs, FAQ's, Self-Assessment, Budget Calculator), a mission statement, six tip cards in a 3x2 grid, then long sections on loss, wager and deposit limits, product exclusion, self-exclusion, break in play, account closing and help organisations (`stake-rg.phone.full.png`, 10942 px).

### Problems seen

- Phone tap targets under 44: home 24 of 46, lobby 70 of 123, game 43 of 79, responsible gambling 38 of 45. The bottom bar icons are 36x36; social icons 24x24.
- Game page phone: Repeat 56x16, Clear 47x16.
- Cookie card covers controls on every phone first screen (on the game page it hides the bet amount field) and offers no decline.
- `metaViewport` sets `maximum-scale=1, user-scalable=no`, which blocks pinch zoom (all Stake JSON).
- No sideways scroll (overflowX 0).

### Worth taking / avoiding

- Take: one blue reserved for the primary action on a neutral dark ramp (`stake-home.desktop.first.png`).
- Take: phone game layout of board, then primary action, then settings (`stake-game.phone.first.png`).
- Take: Fairness button on the game itself, and a fairness page with a short sub-menu (`stake-game.desktop.first.png`, `stake-fair.desktop.first.png`).
- Take: responsible gambling as a first-level menu item (`stake-home.desktop.first.png`).
- Avoid: unlabeled 36 px bottom-bar icons, zoom lock, accept-only cookie card over controls (`stake-home.phone.first.png`).
- Avoid (push to play): promo cards at the top of the lobby ("2x VIP Progress", "Weekly Raffle ... $75,000"), "2x VIP" badges, live "playing" counts on every tile (`stake-lobby.desktop.first.png`).

---

## 2. Rollbit (rollbit.com)

- **Captured:** https://rollbit.com/ , `rollbit-home`, desktop and phone. Both blocked: HTTP 403, a white Cloudflare page "Performing security verification" with a "Verify you are human" checkbox and a Ray ID. No other page was requested.
- **Seen on the block page:** on phone the checkbox widget is clipped (label wraps into "Verify / you" and is cut off) in `rollbit-home.phone.first.png`.
- Nothing about the site itself can be reported.

---

## 3. Shuffle (shuffle.com)

### Captured

| Label | URL | Result |
|---|---|---|
| shuffle-home | https://shuffle.com/ | region modal, page blurred behind |
| shuffle-rg | /responsible-gambling | HTTP 404 "Page not found", plus region modal. The address was my guess from a footer label, not a link. |
| shuffle-fair | /provably-fair | redirected to `/?modal=AUTH&md-tab=login`: login form plus region modal |

### First screen (`shuffle-home.desktop.first.png`, `shuffle-home.phone.first.png`)

- Desktop: a centred card 540x556 over a blurred lobby. Flag art, a message that the site is not available in the visitor's region and points to a regional sister site, one purple button to that site (about 460x48), four round social icons. A red toast at top left saying the site is not available in the visitor's region.
- Phone: the same content as a bottom sheet from y=301 to 844, full width, with the toast above it.
- Behind the desktop modal (blurred): sidebar 240 with a Casino / Sports toggle and search, three promo banners in a row, a category tab row, tile carousels.

### Navigation

- Desktop: left nav 240, sticky header 76 with Login (67x40) and Register (85x40).
- Phone: header 76, sticky bottom bar 52 high with Menu, Search, Chat, Rewards, Sport (from JSON; hidden under the sheet in the pictures).
- Footer columns Support / Platform / Policy / Community. "Provably Fair" under Platform, "Game Responsibly" under Support, "Responsible Gambling" under Policy, 18+ and licence marks (`shuffle-home.phone.full.png`).

### Visual system

- Backgrounds rgb(18,20,24) and rgb(25,28,33); category tab fill rgb(49,54,64).
- Purple rgb(119,23,255) primary; lighter rgb(136,108,255) accent. Muted text rgb(130,137,152) and rgb(172,181,194).
- Fonts: Aeonik for body, Countach for display. Sizes 12, 14, 16, 20, 22, 26, 30px.
- Buttons 36 to 48 high, radius 6.

### How it is built

- Next.js (`__NEXT_DATA__`). 117 to 143 scripts, 28 to 32 stylesheets.
- Many ad and analytics hosts: Sportradar ad serving, Facebook, liftdsp, hypelab, adrsbl, posthog, Google Tag Manager.
- 196 root properties, a readable token set: `--surface-field: #121418`, `--neutral-2: #191c21`, `--fill-hover: #21242b`, `--color-primaryNeonPurple: #7717ff`, `--color-gray200: #acb5c2`, `--font-body`, `--text-lg: .875rem`, `--text-h2: 1.625rem`, `--spacing-md: .75rem`, `--shadow-resting`, `--z-mobile-nav`, `--z-desktop-nav`, `--side-panel-width: 22.5rem`.

### Product pages

- Behind the phone modal (`shuffle-home.phone.full.png`): three-tile carousels with 30x30 arrows, a tournament card (prize "$20,000", countdown "2d 6m 29s", top ranks with multiplier and prize, "View Details"), SEO text behind "Show More".
- Login (`shuffle-fair.phone.full.png`): a bottom sheet with a drag handle, Register / Login tabs, two fields about 48 high, full-width primary button, then Google, LINE and Telegram buttons.
- No lobby detail, game, cashier or safety page could be read.

### Problems seen

- Phone tap targets under 44: 148 of 358 on home. Footer links are 16 high, carousel arrows 30x30.
- Stacked overlays on the phone home: header, toast, region sheet, cookie card (350x140), bottom bar.
- The fairness address leads a signed-out visitor to a login form.

### Worth taking / avoiding

- Take: region or blocking message as a bottom sheet on phone and a centred card on desktop, with one action (`shuffle-home.phone.first.png`).
- Take: a small named token set (surface, hover fill, text sizes, z-layers) (JSON).
- Avoid: a fairness address that ends at a login wall (`shuffle-fair.desktop.first.png`).
- Avoid (push to play): tournament countdown with prize money, promo banner row above the games (`shuffle-home.phone.full.png`, `shuffle-home.desktop.first.png`).

---

## 4. BC.Game (bc.game)

### Captured

| Label | URL | Result |
|---|---|---|
| bcgame-home | https://bc.game/ | region modal; lobby readable dimmed |
| bcgame-fair | /help/provably-fair | region modal; desktop text readable |
| bcgame-rg | /help/responsible-gambling (landed on /responsible/faq) | region modal; desktop text readable |

### First screen (`bcgame-home.desktop.first.png`, `bcgame-home.phone.first.png`)

- Desktop: sidebar 240, header 60 (search, Sign In 96x40, green Sign Up 96x40, chat, currency "USD"), hero "JOIN THE UNTAMED" with Sign Up (248x40), Google and Telegram, a "Recent Big Wins" ticker of 56-wide game thumbnails with names and dollar amounts, Casino and Sports cards, then product cards (Poker, BC Rips, Lottery, Futures, Bingo). Centre modal about 428x606: country code, the refusal text, which also tells the visitor to check their VPN connection, and "Live Support".
- Phone: header 51, hero 390 wide, then a bottom sheet with a drag handle from about y=286.
- A radio list (10 / 20 / 30) is drawn open over the logo at top left on desktop; on the fairness page a list of game names does the same.

### Navigation

- Desktop: sidebar with app, deposit-bonus and token-price cards first, then Casino (BC Originals, Slots, Live Casino and more), Sports, Predictions, Lottery, Promotions, VIPClub, Forum, Provably Fair, Responsible Gambling, Blog (`bcgame-fair.desktop.json` nav).
- Phone: header plus fixed bottom bar 65 high: Menu, Explore, Casino, Sports, Chat (JSON).
- Footer: six columns; "Fairness", "Gamble Aware" and "Responsible Gambling" under Support/Legal; a "Gaming Responsibilities" logo strip with 18+ (`bcgame-home.desktop.full.png`).

### Visual system

- Backgrounds rgb(35,38,38), rgb(41,45,46), rgb(50,55,56), rgb(58,65,66).
- Green rgb(44,217,125) for primary buttons, with black text.
- Font avertastd. Desktop sizes 10, 12, 14, 16, 18, 22, 24px. Phone sizes are fractional (12.6977, 14.5116, 9.06977, 10.8837px), which suggests rem scaling by viewport width (inferred).
- Buttons 40 high desktop, 29 to 44 phone; radius 8 (5.4 to 7.3 on phone).

### How it is built

- No framework hint. 9 to 11 scripts, 5 to 18 stylesheets, hosts: own domain, Cloudflare insights, a gamecheck seal.
- 77 root properties: Tailwind (`--tw-*`) and icon sprite images (`--gameicon-*`, `--menuicon-*`). No useful colour tokens in the captured 40.

### Product pages

- Lobby (`bcgame-home.desktop.full.png`): rows of eight portrait tiles with a player count badge, "All" plus arrows per row, a scroll position bar under each row.
- Lottery cards: jackpot figure, green "Bet Now", "Next Draw Starts in 00h : 00m : 18s".
- Deposit information: a "Pay Your Way" band with local bank logos and coin icons.
- Live feed: "Latest Bet / High Roller" tabs; columns Game, Player, Bet Amount, Multiplier, Profit on desktop; phone drops Bet Amount. Still a spinner at capture time, in a fixed tall box.
- Fairness (`bcgame-fair.desktop.full.png`): "Help Center" with a left list 240 wide, a game selector, a worked example with real hashes and arithmetic, and a "Validate" button (160x40).
- Responsible gambling (`bcgame-rg.desktop.full.png`): left list FAQ's, Self-Assessment, Gambling Limits, Self-exclusion, Budget Calculator; body says self-exclusion locks the account for at least 6 months and a 7-day cooling-off is available, both through support. On phone the list becomes a dropdown.

### Problems seen

- Phone: 60 of 176 targets under 44 on home; category links are 16 high.
- Text at about 9px on phone.
- Open dropdown lists overlapping the logo.
- Cookie card with "Accept" only.

### Worth taking / avoiding

- Take: a fairness page that works one real example step by step and ends in a verify button (`bcgame-fair.desktop.full.png`).
- Take: drop a secondary column in the activity table on phone rather than scrolling sideways (`bcgame-home.phone.full.png`).
- Avoid: sidebar topped by "DEPOSIT DASH Up to $5,008.00 + 1500 Free Spins", lottery countdowns with "Bet Now", a big-wins ticker above the games (`bcgame-home.desktop.first.png`, `bcgame-home.desktop.full.png`).
- Avoid: a fixed viewport-fraction type scale that lands near 9px.

---

## 5. Roobet (roobet.com)

### Captured

| Label | URL | Result |
|---|---|---|
| roobet-home | https://roobet.com/ | region modal; desktop page readable behind |
| roobet-fair | /fair | same |
| roobet-rg | /responsible-gambling | same |

### First screen

- Desktop (`roobet-home.desktop.first.png`): sidebar 220, header 72 (search, Login, yellow Register, chat), hero with athletes beside a sign-up panel: "Register Now" (359x48), "Or continue with" Google and **Metamask** (172x36 each). A countdown promo ("Draws in 11d 4h"), then Casino and Sports cards. Modal about 875x300 centred: "Sorry, Roobet isn't available in your region", one button to a merchandise shop.
- Phone (`roobet-home.phone.first.png`): the modal takes the full 390x844: art, headline, one button.

### Navigation

- Desktop: collapsible accordion sidebar: Casino (13 sub-items, one tagged LIVE), Sportsbook, Predictions, Roo Jackpots, Live RTP, Promotions, Refer & Earn, Redeem, VIP Club, Live Support. Rows about 36 high.
- Phone: header 56, fixed bottom bar 60 with Menu, Search, Casino, Sports, Chat (JSON).
- Footer: Casino (includes "Fair"), Sportsbook, Policies (includes "Responsible Gambling"), Promos, Support ("Roo Responsibility"), Community, accepted-currency chips, licences, a responsible-gambling badge group with 18+. Accordions on phone.

### Visual system

- Backgrounds rgb(9,12,29), rgb(25,25,57), rgb(44,40,82), rgb(70,62,122).
- Purple rgb(120,65,238); yellow (`--roo-colors-secondary-main: #ffce00`) for Register; green for winning payouts, muted for zero.
- Muted text rgb(151,137,205) and rgb(180,166,226).
- Font Excon. Sizes 12, 14, 16, 28, 36, 44px, with 7.74 to 11px also present on home.
- Buttons 32 to 48 high, radius 12; seasonal snow drawn on buttons and light strings over the page.

### How it is built

- 208 root properties under `--roo-`: `--roo-colors-primary-600: #6838ce`, `--roo-colors-neutral-100: #f2eeff`, `--roo-spacing-2: 16px`, `--roo-spacing-0.5: 4px`, `--roo-durations-normal: .2s`, `--roo-durations-slow: .3s`, `--roo-easings-ease-in`, `--roo-sizes-breakpoint-sm: 375px`, `--roo-sizes-breakpoint-xl: 1484px`.
- 24 to 29 scripts, 9 to 12 stylesheets; Intercom, Google Tag Manager, several ad trackers.

### Product pages

- Lobby (`roobet-home.desktop.full.png`): seven tiles per row with "View All" and arrows; sports as five wide chips; a jackpot block ("$389,769.04", three smaller tiers, recent winners, "Join Now").
- **Activity table:** tabs All / High Wins / Lucky Wins; columns Game, Username, Time, Wager, Multiplier, Payout; rows 40 high; sticky header cells 44 high; many names shown as "Hidden" with a rank badge. Phone keeps only Game and Payout.
- Fairness (`roobet-fair.desktop.full.png`): title, a horizontal tab per game (48 high, running past the right edge with an arrow), short explanation, then the live table.
- Responsible gambling (`roobet-rg.desktop.full.png`): one long numbered document, "Last changed" date, H2 at 44px (36 phone): problem gambling, signs, control tips, minors, self-exclusion (24-hour cooldown first, then by section or whole site, up to 5 years or permanent), contacts. The live bets table follows the policy on the same page.
- Deposit information: only the accepted-currency chips in the footer.

### Problems seen

- Phone tap targets under 44: home 114 of 173, responsible gambling 72 of 83.
- `roobet-rg.phone`: the layout is 408 wide on a 390 screen (image and fixed layers measure 408), so content is wider than the phone.
- Text down to 7.74px (home JSON).
- On phone the modal hides the responsible-gambling and fairness pages entirely.

### Worth taking / avoiding

- Take: a wallet button as a sign-up option beside the main action (`roobet-home.desktop.first.png`).
- Take: the activity table with 40 px rows, sticky header, "Hidden" names, two columns on phone (`roobet-fair.desktop.first.png`, `roobet-home.phone.full.png`).
- Take: a dated safety policy with concrete self-exclusion steps (`roobet-rg.desktop.full.png`).
- Avoid: live bet amounts printed under the safety policy (`roobet-rg.desktop.full.png`).
- Avoid: jackpot counter with "Join now for a chance to win!", draw countdown, winners ticker, seasonal decoration on buttons (`roobet-home.desktop.full.png`).

---

## Across the group

### Shared patterns

1. Desktop: a left sidebar (220 to 260 wide) plus a top bar (60 to 81) holding only auth and a few utilities. Signed-out balance and wallet controls were not visible on any of the four.
2. Phone: top bar with two auth buttons plus a fixed bottom bar (52 to 69) with 5 to 7 items, one of which opens the full menu. Chat is in the bar on all four.
3. Dark neutral or tinted ramp of three or four surface steps, separated by fill rather than borders, and one saturated colour for the primary action.
4. Lobby as horizontal carousels of portrait tiles with "View All" and arrows.
5. A live bets table near the bottom of the lobby, with tabs and fewer columns on phone.
6. Fairness and responsible gambling are linked from the footer (Stake and BC.Game also from the sidebar), and are laid out as help pages with a sub-menu that becomes a dropdown on phone (Stake, BC.Game).
7. Many tap targets under 44 px on phone, mostly footer links, social icons and row links.

### Patterns built to push play (avoid)

Jackpot counters, countdowns (lottery, draw, tournament), big-win and recent-winner tickers, deposit-bonus cards inside the navigation, VIP-progress boosts and raffle cards above the games, player counts on every tile, seasonal animation.

### Three most useful things for our build

1. **Phone order on the play screen:** board, then the primary action at full width and 44 high, then amount and presets (`stake-game.phone.first.png`). Keep amount shortcuts joined to the amount field (`stake-game.desktop.first.png`).
2. **Fairness and safety as short sub-menu pages, reachable from the game and the first-level menu:** a Fairness button on the table, one worked example with a verify button, a dropdown sub-menu on phone (`stake-game.desktop.first.png`, `bcgame-fair.desktop.full.png`, `stake-rg.phone.first.png`). Our v1 copy must still say the operator can see live cards.
3. **A compact shell and a quiet activity list:** three surface steps, one primary colour, a labelled bottom bar with 44 px targets (the reference sites miss both the labels on Stake and the size), and a hand-history table with 40 px rows that drops to two columns on phone (`stake-home.desktop.first.png`, `roobet-fair.desktop.first.png`).

## Odd things noticed

- No page text addressed to AI tools or automated readers was seen.
- The BC.Game refusal message suggests checking the VPN connection. Nothing was done about it.
- Stake showed its region block on only one of its captured pages and wrote the visitor's region into that address.
