# Teardown: browser-first and crypto poker rooms

Captured 2026-12-25, signed out. Viewports: desktop 1440x900, phone 390x844. All sizes are CSS px.

Capture files (screenshots and structure dumps) are kept outside this repository; file names below refer to them. A name such as `replay-home.desktop.full` means `replay-home.desktop.full.png`. Numbers come from `<label>.<viewport>.json` or are read from the picture; numbers read from a picture are marked "approx". "inferred" marks a conclusion that no picture or dump shows directly.

No bot check, region block, age gate or clicked cookie banner appeared on any page. No page text addressed to AI tools or automated readers was seen. No signed-in lobby or live table was reachable on any site, so every table and lobby description below comes from marketing images on public pages.

---

## 1. CoinPoker (coinpoker.com)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| coinpoker-home | https://coinpoker.com/ | rendered | rendered |
| coinpoker-holdem | /games/texas-holdem/ | rendered | rendered |
| coinpoker-cashier | /deposits-and-withdrawals/ | rendered | rendered |
| coinpoker-rng | /rng/ | rendered | rendered |
| coinpoker-integrity | /game-integrity/ | rendered | rendered |
| coinpoker-responsible | /responsible-gambling/ | rendered | rendered |

### First screen, desktop (coinpoker-home.desktop.first)

1. Sticky header 1440x108: a 212x20 social icon strip on top (7 icons), then a nav row about 72px.
2. Nav: Poker, Tournaments, Promotions, Casino, Ambassadors, Help & Guides (14px/600, dropdown carets), a gold outline "Download" 105x38 r6, language "EN" 84x38.
3. Hero left: h1 40px/600, three bullets with red round icons (December prize money; instant deposits and withdrawals; custody of funds), a glowing red "Play Now" 340x60 r9, 20px text.
4. Hero right: art carousel with dash controls (26x4 and 8x4).
5. Fixed bottom right: "7501 Players Online" chip 247x50, z 999.

The first thing to do is "Play Now". The dump counts 12 actions on the first screen.

### First screen, phone (coinpoker-home.phone.first)

Fixed header 58px (hamburger 44x44 left, logo centred), a second fixed strip 390x44 "7501 Players Online" under it, h1 about 21px, art, the bullets, a full-width "Play Now". There is one dominant action. The two fixed bars take about 100px of 844.

### Navigation

Desktop: sticky top bar with dropdowns. Phone: left hamburger, fixed. Footer 901px desktop and 1872px phone with link columns (coinpoker-home).

### Visual system (coinpoker-home)

- Page rgb(13,14,18), dark surface rgb(10,10,14), body text rgb(172,176,195), headings white.
- Red rgb(192,24,12) for the primary action; gold rgb(208,181,122) for the secondary.
- Inter for body, Roobert for headings. Common sizes 16, 14, 18, 20, 24, 13.
- Buttons have radius 4 to 9. Density is low on the home page (long promo sections).

### How it is built

WordPress with WP Rocket 3.24.4, 127 scripts, 31 stylesheets, 128 root variables (Bootstrap `--bs-*` and `--wp--preset--*`; no token set of its own seen). Many ad and analytics hosts. Home height 10420 desktop, 12887 phone. No game canvas on any public page.

### Product pages

- **Game page** (coinpoker-holdem): h1 55px desktop, 21px phone; a line with the lowest stakes and "Tables Active 24/7"; a fully rounded call to action about 338x57; three-column cards with small client table images; a variants list; an "RNG CERTIFIED" seal block; a Hold'em against Omaha comparison table (rows about 33px); FAQ accordion. Phone page is 18655px tall.
- **Table images** (coinpoker-cashier, coinpoker-rng): oval felt in red, blue or green, large four-colour hole cards, seat pods with name over stack, a pot label, BET and RAISE badges, and a portrait table on phones.
- **Cashier** (coinpoker-cashier.desktop.full): a phone mockup of the wallet (Deposit and Withdraw tabs, Crypto or Bank Card selector, numbered accordion: bonus, amount, payment details) and a "Use Your Cashier" button. Then deposit method cards in a 3+2 grid, each with its limits on the card (crypto: no minimum, no maximum; bank cards $20 to $2,200; Luxon $10 minimum) and "Learn more". The page says deposits carry no player fee. Withdrawal cards state maximums per transaction (crypto $25,000; Luxon $10,000). Terms are collapsed. "Last Updated: 21 December 2026". The footer area is blank in the desktop full shot (lazy loading; inferred).
- **Fairness** (coinpoker-rng.desktop.full): h1 46px claiming a guaranteed fair shuffle. Order: certified RNG seal (no lab name visible), Fisher-Yates shown as 6 numbered step cards, three "why it is fair" cards (equal chance, deterministic and impossible to influence, the count of deck orders), three red-X cards of things said not to exist (outcome manipulation, player-specific algorithms, back doors or staff seeing hole cards), then "How You Can Verify Our Claims" as statistical methods only (hand-history analysis, chi-square, sequence and outcome analysis). No seed, hash or on-chain check is offered. Dated 25 July 2026.
- **Integrity** (coinpoker-integrity): six cards (investigation, player reports, bot detection, real-time-assistance detection, multi-accounting, collusion), a zero-tolerance block with confiscation and redistribution to affected players, a 9-item FAQ. Dated 18 June 2026.
- **Responsible gambling** (coinpoker-responsible): three cards (limits and time-out on request, reminders and stats in the account, self-exclusion in Account Settings or by support), an 11-question self-test, support email, FAQ, 18+. Linked from the footer and the integrity page. Dated 16 December 2026.

### Problems seen

- Phone: 99 of 158 tap targets under 44px, including 12x12 carousel dots (coinpoker-home.phone).
- Desktop carousel controls are 4px tall (coinpoker-home.desktop).
- Very long phone pages (coinpoker-holdem.phone, 18655px).

### Worth taking, worth avoiding

- Take: method cards with minimum, maximum and fee on the card face (coinpoker-cashier.desktop.full).
- Take: the fairness page order "how the shuffle works, what cannot happen, how to check it" and a visible update date (coinpoker-rng.desktop.full). For our build, only write claims we can prove, and note that the operator sees cards in v1.
- Avoid: two stacked fixed bars on phone (coinpoker-home.phone.first).
- Avoid: a verify section that asks the player to run statistics (coinpoker-rng.desktop.full).

---

## 2. Replay Poker (replaypoker.com, redirects to casino.org/replaypoker; play money)

### Captured

| Label | URL (under https://www.casino.org/replaypoker) | Desktop | Phone |
|---|---|---|---|
| replay-home | / | rendered | rendered |
| replay-holdem | /free-poker-games/texas-holdem-poker | rendered | rendered |
| replay-howto | /how-to-play-poker | rendered | rendered |
| replay-tournaments | /poker-tournaments | rendered | rendered |
| replay-rng | /rng-certificate | rendered | rendered, certificate unreadable |
| replay-signup | /signup | rendered (form, nothing typed) | rendered |
| replay-lobby | /lobby | **blocked: redirects to /login** | **blocked: login wall** |

### First screen, desktop (replay-home.desktop.first)

1. Network bar 40px (Casino.org, Casino Scores, Replay Poker, Vital Vegas).
2. Site bar, nav total 112px sticky, background rgb(18,7,48): logo, Poker Games, Tournaments, How To Play Poker, Games on Casino.org, language, outline "Log in" 104x39 r8, orange "Sign Up" 104x39 r8 rgb(255,122,61) with black text.
3. One centred card 676 wide (rgba(184,184,255,0.08), 1px border) over chip and card art: logo, h1 28px/800, a green dot with "Players Online: 1401", three icon rows (for fun, free, no download), full-width "Sign Up for Free" 578x50 r8 rgb(95,98,254), "Already registered? Log in". A "20,000 chip signup bonus" badge hangs on the card corner.

4 actions. The first thing to do is sign up.

### First screen, phone (replay-home.phone.first)

Network bar 40, nav 52 (not fixed) with "Log in" 84x39, "Sign Up" 97x39, hamburger 34x38, then the same card (366 wide) with the call to action 332x50 at y=656, inside the first screen. 4 actions.

### Navigation

Desktop: sticky two-tier bar. Phone: both bars scroll away; Log in and Sign Up stay outside the hamburger (replay-home.phone).

### Visual system (replay-home)

- Page rgb(10,2,30), panels translucent lavender, text rgba(255,255,255,0.87) and 0.68, links rgb(135,147,255).
- Orange for header sign-up, blue-violet for in-page calls to action, red inside the table.
- Inter only. Sizes 14, 16, 12, 24, 32, 20, 18. Radius 8.

### How it is built

Next.js App Router, 118 scripts, 14 stylesheets, 338 root variables (Bootstrap `--bs-*` plus their own, for example `--badge-error-fg`, `--bg-component-success-2`, `--fg-bronze`, `--bg-glass`). Height 4241 desktop, 5489 phone.

### Product pages

- **Lobby excerpt** (replay-home.desktop.full, "What makes us different"): columns Table, Game, Plrs; rows about 27px (approx); table names are links; player count such as "4 / 6" coloured green or orange by fill.
- **Table** (replay-home.desktop.full, "Join Our Poker Tables"), image about 622x416 (approx):
  - Felt takes about the top three quarters, a control bar the bottom quarter.
  - 9 seats around a green oval. Each seat is a dark pill with round avatar, name and green stack; red card backs sit above it. The hero is bottom centre with cards face up and a green turn-timer bar under the pod.
  - Board cards about 36x50, near 6% of table width (approx). Pot label above the board, a hand-strength label ("Straight Flush, King to Nine") over the board.
  - Top left: red "Add chips" and hand ids. Top right: replay, settings, "Stand", "Lobby".
  - Bottom left: tabs Chat, Notes, Info, Endorse with a dealer log and input.
  - Bottom right: preset row MIN, 1/2, POT, MAX; an amount box with slider; three red buttons FOLD, CALL 200, RAISE 400 (about 78x26 in the image, approx) with the amount inside the button. "Sit out next hand" checkbox at the left above chat.
- **Hold'em page** (replay-holdem): text and art hero, "Sign up" 128x50, rules as 6 illustrated cards (deal, pre-flop, flop, turn, river, showdown) in a 3x2 grid.
- **How to play** (replay-howto): 5 sections with green "STEP n" labels, text and art alternating.
- **Tournaments** (replay-tournaments): type cards (freeroll, sit and go, multi-table, bounty, satellite), league and leaderboard text (weekly, monthly, yearly, regional), a tournament lobby image.
- **Fairness** (replay-rng): an embedded PDF of an iTech Labs RNG certificate dated 05 September 2024. Footer of the site carries a green "RNG certified" seal, an 18 icon and a "not real money" disclaimer. No responsible-gaming link was seen in the footer.
- **Sign up and login** (replay-signup, replay-lobby): Google button, then email, username, password fields about 578x56, a yes/no opt-in, disabled "Start playing" button. /lobby shows the login form instead.

### Problems seen

- Phone: the bonus badge runs off the right edge; the full shot is 796 device px against 780 (about 8px of sideways scroll) (replay-home.phone.full).
- Phone: 25 of 34 tap targets under 44px; both header buttons are 39 tall (replay-home.phone).
- Some tournament card headings are nearly invisible, dark on dark (replay-tournaments.desktop.full).
- The certificate is a tiny thumbnail in a tall grey box on phone (replay-rng.phone.full).
- Very large empty gaps between sections; on phone the hold'em page shows art and text first with the button below the fold (replay-holdem).

### Worth taking, worth avoiding

- Take: one centred card with a live player count, three short facts and one full-width button (replay-home.desktop.first and .phone.first).
- Take: the action bar anatomy, presets row above slider above three buttons with amounts in the labels (replay-home.desktop.full).
- Take: a lobby row that shows seats filled as "n / max" with a colour (replay-home.desktop.full).
- Avoid: an embedded PDF for fairness evidence (replay-rng.phone.full).
- Avoid: a decoration badge that hangs outside its card on phone (replay-home.phone.full).

---

## 3. Global Poker (globalpoker.com; sweepstakes)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| global-home | https://globalpoker.com/ | rendered, one section broken | rendered |
| global-holdem | /poker-games-online/texas-holdem | rendered | rendered |
| global-ringgames | /ring-games, redirects to /game-features/the-vault | rendered, one block blank | rendered |
| global-leaderboards | /leaderboards | rendered | rendered, sideways scroll |
| global-rake | /rake | rendered | rendered, sideways scroll |
| global-responsible | /responsible-gaming, redirects to a PDF on media.globalpoker.com | PDF viewer | PDF, unreadable |
| global-rng | /documents/rng, redirects to a PDF | PDF viewer | PDF, unreadable |

### First screen, desktop (global-home.desktop.first)

Header 72px black (inside a fixed 74px wrapper): logo, Casino, Tournaments, Promotions, Games, Community, Support (14px uppercase), white "LOG IN" 97x35, red "CREATE ACCOUNT" 192x35, square corners. Below it a split hero carousel: art about 720 wide on the left, text and a red "PLAY NOW" 162x44 (20px/200) on the right, dots and a pause button. 9 actions counted. Primary action: create account or Play Now.

### First screen, phone (global-home.phone.first)

Header 72 (LOG IN 97x35, hamburger), a full-width "PLAY NOW" 390x44 at y=404, carousel content with a second "PLAY NOW", and a third, fixed bar at the bottom 390x60 with 32px text. The same action appears three times.

### Navigation

Desktop top bar; phone hamburger plus the fixed bottom action bar (global-home.phone).

### Visual system (global-home)

rgb(12,12,15) and rgb(25,25,25), red rgb(237,27,37), white. Montserrat only. Sizes 16, 14, 12, 20, 26, 36, 46. Radius 0. Info pages switch to a white background.

### How it is built

Next.js pages router (`__NEXT_DATA__`), 64 scripts, 6 stylesheets, 15 root variables (CKEditor `--ck-*` only). Height 7039 desktop, 11789 phone.

### Product pages

- **Hold'em** (global-holdem): 48px h1 with PLAY NOW, breadcrumbs, a video, a long rules article, six annotated steps over screenshots of their table (dark table, red felt), a hand-ranking grid. 14500 and 20270 tall.
- **Vault** (global-ringgames): explains a ring-game giveback with a numbered rule list; the "where to find it" area is blank.
- **Leaderboards** (global-leaderboards): says no public leaderboards are available, two "coming soon" blocks, then one table: RANK, SCREEN NAME, VALUE, black header row, 50 centred rows about 26px (approx), light grey.
- **Rake** (global-rake): 5% with a cap by blinds; table Blinds, %, Cap; a currency dropdown; a second table for all-in-or-fold with caps by player count; no flop no drop; tournament fee 0 to 10%.
- **Player safety** (global-responsible): a 4-page PDF, version 5.1, dated 24 December 2026, listing tools such as an hourly activity reminder and history.
- **RNG** (global-rng): a PDF certificate from Gaming Associates, ID VGW-MT-250804-01-RC-C1, dated 04-08-2025.
- **Trust in footer** (global-home.desktop.full): regulator line, RNG certifier, 21+, play-responsibly links.

### Problems seen

- Home shows "There was a problem loading this section." (global-home.desktop.full).
- Phone sideways scroll: layout 427 wide on leaderboards with the h1 clipped, 450 wide on rake with the title cut mid-word (global-leaderboards.phone, global-rake.phone).
- Phone: 52 of 71 tap targets under 44px; footer links 15px tall (global-home.phone).
- Safety and RNG documents are PDFs that cannot be read on a phone (global-responsible.phone, global-rng.phone).
- A 48px h1 takes about seven lines on phone (global-holdem.phone.first).

### Worth taking, worth avoiding

- Take: rake as a plain table by blinds with the cap, plus "no flop no drop" stated beside it (global-rake.desktop.full).
- Avoid: fixed-width tables or titles on phone (global-rake.phone).
- Avoid: policy and certificate as PDF only (global-rng.phone).
- Avoid: publishing an empty leaderboard page with "coming soon" blocks (global-leaderboards.desktop.full).

---

## 4. ClubWPT (clubwpt.com; subscription sweepstakes)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| clubwpt-home | https://www.clubwpt.com/ | rendered | rendered |
| clubwpt-tournaments | /tournaments/ | rendered | rendered |
| clubwpt-tour | /guided-tour/ | rendered | rendered |
| clubwpt-download | /download/ | rendered | rendered |
| clubwpt-leaderboard | /social-poker-leaderboard-competition/ | rendered | rendered |
| clubwpt-faq | /faq/ | rendered | rendered |

### First screen, desktop (clubwpt-home.desktop.first)

Static header 64px rgb(52,58,64): logo, Partners, Games, Diamond, Super SATurdays, Member Benefits, Stream Team (grey 16px, low contrast), green "Sign Up" 91x38 r4 rgb(40,167,69), grey "Log In" 79x38. A banner image with its button baked into the picture and faint legal text under it, then a white band with h1 55px/600. 2 actions counted.

### First screen, phone (clubwpt-home.phone.first)

Header 59px with only a hamburger 56x40. No Sign Up or Log In is visible and there is no real button on the first screen. The banner's painted button is tiny, legal text takes much of the space, h1 36px. 1 action counted.

### Navigation

Desktop dropdown bar, not fixed. Phone hamburger, not fixed (clubwpt-home).

### Visual system

White and rgb(233,236,239) bands, footer rgb(61,63,79), green primary. System font stack. Sizes 12.8, 20, 16. Radius 4. Light theme, so only the layout is relevant to us.

### How it is built

WordPress 7.1.5 with Bootstrap 4 and jQuery from CDNs, 41 scripts, 12 stylesheets, 88 root variables. Height 5231 desktop, 6734 phone.

### Product pages

- **Table** (clubwpt-download.desktop.full), image about 540x315 in a browser frame at lobby.clubwpt.com: top bar with hand id, total pot, help, sound, close; a "Tournament Lobby" tab; 9 seats as round avatar, name, green stack, card backs above; 4 board cards near 5% of table width (approx) with chips under them; hero bottom centre. Bottom left: "Fold To Any Bet", "Sit Out Next Hand", tabs Chat, Notes, Stats, Hands, Options with dealer log. Bottom right: time bank, presets MIN, BB x, POT, MAX, slider with plus, amount field, buttons CALL 100 and RAISE TO 200 (the first button is covered by a logo).
- **Download** (clubwpt-download): h1 55px/300, three outline buttons (Mac, Win, Android), system requirements in two lists. Phone buttons stack full width, about 360x48.
- **Tournaments** (clubwpt-tournaments): 3-column cards (image, title, cut-off description, green "More Info" about 154x38), 9 cards; no schedule, time or filter. Phone one column.
- **Guided tour** (clubwpt-tour): video and a trial call to action.
- **Leaderboard** (clubwpt-leaderboard): art, then a grey card with a month title and "as of" date, the top 5 by hands played and "View Full List"; prize amounts; 500 hands a week minimum; blue join button.
- **FAQ** (clubwpt-faq): 16 questions as collapsed rows with 20px blue text, row pitch about 45px desktop.
- **Legal** (footers): eligible territories, "not a gambling site", a help line, average winner amount for 2025. No link to a responsible-gaming page was seen.

### Problems seen

- Phone first screen has no usable action (clubwpt-home.phone.first).
- 37 of 41 phone tap targets under 44px; footer links 17px tall (clubwpt-home.phone).
- A logo overlay hides a table action button in their own product picture (clubwpt-download.desktop.full).
- Tournament descriptions are cut with an ellipsis (clubwpt-tournaments).

### Worth taking, worth avoiding

- Take: a leaderboard card with "as of" date, top 5 and a full-list link (clubwpt-leaderboard).
- Take: FAQ as single-line collapsed rows (clubwpt-faq).
- Avoid: hiding sign-up and log-in inside the phone menu (clubwpt-home.phone.first).
- Avoid: buttons painted into banner images (clubwpt-home.phone.first).

---

## 5. ACR Poker (americascardroom.eu, redirects to acrpoker.eu)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| acr-home | https://www.acrpoker.eu/ | rendered | rendered |
| acr-software | /software/ | rendered | rendered |
| acr-download | /download/ | rendered | **failed: ERR_TOO_MANY_REDIRECTS (status 301)** |
| acr-security | /security/ (page titled "Policies") | rendered | rendered |
| acr-rng | /security/rng-certification/ | rendered | rendered |
| acr-leaderboards | /leaderboards/ | rendered | rendered |
| acr-responsible | /security/responsible-gaming/ | rendered | rendered |

The acr-download phone files show Chrome's error page only.

### First screen, desktop (acr-home.desktop.first)

Fixed header 58px: logo, Promotions, Tournaments, Leaderboards, FT Replayer, Support (14px/500, rgba white 0.7), green pill "DOWNLOAD" 168x34 13px/800, hamburger 40x40. A video hero about 494 tall with a headline and a green pill "DOWNLOAD ACR POKER" 282x54 20px/800 plus a welcome-bonus link. A stat bar: players online now (12,829, cyan) and total guarantees ($15,120,809, gold). Then three outline pills (all promotions, tournaments, leaderboards). 7 actions.

### First screen, phone (acr-home.phone.first)

Header 58 with "PLAY NOW" 157x35 and hamburger 36x36; video; a second "PLAY NOW" 170x34; the two stats stacked. The phone says Play Now where the desktop says Download. 3 actions counted.

### Navigation

Fixed or sticky bar (58px home, 70px inner pages). Inner security pages have a sticky left section menu 336 wide on desktop, which becomes a collapsed 62px bar with a 29x29 toggle on phone (acr-rng, acr-responsible).

### Visual system

Home: navy and purple rgb(15,10,32), rgb(20,7,50), rgb(16,6,48); green gradient actions; gold and cyan numbers. Inner pages: a purple banner with a 64px h1 (37px phone) and breadcrumbs over a plain white body. system-ui and Roboto for text, a condensed "Margin-MVB" for headings. Home sizes 14, 16, 12, 48.

### How it is built

Home: Tailwind (`--tw-*`, 52 root variables), 11 scripts, 6 stylesheets. Inner pages look like a different, older template (inferred). Home height 7650 desktop, 5962 phone.

### Product pages

- **Software features** (acr-software): about 30 equal cards in 3 columns (black icon image, title 23px, one sentence, green "LEARN MORE"), including reshuffle against collusion, run it twice, time bank, auto top-up, preferred seating, responsible-gaming settings. 5725 tall desktop, 13333 phone.
- **Download** (acr-download.desktop.first): the whole choice fits one screen. Two desktop cards (Windows with a "Best for You" tag, macOS), each with one pill button, then "No download required" (casino in browser; a QR code and app.acrpoker.eu for phones).
- **Policies** (acr-security): one long numbered legal document (collusion, bots, real-time assistance, allowed and banned tools, compensation to affected players), with a change note at the top and three "Related Links" tiles at the end. No table of contents. 11659 desktop, 28054 phone (about 33 screens).
- **RNG** (acr-rng.desktop.full): short text, then an iTech Labs certificate shown inline as an image, dated 11 December 2025, with its scope limits readable (module only, not game rules or payouts).
- **Responsible gaming** (acr-responsible.desktop.full): time-outs (buy-in caps, stop losses, hiding games), self-exclusion that is permanent, a screenshot of the exact settings dialog, risk tips, questions, helpline number, closure terms.
- **Leaderboards** (acr-leaderboards): no standings are public here; three promo cards (image, two lines, green button) and "View Past Promotions".
- **Footer** (every page): help, affiliate, 18+ with two support organisations, banking logos (Bitcoin, Visa, Mastercard), a "click to verify" licence seal, and the operator and licence text.

No table or lobby screenshot was seen on these pages.

### Problems seen

- /download/ loops for the phone browser (acr-download.phone).
- 38 of 39 tap targets under 44px on the phone home (acr-home.phone); "PLAY NOW" is 34 to 35 tall.
- The legal page has no contents list and is 33 phone screens (acr-security.phone.full).
- A numbered list renders wrongly (item 1, then 2 to 6 indented) (acr-responsible.desktop.full).
- The certificate text is very small on phone (acr-rng.phone.full).

### Worth taking, worth avoiding

- Take: two live numbers directly under the hero (acr-home.desktop.first).
- Take: showing the real settings dialog next to the self-exclusion text (acr-responsible.desktop.full).
- Take: the certificate inline with its limits, not a download (acr-rng.desktop.full).
- Avoid: one unbroken policy document (acr-security.phone.full).
- Avoid: a feature wall of 30 identical cards (acr-software.phone.full).

---

## 6. Phenom Poker (phenompoker.com)

### Captured

| Label | URL | Desktop | Phone |
|---|---|---|---|
| phenom-home | https://phenompoker.com/ | rendered | rendered |
| phenom-games | /games/ | rendered | rendered |
| phenom-security | /security/ | rendered | rendered |
| phenom-rake | /rake/ | rendered | rendered |
| phenom-funding | /help/deposits-withdrawals/how-to-fund-your-phenom-wallet/ | rendered | rendered |
| phenom-rules | /rules/holdem/ | rendered | rendered |
| phenom-download | /download/ | rendered | rendered |

### First screen, desktop (phenom-home.desktop.first)

Fixed promo bar 40px (purple, welcome bonus and "Claim"), fixed transparent header 77px: logo, Games, Tournaments, Promotions, Geyser, Rewards, PHNM, Team, PSOP, Security, Blog, Shop (14px), "Become an owner" 152x40 r11, "Play now" 91x40 purple gradient. Hero: h1 about 88px/900 in two lines with the second in a purple gradient, a paragraph, "Play now" 119x52 r14 and "Become an owner" 189x52, then four teal check claims (players verified, no bots, rakeback up to 80%, deposits in seconds). Right: a particle spade canvas with 7 captioned steps. 4 actions.

### First screen, phone (phenom-home.phone.first)

Promo bar 40, header 69 ("Play now" 91x40, hamburger 40x40), particle art, h1 45px, "Play now" 135x52 and "Become an owner" 205x52 at y=750. A third fixed promo bar 370x62 (y=858) appears after scrolling.

### Navigation

Fixed top; current page shown as a filled tab (phenom-games.desktop.first). Phone: "Play now" stays outside the hamburger on every page. Rules pages add a sticky chip row (52px) and, on desktop, a sticky 250 wide contents list (phenom-rules). Help pages have an "On this page" list with a help box (phenom-funding.desktop.first).

### Visual system

- Page #07060b, surfaces #14111c and #1b1726, translucent white cards, text #f6f4fb at .78, .64 and .54.
- Purple #a046d3 for action and the second headline line, teal #19c2b0 for checks and money, gold #e9c98b for special tiers, red #f0616d.
- Satoshi for headings and numbers, Manrope for body, monospace small caps labels. h1 96px desktop, 43 to 47 phone; h2 68 and 34; body 14 to 17; labels 10.5 to 11.5.
- Buttons radius 11 to 14, 52 tall in heroes; cards large radius.

### How it is built

Static custom site (no framework hints), 8 scripts, 2 stylesheets, no third-party script hosts, a large canvas. 30 root variables form a real token set: `--bg --bg2 --s1 --s2 --card --card-2 --line --line2 --t1 --t2 --t3 --t4 --p --teal --gold --red --head --num --body --mono --max:1240px --navh --pad --ease`. Home 6697 desktop, 8426 phone.

### Product pages

- **Lobby glimpse** (phenom-games.desktop.full, "Build the table"): a cropped lobby with a search and filter button, "Create a Game", sortable column heads (Avg. pot, Players, Waitlist), a highlighted row "128.50, 7 / 8, 0", and a right panel with the player, Wallet, Rewards, Friends, More.
- **Games** (phenom-games): filter chips (all, community cards, stud, draw, lowball, points), 2-column game cards with art, one sentence, variant chips and a "rules" link; a stakes panel with lowest and highest blinds; ends with "Play now".
- **Table, desktop** (phenom-home.desktop.full): 6-seat purple oval in a video, character avatars, stacks, 4 board cards, chat bubble, hand label.
- **Table, phone** (phenom-download.desktop.first, phone mockup): portrait table, board cards in the middle (each about 13% of the screen width, approx), hero cards fanned at the bottom, three buttons across the bottom in different colours (Fold red, Call with amount green, Raise amber), and a vertical column of bet presets 75%, 66%, 50%, 33% on the right.
- **Rake** (phenom-rake.desktop.first and .full): a calculator card (game tabs, a stakes slider, a very large percentage, caps for 2-3 and 4+ players), then the full table Blinds, Rake, Cap 2-3, Cap 4+ with a sticky head row and rows about 46px, three explainer cards, tiers, FAQ. The same four columns fit 390px (phenom-rake.phone.full).
- **Funding** (phenom-funding): breadcrumbs, updated date, read time, a screenshot of the deposit dialog (left rail Summary, Deposit, Withdraw, Transactions; 2x2 method tiles, each with a fee note), a "fastest, zero-fee option" callout, identity check before the first deposit (lobby browsing and watching allowed before it), numbered steps, minimums per network, a warning box for an unsupported token and network pair, "Was this helpful?".
- **Security** (phenom-security): claim chips; three cards; a two-column "most sites" against "at Phenom" timeline; a detection list; struck-through banned tools; an RNG card naming Gaming Labs International with a certificate link; a hand-history replay card; "Your account" and "Your money" checklists (withdrawals only to verified wallets, payout screening, reserves in a multi-signature vault); licence facts as a small table; three steps to report a hand with its hand id.
- **Rules** (phenom-rules): per variant a fact grid, a "you see / everyone sees" card diagram, numbered hand flow, betting, "good to know" box, then hand rankings as 10 rows with card pictures.
- **Download** (phenom-download): detects the device (Windows button on desktop, "Install on iPhone" on phone), "Play in your browser" beside it, a platform card grid with a "your device" tag, install steps in tabs, system requirements.
- **Legal**: footer columns Play, Own, Company, Legal (terms, privacy, responsible gaming), 18+, Anjouan licence number.

### Problems seen

- 10px to 11.5px text is frequent (34 uses of 10.5px on the home page) (phenom-home.desktop).
- Phone: up to three promo or action bars at once, and the floating one covers table rows and text (phenom-rake.phone.full, phenom-funding.phone.full).
- Footer and breadcrumb links 13 to 19px tall; 43 of 83 targets under 44px on the home page (phenom-home.phone).
- Very long pages (phenom-rules.phone 15677).

### Worth taking, worth avoiding

- Take: the token set (4 text levels, 2 surface levels, 2 line levels, one action colour, teal for money) (phenom-home dump).
- Take: rake calculator plus a 4-column table that fits a phone (phenom-rake.phone.full).
- Take: a funding page with a dialog screenshot, one recommended path, and a wrong-network warning box (phenom-funding.desktop.full).
- Take: a "Your money" checklist and a "report this hand by its id" box (phenom-security.desktop.full).
- Avoid: the floating promo bar on phone (phenom-rake.phone.full).
- Avoid: labels under 11px (phenom-home).

---

## Cross-site

### Shared patterns

1. A live number near the top as proof of life: players online (coinpoker-home, replay-home, acr-home with guarantees as well).
2. One action colour, repeated down the page (all six home full shots).
3. Phones keep one action button outside the menu (acr-home, global-home, phenom-home, replay-home; CoinPoker puts it in the hero). ClubWPT is the exception (clubwpt-home.phone.first).
4. Table anatomy: oval, seat pills with name over stack, hero bottom centre, pot and hand label near the board; presets (MIN, 1/2, POT, MAX) and a slider above Fold, Call, Raise with amounts in the buttons; chat and dealer log bottom left (replay-home.desktop.full, clubwpt-download.desktop.full). The phone version moves presets to a side column (phenom-download.desktop.first).
5. No public lobby or table without an account or client was found; rooms show pictures instead (replay-lobby is a login wall).
6. Fairness is shown as a lab certificate or seal (coinpoker-rng, replay-rng, acr-rng, global-rng, phenom-security). None of the fairness pages captured offers a per-hand cryptographic or on-chain check.
7. Weak phone ergonomics everywhere: small targets on all six; sideways scroll on Global and Replay.

### Three most useful things for our build

1. **Action bar with amounts in the buttons, presets above the slider** on desktop, and a side preset column with three large bottom buttons on phone (replay-home.desktop.full, phenom-download.desktop.first). Keep every control at 44px or more.
2. **A wallet and cashier page that states cost and limits before the click**: method, minimum, maximum, fee, plus one warning box for the wrong network (coinpoker-cashier.desktop.full, phenom-funding.desktop.full).
3. **A plain trust page with a "what the operator can and cannot do" list, a per-hand id to report, a dated revision and no PDF** (coinpoker-rng.desktop.full, phenom-security.desktop.full, against global-rng.phone and replay-rng.phone). Inferred: a chain-checkable hand record would set us apart, since none of these pages offers one; it must still say plainly that the operator can see live cards in v1.
