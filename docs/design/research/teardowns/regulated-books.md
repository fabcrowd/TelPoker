# Teardown: regulated books (2026-12-25)

Capture files (screenshots and structure dumps) are kept outside this repository; file names below refer to them. A name such as `draftkings-home.phone.first` means that `.png`; `.json` is the matching dump. Sizes are CSS px. The phone viewport is 390x844 and its screenshots are 2x. "Measured" means read off the screenshot and divided by the scale (about plus or minus 2 px). "Inferred" marks what I did not see directly.

All pages were signed out. No bet slip was filled, so **stake presets and a typed stake were not seen on any live page**. The only stake entry seen is one DraftKings App Store marketing image.

## 1. DraftKings (sportsbook.draftkings.com)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| draftkings-home | https://sportsbook.draftkings.com | rendered | rendered |
| draftkings-nfl | /leagues/football/nfl | rendered | rendered (shot clipped at 12000 px of 13792) |
| draftkings-rg | https://rg.draftkings.com/ (lands on /sa/) | rendered | rendered |
| draftkings-howtobet | /help/how-to-bet | rendered | rendered |
| draftkings-app | apps.apple.com listing id1375031369 | rendered | blank (navigation aborted, 301) |
| draftkings-apps | /mobile-sportsbook-app (my guessed URL) | site 404 page | site 404 page |

No DraftKings poker page was found in its sportsbook navigation or footer, so none was captured.

### First screen, desktop (`draftkings-home.desktop.first`)
- Header, 64 px, fixed, `rgb(36,36,36)`: product switcher (216x48, radius 14), Home, My Bets, Live In-Game, Rewards, How to Bet, VIP, Pools, Social, More, language and responsible gaming icon buttons (40x40), green "Sign Up or Log In" (149x40, radius 8, 14px/700).
- Three columns: left sport rail 220 px (rows 40 px), main column 798 px (x 236 to 1034), right column 375 px with a sticky light-grey bet slip ("0 BET SLIP", "Your picks will show up here").
- Main, top to bottom: search (798x40, radius 16), promo cards (343x192), refer banner (32 px), league tabs, filter chips (32 px high, radius 50), one featured game card with 6 price buttons, three parlay cards.
- Fixed "Server Time" bar, 34 px, at the bottom.
- First things to do: tap a price, or sign up. Competing actions: sign up, two visible promo buttons plus Details links, the refer banner, 7 chips, 6 prices.

### First screen, phone (`draftkings-home.phone.first`)
- Header 64 px (menu 32x32, logo, responsible gaming icon, green "Log In" 75x32).
- "A-Z Sports" row, 40 px, sticky.
- White "download the app" card, 358x176, with a close X.
- Search 40 px, promo cards, refer banner, league tabs, chips, event title.
- Server Time bar covers the bottom 34 px.
- **No price is visible on the first screen.** The column headers are the last thing above the fold. On `draftkings-nfl.phone.first` the first prices start near y 544.

### Navigation
- Desktop: top bar plus left rail. The How to Bet page adds a second sticky 40 px tab row (`draftkings-howtobet.desktop.first`).
- Phone: hamburger plus "A-Z Sports" dropdown, then horizontally scrolling tabs and chips. **No bottom tab bar and no visible bet slip entry** while the slip is empty (`draftkings-home.phone.first`).

### The event list (`draftkings-nfl.desktop.first`, `draftkings-nfl.phone.first`, `.json`)
- Columns: team (logo, name, live score) on the left, then Spread, Total, Moneyline.
- Price button: desktop **129x48**, phone **69x48**, radius **4**, **2 px gap** both ways, fill `rgba(255,255,255,0.08)`.
- Two lines inside: the line in white, the price in green `rgb(83,211,55)`. A moneyline button has one centred line.
- One game is about **199 px** tall on desktop (column header, two 48 px rows, a footer row with Live/SGP tags, clock and "More Bets").
- Player prop table: one 50 px pitch per player (48 + 2), three price columns, a lock icon in a closed cell (`draftkings-home.desktop.full`, `.phone.full`).
- Secondary markets are collapsed accordions, 48 px apart ("Pass Yards", "Receiving Yards").

### Stake entry (marketing image only: `draftkings-app.shots-crop`)
- The slip is a white card. Each line has the picks on the left, the price on the right and a small "$ 0.00" input under it, right-aligned. No preset buttons are in the image. This is an illustration, not a live screen.

### Visual system
- Page `rgb(0,0,0)`, surfaces `rgb(18,18,18)` and `rgb(36,36,36)`, controls white at 8%.
- Green `rgb(83,211,55)` with black text for primary buttons, and as the price color. Orange `rgb(246,130,76)` for "people placed this bet". Yellow `rgb(246,183,0)` for live scores (the JSON counts it far more often than the screen shows, so other uses are likely hidden).
- Inter for UI, Saira Condensed for display headings, Open Sans on help content.
- Sizes: phone is mostly 10 and 12px (593 and 244 text nodes), then 11, 14, 16 (`draftkings-home.phone.json`). Very dense.

### How it is built
- DOM, no large canvas, no Next, Angular or Nuxt marker. 77 to 84 scripts, about 20 stylesheets (45 to 48 on how-to-bet).
- About 938 root custom properties: a token system such as `--radiusPill: 999px`, `--gutterLayoutGutterXs: 16px`, `--typography...Mobile/Desktop/Responsive`, `--textTextOnAccent`, `--textTextInfo`, and `--animation-duration_MARKET_BOARD__button__animate-odds-update: .75s`. A `--tw-` variable suggests Tailwind (inferred).
- The responsible gaming site is a separate app: 7 scripts, 39 custom properties, `--tw-` variables.

### Responsible gaming (`draftkings-rg.*`)
- Linked from: the "RE" shield icon in every header, the footer "Responsible Gaming" link, and the footer help line.
- Page title "My Budget and Controls". Eleven tool cards: My Budget Builder, Deposit, Spend, Loss, Transaction and Time Limits, Check-Ins, Alerts, Payment Methods, Cool Off, Self-Exclusion. Cards are 280x174 in a 4-column grid on desktop and 342x134 stacked on phone, radius 20, each with an icon and a plus.
- One button, "Log In To Create A Game Plan", then partners, a clickable US state map, "Log In To See Your Stats" beside a phone picture of an activity chart, and three resource rows.
- On phone the 11 cards stack to more than 1600 px (measured), and the map states are targets as small as 4x4 px (`draftkings-rg.phone.json`).

### Cashier
No public deposit page was captured. The only public hint is the "Payment Methods" tool card.

### Problems seen
- Phone tap targets under 44 px: 109 of 221 (home), 189 of 357 (NFL), 61 of 92 (responsible gaming). Examples: "View Terms" 40x12, "SGP" 39x16, carousel arrows 20x20, header icons 32x32.
- The server time bar permanently takes 34 px.
- On the phone home, the app card and promos push all prices below the fold.
- On the phone how-to-bet page a green "How To Bet" dropdown is partly tucked under the tab row (`draftkings-howtobet.phone.first`).

### Worth taking
- The two-line price button, 48 px high with 2 px gaps (`draftkings-nfl.phone.first`).
- Column headers repeated per group, so each row needs no labels (same file).
- The tool list in plain names on one page, with a header icon that always reaches it (`draftkings-rg.desktop.full`).

### Worth avoiding
- An app promo card above the content (`draftkings-home.phone.first`).
- 10px text as the most common size (`draftkings-home.phone.json`).

## 2. FanDuel (sportsbook.fanduel.com)

### Captured
- `fanduel-home`, desktop and phone: **blocked**. HTTP 403 with a card reading "Before we continue... Press & Hold to confirm you are a human (and not a bot)" and a reference ID (`fanduel-home.desktop.first`, `.phone.first`). Nothing else from FanDuel was requested and no other route was tried. FanDuel therefore contributes no findings.

## 3. BetMGM (www.betmgm.com)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| betmgm-home | https://www.betmgm.com (redirects to a state subdomain, /en/sports) | rendered | rendered |
| betmgm-rg2 | a state subdomain, /en/p/about-us/responsible-gaming-gamesense | rendered | rendered |
| betmgm-help | a state help subdomain, /en | rendered | rendered (menu only) |
| betmgm-pokercashier | poker.betmgm.com/en/blog/poker-guides/online-poker-deposit/ | rendered | rendered |
| betmgm-pokerapp | apps.apple.com listing id1247764998 (a state-specific listing) | rendered | blank (navigation aborted) |
| betmgm-app | apps.apple.com listing id1430875409 | rendered | blank (navigation aborted) |
| betmgm-poker, betmgm-pokerguide | www.betmgm.com/en/poker and /p/online-poker-guide | **region gate** | **region gate** |
| betmgm-rg, betmgm-help-rg, betmgm-help-pay | guessed URLs | 404 | 404 |

- The poker URLs redirect to a regional subdomain's /en/engage/lan/geolocator page: "Where are you playing from?" with tabs Sports, Casino, Poker, Racing and a state list (`betmgm-poker.desktop.full`, `.phone.full`). I did not pick a state.
- The capture tool labelled the `betmgm-rg` 404 as "bot check". The picture shows an ordinary "Page not found" page.

### First screen, desktop (`betmgm-home.desktop.first`)
- Header 104 px, sticky: 56 px row (logo with state name, RG badge, Sports, Rewards, search, "Help & Customer Care", outline "Log in" 59x32, gold "Sign up" 68x32) and a 48 px row of sport pills.
- Promo row about 140 px high.
- Three columns: left sport list about 245 px (rows 45 px), main about 765 px, right about 350 px with a Media panel above a "Bet slip | My Bets" panel (empty state "Your bet slip is empty").
- Main: a strip of small game tiles, then the featured game with 6 prices, "Build Parlay" (87x24), then market accordions (748x44).
- First things to do: tap a price, or Sign up.

### First screen, phone (`betmgm-home.phone.first`)
- Header 148 px, sticky: logo, RG badge, Log in, Sign up; "Sports" menu button and search; sport pills.
- One promo banner, a "NFL" title, the small game tiles, then the game card with **all 6 prices visible** (y about 470 to 560).
- Accordions, then a **bet slip bar (50 px, y 734, "0 Bet slip")** and a **bottom tab bar (60 px, y 784: Home, My Bets, Rewards, Account)**, both fixed.
- Fixed chrome is 258 of 844 px, about 31%.

### Navigation
- Desktop: top bar, pill row, left rail, right slip.
- Phone: bottom tab bar of four, a slip bar docked on top of it, and pills at the top. This is the clearest phone shell in the group.

### The event list (`betmgm-home.phone.first`, `.desktop.first`, measured)
- Price button: phone about **52x44**, desktop about **112x44**, radius about 6, **4 px gap**, row pitch 48.
- Line in small grey, price in white. Some buttons carry a green or red border with a corner triangle (inferred: price went up or down).
- Team row: 36 px logo tile, name, score, a possession marker.
- Market accordions are exactly 44 px (`.json`).

### Poker app (marketing screenshots, `betmgm-pokerapp.shots-crop`)
- **Table, portrait:** a tall rounded oval felt (blue for cash, red for spins) filling the width. Six seats: one at the top centre, two on each side, the hero at the bottom centre with two cards, a hand name strip, name and stack. Seat cards are tiny backs beside round avatars.
- **Centre:** "POT: $30.00" above five community cards in one row. Measured against the phone's screen width, one card is about 10% and the row about 54% (roughly 40 and 210 px on a 390 px phone, inferred).
- **Actions:** three small round pot-fraction buttons with the amount under each (labels read as 1/3 or 1/2 pot, 2/3 pot, POT; the image is too small to be sure), above two large round buttons, BET and CHECK. No slider and no typed field are visible in these shots. The preset circles look under 44 px (inferred).
- **Around the table:** menu plus a multi-table strip (current table thumbnail and three "+" slots) at the top, a "+30 secs" time button at the left, small icons in the bottom corners, and for spins a prize pool and blind level line.
- **Poker lobby:** a balance tile ("$0 USD") beside message and trophy buttons; a large "Cash games" tile, then a 2x2 grid: Spins, Tournaments, Sit & Go, Fast Forward.
- **Tournament lobby:** header with "Bonus $1,000" and "Deposit" pills; sort and filter icons; All/CPP tabs; white row cards, each with "Registering, starts in 30 Mins" on a green chip at the left, the name, players, buy-in and prize pool. Row height about 70 px (inferred).

### Sportsbook app (`betmgm-app.shots-crop`)
- "Deposit" is a gold pill at the top right. A "Bet slip" bar with a "My Bets" button sits above the tab bar. An amount "$50.00" sits at the bottom right near the Account tab, partly covered by video controls (inferred to be the balance).

### Visual system (`betmgm-home.phone.json`)
- Page `rgb(5,5,5)`, surfaces `rgb(27,27,27)`, `rgb(35,35,35)`, `rgb(51,51,51)`.
- Gold `rgb(192,169,113)` with dark brown text for the one primary button; gold outlines on sport pills; light blue `rgb(121,191,255)` for links.
- GT America. Mostly 11px (345 nodes), then 14, 12, 13, 10.
- Buttons are pills (radius 1000), header buttons 32 px high.

### How it is built
- Angular. 39 to 55 scripts, about 100 to 212 stylesheet elements. About 1220 custom properties with semantic names: `--semantic-color-surface-hover`, `--semantic-color-on-primary-base-inverse`, `--semantic-radius-semi-rounded-lg: 12px`, `--semantic-typography-label-sm-font-weight`, `--theme-error`. No large canvas.

### Cashier and help
- `betmgm-pokercashier.desktop.full` is a blog article, not a cashier screen: a plain bulleted list of deposit methods (cards, PayPal, Apple Pay, Play+, e-check, PayNearMe, gift cards, bank transfer, wire) and a stated $10 minimum. Its phone menu is a single "MENU" button.
- The help centre is a plain white three-column tree (topic, article list, text) on desktop and one column at a time on phone (`betmgm-help.desktop.first`, `.phone.first`). The menu has "Payment Methods", "Payments", "Cashier Information" and "Responsible Gaming Limits & Account Status". Those articles were not opened.

### Responsible gaming (`betmgm-rg2.*`)
- Linked from: the RG badge beside the logo, the footer links "Responsible Gambling" and "Time-out", a "Banking Information" link beside them, a green "Always bet responsibly" footer band, and the help centre.
- The landing page is educational (GameSense): its own green tab bar (Welcome, Principles, Play Better, Know the Game, Problem Gambling, Families, State Resources) and six illustrated tiles. **No limit tool is on this page.**
- On phone the GameSense tabs collapse into a second hamburger below the site header (`betmgm-rg2.phone.first`).

### Problems seen
- Phone tap targets under 44 px: 97 of 136 (home), 61 of 70 (responsible gaming). Footer links are 18 px high; Log in and Sign up are 32 px.
- Sideways scroll of 15 px on the phone responsible gaming page (`betmgm-rg2.phone.json`, `overflowX: 15`).
- About 31% of the phone screen is fixed chrome.
- Very large footer (about 2100 px on phone, `betmgm-home.phone.json`).

### Worth taking
- Slip bar docked on the tab bar, with a count badge (`betmgm-home.phone.first`).
- 44 px accordions for secondary content (same file).
- Six prices above the fold despite a promo (same file).

### Worth avoiding
- A responsible gaming landing page with no tools on it (`betmgm-rg2.desktop.full`).
- A region picker that replaces the whole product page (`betmgm-poker.phone.full`).

## 4. bet365 (www.bet365.com)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| bet365-home | https://www.bet365.com (lands on a state subdomain) | loading skeleton only | skeleton at first, content in the full shot |
| bet365-home2 (one retry) | same | **Cloudflare check, 403** | same as above |
| bet365-rg | a state-specific responsible gaming subdomain, /us | rendered | rendered |
| bet365-limits | .../stay-in-control/limit-your-account | rendered | rendered |
| bet365-deposit | help.bet365.com/s/en/my-account/deposit-limits | rendered | rendered |

- The retry showed "Performing security verification, Verify you are human" (`bet365-home2.desktop.first`). Desktop home was left at that. The phone retry was served with status 200 in the same run.
- The help article opened as "Gibraltar content" with a link to switch to the visitor's region. The other pages are a state-specific site.

### First screen, desktop
Not seen. Only the skeleton rendered (`bet365-home.desktop.first`): a green header about 70 px high, a full-width bar, a row of 7 squares and large blocks.

### First screen, phone (`bet365-home2.phone.full`, `.json`)
- The first screenshot is a skeleton with a 5-slot bottom bar (`bet365-home.phone.first`).
- Loaded: header 48 px sticky (logo, RG badge, "Rewards", yellow "Join", "Log In"), search (55 px), sport icon tiles, one offer banner, a 44 px tab row (sticky), "Christmas Gameday" parlay cards, then the game rows.
- Fixed: a cookie panel 232 px high (y 552) and a **bottom tab bar 60 px: Home, All Sports, Live, My Bets, Rewards**. Together that is about a third of the screen. The cookie panel was not dismissed because its choice reads "Essential Only", which the tool does not match.

### Navigation
Phone: top bar for account actions, bottom bar for places. "My Bets" is a tab; no empty slip bar was seen.

### The event list (`bet365-home2.phone.rows-crop`, measured)
- Price button about **57x48**, radius about 4, **4 px gap**, row pitch 52.
- Line in white, price in yellow. No column header inside the card shown.
- Under the two teams: time chip, stream and stats chips, "Stats" button.
- Prop table: player with jersey icon and last-five numbers on the left, three price columns, then "Show more".

### Visual system (`bet365-home.phone.json`)
- Page `rgb(40,40,40)` with `rgb(44,44,44)` and `rgb(17,17,17)` surfaces. Yellow (display-p3 `1 0.875 0.106`) for prices and "Join". Green header, teal accent.
- System font stack with Futura PT Condensed for headings. Mostly 12px, then 10, 14, 13.

### How it is built
- DOM, no large canvas. 244 scripts, 79 stylesheets, 597 custom properties such as `--color-grey1C`, `--b-color-black1F`, `--size-fine-treble: 15px`, icons stored as data-URL variables.
- The help and responsible gaming sites are light (6 to 7 scripts, 2 stylesheets).

### Responsible gaming (`bet365-rg.*`, `bet365-limits.*`, `bet365-deposit.*`)
- Linked from: the RG badge beside the logo, and the footer Help group (Deposits, Withdrawals, Responsible Gaming, Player Protection) plus a help line (`bet365-home2.phone.full`).
- Landing: seven cards, each a name and one sentence: My Activity, Deposit Limits, Spend Limits, Session Limits, Time-Out, Self-Exclusion, Single Wager Limit.
- "Limit Your Account": a sub-tab row (Limits, Recognizing a Problem, Budget Calculator, Track Your Activity, Time-Out, Self-Exclusion, Marketing Preferences), then each limit with a short explanation and its own "Set up ..." button.
- The stated rules: limits run by calendar day, week, month; a decrease applies at once; an increase waits for the current period to end.
- The help article gives six numbered steps (Account Menu, Gambling Controls, Deposit Limits) and says an increase needs a cooling-off and then a second confirm or cancel.

### Cashier
No public cashier page was captured. The footer has "Deposits" and "Withdrawals" links.

### Problems seen
- Slow desktop load (skeleton after more than 10 s), then a bot check.
- Cookie panel covers 232 of 844 px on phone home, help and responsible gaming pages.
- Phone tap targets under 44 px: 19 of 40 (home), 22 of 25 (help article).
- Phone top menu of the responsible gaming site runs off screen (`bet365-rg.phone.first`).

### Worth taking
- One sentence per tool, and the rule for raising and lowering limits stated in plain words (`bet365-limits.desktop.full`).
- Pending increase with Confirm and Cancel (`bet365-deposit.desktop.full`).
- A 48 px price button with 4 px gaps as the row action (`bet365-home2.phone.rows-crop`).

### Worth avoiding
- A consent panel over a third of the screen (`bet365-rg.phone.first`).

## Across the group

Based on DraftKings and BetMGM in full, bet365 on phone only, FanDuel not at all.

- **Rows are the product.** Two stacked sides, then fixed-width price columns. Price buttons are 44 to 48 px high, 52 to 69 px wide on phone, with 2 to 4 px gaps. The button holds the number, so no separate "Join" button is needed.
- **Dark surfaces in close steps, one loud accent** for the primary action (green, gold, yellow).
- **Desktop is three columns** (rail, list, slip). Phone drops both sides.
- **Phone shell differs:** BetMGM and bet365 use a bottom tab bar; DraftKings web does not. BetMGM docks a slip bar on the tab bar.
- **Signed out, no balance shows.** The header holds Log in and Sign up. In app images the signed-in money sits as a "Deposit" pill at the top right or a balance tile in the header.
- **Responsible gaming is reachable from the header** (badge or icon) and the footer. Tools are named cards. Setting one needs a login.
- **Small targets are common** even here: header buttons are 32 px high.

### The three most useful things for our build
1. **Lobby row:** name and stakes on the left, fixed-width numeric columns, one 48 px action cell with a two-line label (for example stakes over seats), a column header once per group, 2 to 4 px gaps (`draftkings-nfl.phone.first`, `betmgm-home.phone.first`).
2. **Phone shell:** a 60 px bottom bar of four or five places, with one docked 50 px bar above it only when there is something live (our case: "your seat at table N"), and keep total fixed chrome well under BetMGM's 31% (`betmgm-home.phone.first`).
3. **Table and bet controls:** a portrait oval with six seats, hero at bottom centre, pot above five cards, three pot-fraction presets above large BET and CHECK (`betmgm-pokerapp.shots-crop`). Make the presets at least 44 px, and add the typed amount ourselves, since no source here showed one for poker.

## Notes on the method
- No page showed text addressed to AI tools or automated readers.
- I opened the screenshots that carry distinct content. Near-duplicates were not all opened one by one (for example FanDuel's full shots, the poker-guide gate that repeats the poker gate, and the blank phone App Store shots). Their logs show the same URL and height as the ones I did open.
- bet365 price sizes, BetMGM price sizes and all app-image sizes are measured from pictures, not from the JSON.
