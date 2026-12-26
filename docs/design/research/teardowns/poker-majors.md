# Teardown: poker-majors (PokerStars, 888poker, partypoker, WSOP)

Captured 2026-12-25, signed out. Desktop 1440x900, phone 390x844.
Capture files (screenshots and structure dumps) are kept outside this repository; file names below refer to them. A name such as `888-home` means `888-home.<desktop|phone>.<first|full>.png` and `.json`.

Three things apply to everything below:
- No live lobby or live table is public on any of these sites. Table facts come from marketing pictures and mockups, not from a running client. No page had a large canvas.
- The capture tool never clicked a cookie banner (no `first-clean` files), so banners are in the shots.
- Phone "under 44 px" counts include footer text links.

---

## 1. PokerStars

### Captured
| URL | Label | Result |
|---|---|---|
| https://www.pokerstars.com | pokerstars-home | Redirects to https://www.fanduel.com/ on desktop and phone |
| https://www.pokerstars.com/poker/ | pokerstars-poker | Same redirect |
| https://www.pokerstars.net/ | pokerstars-net | Same redirect |
| https://www.pokerstars.uk/poker/games/texas-holdem/ | pokerstars-intl | Redirects to poker.betfair.com, HTTP 403, a "Restricted" box naming the visitor's region |

Nothing of PokerStars' own poker site could be seen. I stopped after the 403. The `.uk` attempt was a second country domain tried before I saw how the region rule worked.

What the visitor gets instead (`pokerstars-home`, FanDuel, not a poker page):
- Desktop first screen: 50 px fixed blue product bar with "PokerStars" as one of eight external links; a "Play with a plan" safe-play strip directly under it; a second dark nav (Our Products, About, Careers, Support) with a green "Login/Join"; a promotion carousel.
- Phone first screen: 72 px fixed bar (menu, logo, "Login/Join"), the same safe-play strip, a full-width 350x44 "Join Sportsbook".
- Next.js; 69 scripts, 8 stylesheets; 4 px button radius; phone 150 of 184 targets under 44 px, the smallest 22x14.
- Worth taking: the safe-play message sits above the marketing, not only in the footer (`pokerstars-home.desktop.first.png`). The "Where can I play?" block is a state list beside a shaded map, with tabs per product (`pokerstars-home.desktop.full.png`).

---

## 2. 888poker

### Captured
| URL (https://www.888poker.com) | Label | Desktop | Phone |
|---|---|---|---|
| / | 888-home | ok | ok |
| /poker-games/ | 888-games | ok | ok |
| /how-to-play-poker/ | 888-howtoplay | ok | ok |
| /banking/ | 888-banking | ok | ok |
| /responsible-gaming-nonuk/ | 888-responsible | ok | ok |
| /download-poker/ | 888-download | ok | page load timed out at 45 s; partial render |
| /poker-tournaments/ | 888-tournaments | ok | ok |

No region block. The page title and the hero offer the bonus in two different currencies (`888-home.desktop.json`).

### First screen, desktop (`888-home.desktop.first.png`)
1. Black header, 68 px, sticky: logo, How to Play, Poker Games, Special Offers, Deposit, Tournaments, The Team, eMagazine; help icon; green "Sign Up" pill 93x33; two icons.
2. Video hero 1440x558 of a table, darkened. Centred: one line in white, "$8 FREE BONUS" in yellow, "NO DEPOSIT NEEDED", then a "DOWNLOAD" pill 280x60, radius 50, 22.4 px weight 900, and a small terms link.
3. "Our Offers" with three cards, image 373x210 plus a caption block.
4. Cookie card 800x145, bottom right, over the cards.

First thing to do: Download. Two competing primaries (Download, Sign Up), plus two yellow cookie buttons that are as loud as both.

### First screen, phone (`888-home.phone.first.png`)
Header 50 px (menu, logo, Sign Up 93x33). A portrait phone mockup of a table fills the hero with the offer text over it and a 200x60 Download button. The cookie card (350x178) covers the fixed bottom bar (68 px: Home, Games, Tournaments, Promotions). A second fixed "DOWNLOAD" bar (73 px) waits below the screen and shows on scroll (`888-home.phone.json`).

### Navigation
Desktop: one sticky top bar. Phone: menu button (32x16, well under 44), Sign Up, fixed four-item bottom bar. Footer columns collapse to accordions on phone (`888-banking.phone.full.png`). Inner pages add a breadcrumb row 36 px high.

### Visual system (`888-home.*.json`)
- Page rgb(35,35,35); footer rgb(23,23,23); cards rgb(41,41,41), rgb(44,44,44), rgb(62,62,62).
- One accent, green rgb(123,240,55), for every action; darker green rgb(86,215,31) for headings; yellow rgb(255,219,2) only for the bonus; blue rgb(0,124,247) for the safety tiles.
- Body Roboto, headings Antonio (condensed, uppercase). Sizes 16, 14.4, 12.8; headings 36, 27.2, 25.6.
- Buttons are pills (radius 50), black text on green, 48 px high inside pages.
- Cards: image above a flat caption; tournament cards have a 2 px green outline, a green title bar, countdown, buy-in, "Register" (`888-home.desktop.full.png`).

### How it is built
No framework detected; loads `rum.hlx.page`. Home: 50 scripts, 17 stylesheets (51 sheets on phone). Only 9 to 11 root custom properties (`--color-gray`, `--shadow-small`, `--shadow-medium`, `--swiper-navigation-size`), so no visible token system. The viewport meta disables zoom (`user-scalable=0`).

### Product pages
- Game list (`888-games.desktop.full.png`): not a lobby. Image tiles with one or two pill links (How to Play, Strategy), then text per variant.
- How to play (`888-howtoplay.desktop.full.png`): a ten-row hand ranking graphic, each row a number, a name and five cards, with the cards that do not count greyed out. Then "Texas Hold'em in 8 simple steps" as a numbered list.
- Table pictures:
  - Portrait (`888-home.desktop.full.png`, crop `888-phones.png`): three equal buttons across the bottom (Fold, Call 20, Raise to 40); above them on the right a preset column (Max, 66%, 33%, Min) and a vertical plus/minus slider; an amount field; hero cards bottom left with a round timer.
  - Six seats in portrait (`888-home.phone.first.png`): hero bottom, one top, two each side; "Total pot" label above the board; stacks in big blinds.
  - Landscape (`888-download.desktop.full.png`): character avatars, name plate with stack, a coloured action strip under the plate (orange, green "Call").
- Cashier (`888-banking.desktop.full.png`): no method table. An image, two sentences and 15 text links (deposit, limits, time frames, withdraw, documents, policy). A three-size "A A A" text control sits above.
- Safety (`888-responsible.desktop.full.png`): eight blue tiles with "read more" (protection of minors, compulsive gambling, self limits, reversing withdrawals, take a break, self-exclusion, game history, support). Linked from the footer and a "Made to play safely" band; nothing in the header. Three "PLEASE NOTE" jurisdiction paragraphs come before any tool.
- Download (`888-download.desktop.full.png`): three picture steps (download, create account, play).

### Problems seen
- Cookie card covers the phone bottom bar on every page.
- Phone targets under 44 px: home 79 of 111, how-to-play 87 of 98; inline links 19 px high.
- `888-games.desktop.full.png`: the "interactive tutorial" box shows the 888 home page inside the page, cookie banner included.
- `888-download.phone.first.png`: "Sign Up" is plain text, not the pill, after the load timeout.
- No sideways scroll (overflowX 0).

### Worth taking / avoiding
- Take: the hand ranking graphic with unused cards greyed (`888-howtoplay.desktop.full.png`).
- Take: the portrait action bar with presets and vertical slider beside the thumb (crop `888-phones.png`).
- Take: a single accent colour used only for actions on a dark page (`888-home.desktop.full.png`).
- Avoid: a cashier page that is only a link list (`888-banking.desktop.full.png`).
- Avoid: a bottom nav plus a sticky download bar plus a cookie card on one phone screen (`888-home.phone.json`).

---

## 3. partypoker

### Captured
| URL (https://www.partypoker.com) | Label | Result |
|---|---|---|
| / (lands on /en/poker) | partypoker-home | ok both |
| /en/poker/download | partypoker-download | ok both |
| /en/poker/how-to-play | partypoker-howtoplay | ok both |
| /en/poker/p/mobile | partypoker-mobile | ok both |
| /en/p/safer-gambling/gambling-controls | partypoker-safer | ok both |
| /en/engage/pub/deposit-options | partypoker-cashier | shell and filters render; the method list is blank |
| /en/poker/games | partypoker-games | 404 (my guessed URL) |
| /en/poker/tournaments | partypoker-tournaments | redirected to /en/poker; desktop first screen all black |

No block, but every page opens with a strip saying this is partypoker.com and linking to a regional site for real-money play.

### First screen, desktop (`partypoker-home.desktop.first.png`)
Region strip 52 px; header 56 px (Poker, Casino, Live Casino, Arcade, Sports; "Sign up" 66x32 orange, "Log in" 59x32 outline); second nav 50 px (Download, Offers, Tournaments, Poker Games, Loyalty, MyGame, Team, Blog, TV, How to Play); offer carousel about 373 px with "Download here" 156x50 (black) and "Learn more" 124x50 (white); a terms strip; a 71 px "Responsible gambling" band with its own "Learn more"; the h1; a 106 px cookie bar. That is 158 px of chrome before content and at least five actions.

### First screen, phone (`partypoker-home.phone.first.png`)
Region strip, then an app banner with "Open", then the 56 px header: about 208 px before any content. Then carousel art, headline, two buttons that the cookie sheet (231 px tall, 27% of the screen) covers. The only buttons fully visible are Open, Sign up, Log in and the cookie ones.

### Navigation
Desktop: two stacked sticky bars. Phone: sticky header with Sign up and Log in, fixed 60 px bottom bar (Menu, Live Casino, Arcade, Casino, Sports), left drawer 273 px wide with 29 to 37 px rows. The bottom bar switches products, not poker tasks. How-to-play has a left side menu on desktop that becomes a collapsed "How to play" box on phone (`partypoker-howtoplay.phone.first.png`). The safety section has its own sticky tab row, scrollable on phone.

### Visual system (`partypoker-home.*.json`)
White body with near-black rgb(15,15,16) chrome; orange rgb(232,73,12) for primary actions and banners (Sign up is rgb(212,66,2)); blue rgb(18,132,224) for links. Roboto only. Desktop sizes 12, 15, 14, 12.8, headings 32/28/24; phone 14, 13, 12, 9.6. Radius 2 to 3 px.

### How it is built
Angular. 1,129 to 1,137 root custom properties, a real token system: `--semantic-color-surface-hover`, `--semantic-color-on-primary-base-inverse`, `--semantic-radius-semi-rounded-lg: 12px`, `--semantic-typography-label-sm-font-weight`, `--theme-body-bgd`, `--theme-error`, `--theme-promo`. Home: 34 scripts, 93 stylesheets. Viewport disables zoom.

### Product pages
- Tournament list, the nearest thing to a lobby (`partypoker-home.desktop.full.png`, `.phone.full.png`): two columns of bordered cards about 120 px high (one column on phone). Each has a game tag on the top edge, the name, a chevron, four labelled values (Limit, Buy-in, Players, Start) and one black "Register" button. "View all" below. No filters.
- Table pictures:
  - Desktop mockup (`partypoker-download.desktop.full.png`, crop `pp-dl.png`): oval blue felt with a dark rail; hero bottom centre; "Total Pot" pill at the top centre of the felt; large hero cards over a name plate with the stack in gold; pre-action buttons bottom right; small icons bottom left.
  - Phone mockup (`partypoker-mobile.desktop.full.png`, crop `pp-mobile.png`): portrait; a row of four mini table tabs for multi-tabling; pot label above a five-card board; three round pot-size presets above three round buttons (Fold, Raise, Call); hero cards at the bottom.
- The mobile page lists a lobby with carousel or tile view and filters, a "centralised raise slider bar" and up to four tables. Its video or picture area renders as a large blank (`partypoker-mobile.desktop.full.png`).
- Download (`partypoker-download.desktop.full.png`): three step cards (Create your account, Make a deposit, Start playing), each with a screenshot.
- Cashier (`partypoker-cashier.desktop.first.png`): a country select and five checkbox filters (cards, bank transfer, e-wallets, prepaid, other). It defaulted to a country that did not match the visitor's region.
- Safety (`partypoker-safer.desktop.full.png`): the best layout in the group. One centred white card; per tool an icon, a name, a plain explanation with a money example, and a right-aligned outline button ("Set a deposit limit", "Set a reality check"). Tools: deposit limit, max stake, deposit curfew, reality check, play breaks, account closure, time out, self-exclusion. It states that limit decreases apply at once and increases after 24 hours, and that withdrawals stay possible during a break. Linked from a home page band and footer "Safer poker".

### Problems seen
- Phone text down to 8.8 and 9.6 px (`partypoker-home.phone.json`); offer terms under each desktop card are unreadably small.
- Phone targets under 44 px: home 93 of 124; carousel dots 10x10; app banner close 8x19.
- Cookie bar covers content on every page.
- The phone header has no menu button; the main menu opens only from "Menu" in the bottom bar.

### Worth taking / avoiding
- Take: the safety tool card pattern (`partypoker-safer.desktop.full.png`).
- Take: a table-list card with a tag, four labelled values and one action; it survives the phone width (`partypoker-home.phone.full.png`).
- Take: a three-step "account, deposit, play" strip (`partypoker-download.desktop.full.png`).
- Avoid: three stacked banners above the phone header (`partypoker-home.phone.first.png`).
- Avoid: a cashier whose content is empty when its script fails to fill it (`partypoker-cashier`).

---

## 4. WSOP

### Captured
| URL | Label | Result |
|---|---|---|
| https://www.wsop.com/ | wsop-home | ok both |
| https://www.wsop.com/2026-poy/ | wsop-leaderboard | ok both |
| https://www.wsop.com/schedule/ (from /tournaments/) | wsop-tournaments | ok both |
| https://www.wsoponline.com/&lt;region>/how-to-play-poker (from wsop.com/how-to-play-poker/) | wsop-howtoplay | ok both |
| https://wsoponline.com/&lt;region> | wsop-onlinehome | ok both |
| https://wsoponline.com/&lt;region>/get-started/banking-options | wsop-banking | content renders, header and footer styles missing |
| https://www.wsoponline.com/&lt;region>/legal/responsible-gaming | wsop-safer | ok both |
| https://www.wsoponline.com/&lt;region>/download/poker/mobile/ | wsop-download | ok both |
| https://www.wsop.com/play-online/ | wsop-playonline | 404 (guessed URL) |
| https://www.wsop.com/responsible-gaming/ | wsop-responsible | 404 (guessed URL) |

wsop.com is the brand and events site; the online room is wsoponline.com, which sent the visitor to a regional site.

### First screen, desktop (`wsop-home.desktop.first.png`)
Black sticky header 72 px (News, Tournaments, Players, Play Online, Hall of Fame, WSOP+), 16 px weight 500, no Sign up or Log in. News carousel about 914x514 on the left; "2026 POY Leaderboard" panel on the right with seven 48 px rows (rank, avatar, name, flag, points in red) and "View More". Then "Upcoming Tournaments" with three white cards. No cookie banner.

### First screen, phone (`wsop-home.phone.first.png`)
Header 64 px (logo, menu 48x48). News image to about 424 px with a two-line headline. The same leaderboard, five rows, full width. The first screen is all reading; there is no action button.

### Navigation
Desktop: one sticky bar with dropdowns. Phone: hamburger only, right drawer 310 px wide with 64 px rows. No bottom bar. wsoponline: a 53 px utility bar (state picker, Responsible Gaming, Contact, Help) over a 100 px nav (How to Play, Promotions, Rewards, Tournaments, Download Now), plus a fixed red download button at the right edge.

### Visual system
wsop.com (`wsop-home.desktop.json`): black page; panel rgb(29,29,29) and rgb(48,48,48); row stripe rgba(191,191,191,0.12); red rgb(237,28,35) for actions, points and links; gold rgb(183,151,99) and rgb(245,220,127) for prizes and honours; green rgb(0,107,79) for dates and circuit tags. Roboto for text, a condensed display face (Europa CG, Oswald) for titles. Sizes 14, 12, 20, 16. Square corners everywhere.
wsoponline (`wsop-howtoplay.desktop.json`): Oswald for everything, including long body text; crimson rgb(171,25,45); white content with black chrome; square buttons.

### How it is built
wsop.com: Nuxt; 832 root custom properties (`--color-accent-*`, `--color-surface-on-light-clear-low`, `--color-text-tag-on-light-*`, `--spacing-12`, `--unit-8`, `--body-lg-line-height`, `--border-width-sm`); 18 scripts, 84 stylesheets. wsoponline: no framework detected, 51 to 52 custom properties, 12 to 31 images per page.

### Product pages
- Leaderboard (`wsop-leaderboard.desktop.first.png`): a sticky title bar (80 px) with player search under the header; columns Rank, Player, flag, Prize, Points, Results; rows about 63 px; rank 1 tinted gold, 2 and 3 tinted red, then alternating stripes; a "View" outline button 80x38 per row. 100 rows.
- Phone leaderboard (`wsop-leaderboard.phone.first.png`): rows about 49 px; Prize and View columns dropped; the points number becomes the underlined link; long names truncated with an ellipsis; search collapses to an icon. Clean. The points link is only 41x22.
- Schedule (`wsop-tournaments.desktop.full.png`): four segment tabs (All, Bracelets, Super Circuit, Circuit) 40 px high and a Filters select; grouped by month; rows about 127 px with a coloured left edge by series, thumbnail, tags, name, dates, venue, place. On phone each row becomes a card with the image on top and the tabs scroll sideways (`wsop-tournaments.phone.first.png`).
- Table pictures (`wsop-onlinehome.desktop.full.png`, crop `wsop-devices.png`): an eight-seat red ring table, animal avatars, name plate with stack, a small chip value above each seat, "Total pot" pill in the centre; phone version portrait with green "CALL" tags under players and a top row with a table switcher and "+".
- Cashier (`wsop-banking.desktop.full.png`, crop `wsop-banktable.png`): the clearest in the group. Four numbered steps, then a table of Method, Deposit, Withdrawal with ticks and a cross (e-check, card, PayPal, PayNearMe, Play+) and one line on fees.
- Download (`wsop-download.desktop.first.png`): a yellow box saying geolocation found the region and will redirect in 5 seconds, then four equal state buttons 364x84.
- How to play (`wsop-howtoplay.desktop.full.png`): short text, then six accordion rows; side menu with House Rules, Limits & Rake, payouts.
- Safety (`wsop-safer`): in the wsoponline top bar on every page; footer has Self-Exclusion and Patron Protection. The page is one very long text (14,071 px desktop, 26,326 px phone). wsop.com's footer has no safety link.

### Problems seen
- `wsop-banking.desktop.first.png` and `.phone.first.png`: navigation as raw lists and logos the width of the screen; on phone 96 of 99 targets under 44 px. A stylesheet did not apply in this capture; I did not check whether a normal visit does the same.
- `wsop-howtoplay.phone.first.png`: the open side menu fills the first screen before the article; the heading touches the left edge.
- `wsop-onlinehome.desktop.json`: sideways scroll of 8 px; the tournament table says "No tournaments available" above a large black box (`.full.png`).
- `wsop-leaderboard.phone.json`: 215 of 223 targets under 44 px, nearly all points links.

### Worth taking / avoiding
- Take: the leaderboard, both layouts (`wsop-leaderboard`).
- Take: a small top-five board on the home page (`wsop-home.phone.first.png`).
- Take: the deposit/withdrawal tick table (`wsop-banking.desktop.full.png`).
- Avoid: safety information as one wall of 24 px text (`wsop-safer.phone.json`).
- Avoid: a side menu placed above the article on phone (`wsop-howtoplay.phone.first.png`).

---

## Across the group

Shared patterns (888, partypoker, WSOP):
- Sticky top bar of 56 to 72 px on desktop; 50 to 64 px header on phone.
- Dark chrome with one saturated accent for actions (green, orange, red).
- The first screen is a promotion or news, not a game. No public lobby; the table appears only as a picture, and where the first screen has a call to action it is Download (wsop.com has none).
- Portrait phone tables in the pictures: hero at the bottom, pot label above the board, large Fold / Call / Raise row at the bottom.
- Footers carry payment logos, licence and age badges and safety links.
- Small tap targets on phone are common on all of them; no page had real sideways scroll except 8 px on wsoponline.

Three most useful things for our build:
1. Phone table controls: a fixed row of three equal buttons at the bottom, size presets and a slider directly above them, the amount shown inside the button label (crops `888-phones.png`, `pp-mobile.png`; inferred from marketing pictures, not from a live client).
2. Leaderboard: full table on desktop, and on phone drop to rank, player, points, with the top three tinted and search in a sticky title bar (`wsop-leaderboard`). Make the whole row the link so the target passes 44 px (my recommendation; WSOP's number-only link does not).
3. Cashier and limits: a method or action table with yes/no per direction and short numbered steps (`wsop-banking`), and one card per limit with a plain example and its own button (`partypoker-safer`). A browser-playable public lobby would also set us apart, since none of these shows one.
