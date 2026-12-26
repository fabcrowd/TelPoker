# Design research findings

Date: 2026-12-25. This is design research, not legal advice.

## Summary

The research ran in two rounds. Round 1 read articles and guidance, often through a tool that condenses pages. Round 2 opened real pages in a browser, and this report now rests on it.

Round 2 tried about 120 page addresses on 23 sites (counting Apple's App Store as one), signed out, at 1440x900 (desktop) and 390x844 (phone). Six sites were blocked for all or nearly all of their content. No poker room's live lobby or table could be seen.

The five changes that matter most now:

1. On phones, use a tall table with bet presets directly above three equal buttons that carry the amount.
2. Let a signed-out visitor watch a live table.
3. Build lobby rows like sportsbook price rows.
4. Add a labeled bottom bar with a docked "your seat" bar.
5. Publish a plain "how a hand is checked" page that also says the operator can see cards in this version.

Blocked sites:

- **PokerStars:** region rule. It redirected elsewhere, and a second country address ended in HTTP 403.
- **Rollbit:** Cloudflare human check, HTTP 403.
- **FanDuel sportsbook:** "Press & Hold" human check, HTTP 403.
- **Shuffle:** region notice over a blurred page.
- **BC.Game:** region notice; parts stayed readable behind it.
- **Roobet:** region notice; desktop stayed readable, phone did not.

Partly blocked: bet365 (a Cloudflare check on a second load of its home page), BetMGM's poker pages (a region picker) and one Stake page on phone (a region notice).

## What the real pages show

File names in `backticks` point to captures. "Estimated" means a size was read from a picture.

### Phone poker table

Every phone table seen is a marketing picture or App Store image, not a running client.

- PokerStars play money is the clearest (`crop-pokerstars-table.png`): portrait, six seats, a tall table about 90% of screen width, the player at bottom left outside the felt. The player's cards are each about 13% of the width, board cards about 12%, with the pot label right above the board. An amount box, minus, slider and plus sit above three equal buttons, each about 30% of the width: "Fold", "Check", "Bet 30,000". All three are the same red.
- FanDuel Poker has the same skeleton with the player at bottom center (`crop-fanduel.png`).
- 888poker shows three equal buttons (Fold, Call 20, Raise to 40), with a preset column (Max, 66%, 33%, Min) and a vertical slider above them on the right (`888-phones.png`, `crop-888.png`).
- partypoker shows three round pot-size presets above three round buttons (`pp-mobile.png`).
- BetMGM shows three small pot-fraction presets above two large round buttons, BET and CHECK, with no slider or typed field. The preset circles look under 44 px, inferred (`betmgm-pokerapp.shots-crop`).
- Phenom puts presets in a side column (75%, 66%, 50%, 33%) beside three buttons in different colors (`phenom-download.desktop.first`).
- Zynga is the exception: landscape, small round buttons and a side drawer for raising (`crop-zynga.png`).

### Desktop poker table

- Replay Poker (`replay-home.desktop.full`): the felt takes about the top three quarters and a control bar the rest. Nine seats ring a green oval, the player at bottom center with a timer bar. Presets (MIN, 1/2, POT, MAX) sit above an amount slider, then FOLD, CALL 200, RAISE 400, about 78x26 in the image (estimated). Chat is bottom left.
- ClubWPT has the same layout, with "Fold To Any Bet" and "Sit Out Next Hand" at bottom left (`clubwpt-download.desktop.full`).
- partypoker adds pre-action buttons at bottom right (`pp-dl.png`). WSOP shows an eight-seat ring with a central pot label (`wsop-devices.png`).
- Board cards are small on desktop: near 6% of table width at Replay and 5% at ClubWPT (estimated).

### Home page and first screen

- Poker rooms mostly show a promotion, news or a sign-up pitch. 888 has two competing main buttons and two equally loud cookie buttons (`888-home.desktop.first`). partypoker puts about 208 px of strips and header above any content on phone (`partypoker-home.phone.first`).
- Replay is the calmest: one card with a live player count, three short facts and one full-width button (`replay-home.desktop.first`).
- ACR shows two live numbers under its hero (`acr-home.desktop.first`).
- The sites outside poker show the product. Lichess puts a grid of one-click game tiles first, ending at 531 of 844 px on phone (`lichess-home.phone.first.png`). Chess.com shows a board and one button (`chesscom-home.desktop.first.png`). Polymarket shows a live game with score and chart (`polymarket-home.desktop.first.png`).
- Lichess lets anyone watch a live game, with names, clocks, board and moves on one phone screen (`lichess-tv.phone.first.png`).

### Lobby and list rows

No poker room showed a live lobby; Replay's lobby address redirects to a login wall (`replay-lobby`).

- Replay's home page has a lobby excerpt: table, game and seats as "4 / 6" colored by fill, rows about 27 px, estimated (`replay-home.desktop.full`).
- Phenom shows a cropped lobby with sortable columns, including "Waitlist" (`phenom-games.desktop.full`).
- partypoker's tournament cards carry a tag, four labeled values and one button, and survive the phone width (`partypoker-home.phone.full.png`).
- The poker apps lead with game-type tiles, not table rows (`crop-888.png`, `betmgm-pokerapp.shots-crop`).
- Sportsbook rows are the densest working pattern. DraftKings price buttons are 129x48 on desktop and 69x48 on phone, 2 px apart, two lines each, under one column header per group (`draftkings-nfl.phone.first`). BetMGM's are about 52x44 on phone (`betmgm-home.phone.first`) and bet365's about 57x48 (`bet365-home2.phone.rows-crop`), both measured from pictures.

### Phone navigation and app shell

- BetMGM has the clearest shell: a 60 px bottom bar with a 50 px bet slip bar docked on it. Fixed layers take about 31% of the screen (`betmgm-home.phone.first`).
- bet365 (`bet365-home2.phone.full`) and Polymarket (`polymarket-home.phone.first.png`) use labeled bottom bars. So do crypto casinos (BC.Game, Roobet and Shuffle seen behind a region notice), though Stake's 36 px icons have no labels (`stake-home.phone.first.png`).
- Lichess, Chess.com, DraftKings, WSOP and CoinPoker use a menu button instead.
- Several phone screens stack too much: up to three promo or action bars at Phenom (`phenom-rake.phone.full`), and cookie cards over controls at 888 and Stake.

### Cashier and wallet pages

No signed-in cashier was seen.

- CoinPoker prints minimum, maximum and fee notes on method cards (`coinpoker-cashier.desktop.full`).
- Phenom pictures its deposit window (Summary, Deposit, Withdraw, Transactions) with a fee note per method, minimums per network and a wrong-network warning (`phenom-funding.desktop.full`).
- WSOP tables each method against deposit and withdrawal (`wsop-banktable.png`).
- 888's page is mostly links (`888-banking.desktop.full.png`), partypoker's method list rendered blank (`partypoker-cashier`), and Stake shows only a sign-in dialog (`stake-deposit`).

### Limits and safer-gambling pages

- partypoker has the best layout: per tool an icon, a plain explanation with a money example and its own button. Decreases apply at once, increases after 24 hours, and withdrawals stay possible during a break (`partypoker-safer.desktop.full.png`).
- bet365 gives each tool one sentence, then a "Set up" button (`bet365-limits.desktop.full`), and shows a pending increase with Confirm and Cancel (`bet365-deposit.desktop.full`).
- DraftKings lists eleven tool cards behind a header icon (`draftkings-rg.desktop.full`).
- Weak versions: a page with no tool on it (`betmgm-rg2.desktop.full`), one wall of text (`wsop-safer`) and PDF only (`global-responsible.phone`).

### Fairness and trust pages

- Where a poker room showed fairness evidence, it was a lab certificate or seal (`coinpoker-rng`, `replay-rng`, `acr-rng`, `global-rng`, `phenom-security`). None of the fairness pages captured offers a per-hand cryptographic or on-chain check.
- CoinPoker explains its shuffle in steps, but its "verify" section asks the player to run statistics (`coinpoker-rng.desktop.full`).
- ACR shows its certificate inline with its limits readable (`acr-rng.desktop.full`); Replay's PDF is a tiny thumbnail on phone (`replay-rng.phone.full`).
- Phenom adds "Your money" checklists and steps to report a hand by its id (`phenom-security.desktop.full`).
- Crypto casinos go further for their own games: BC.Game works one example with real hashes and ends in a "Validate" button (`bcgame-fair.desktop.full.png`, seen behind a region notice), and Stake puts a "Fairness" button on the game (`stake-game.desktop.first.png`).

### Leaderboards

- WSOP keeps rank, player and points on phone, in rows of about 49 px, with the top three tinted (`wsop-leaderboard`). Its only row link is 41x22.
- Chess.com uses 48 px rows (estimated) and medal squares for ranks 1 to 3, but a promo covers about a quarter of the phone screen (`chesscom-leaderboard`).
- Polymarket's 89 px phone rows show only about five (`polymarket-leaderboard.phone.first.png`).
- Lichess buries the board more than two screens down on phone (`lichess-leaderboard.phone.first.png`).
- No capture shows a signed-out visitor an own-rank row.

### Visual system

- **Surfaces.** Most sites stack close dark steps separated by fill (`stake-home.desktop.first.png`). Lichess, Polymarket, ClubWPT and partypoker's page body were light.
- **Accent.** One saturated color marks the main action: green at 888 and DraftKings, blue at Stake, gold at BetMGM, red at CoinPoker.
- **Text and type.** Chess.com and Phenom use stepped white levels. Stake keeps a short size scale from 12 to 32 px. Very small text is a common fault: 7.74 px at Roobet (seen behind a region notice), 8.8 px at partypoker.
- **Buttons.** Main buttons run about 44 to 64 px high, from square (WSOP, Global) to full pill (888, BetMGM). Header buttons are often only 32 to 40 px.
- **Tap targets.** Every analyst found many phone targets under 44 px. It is not a bar to copy.

### How the pages are built

- **Frameworks.** Next.js appears at Replay, Global, Polymarket and Shuffle (seen behind a region notice), Angular at partypoker and BetMGM, Svelte at Stake, Nuxt on WSOP's brand site, WordPress at CoinPoker and ClubWPT. Phenom is a static custom site.
- **Canvas versus DOM.** The dumps found no canvas-drawn game client on a public poker page. Lichess and Chess.com boards, Stake's Mines game and the sportsbooks are ordinary page elements (DOM). How the poker rooms' real clients are drawn was not seen.
- **Token systems** (named values for color, spacing and type). Phenom's is small and readable (30 variables), Lichess's compact (108), BetMGM's and partypoker's large, and 888 has almost none.

## Recommendations

### The earlier thirteen, checked against the captures

**Confirm** means the captures support it, **Change** means they alter or add to it, **Unseen** means they could not test it. Strength refers to the round 1 evidence: **strong**, an official rule, first-party documentation or a measured study; **medium**, several trade-press reports; **weak**, one source, a forum or a search summary.

**1. One row per stake, with "Seat me" and an expander. Unseen.** No capture shows grouped stakes or "Seat me" (`replay-home.desktop.full`).
Earlier evidence (medium): a large room trialed grouped rows, and players complained when it later removed table choice. [Grouping trial](https://pokerfuse.com/news/poker-room-news/pokerstars-to-address-lobby-concerns-with-table-groupings/), [player complaints](https://pokerfuse.com/latest-news/2025/7/pokerstars-no-longer-lets-you-pick-table-low/)

**2. A waiting list for full tables. Unseen.** A "Waitlist" column appears (`phenom-games`), but no join or notify step.
Earlier evidence (weak): a review called its absence the biggest gap in one room. [Room review](https://www.bettingusa.com/poker/reviews/global-poker/), [room changelog](https://phenompoker.featurebase.app/changelog)

**3. A visible bottom bar on phones. Confirm.** Bottom bars are common (`betmgm-home.phone.first`, `polymarket-home.phone.first.png`). Our tabs (Tables, Practice, Leaderboard, Account) were not tested. At the table, action buttons still replace the bar, with a labeled exit at the top.
Earlier evidence (strong for visible navigation): [Hidden menu study](https://www.nngroup.com/articles/hamburger-menus/), [Apple tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars.md)

**4. Tables and a practice hand before any wallet step. Confirm for showing the product; unseen for the practice hand.** The product comes first at Lichess and Polymarket (`lichess-home.phone.first.png`, `polymarket-home.desktop.first.png`). A practice hand should deal as the real game does.
Earlier evidence (strong for browsing before sign-up, weak for the practice hand's effect): [Login walls](https://www.nngroup.com/articles/login-walls/), [UK free-play standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-6-result-determination-for-play-for-free-games)

**5. Disclose bots on the home page and in lobby rows. Unseen.** No capture shows a bot label; rooms only talk about detecting or excluding bots (`coinpoker-integrity`, `phenom-home`).
Earlier evidence (strong): [UK standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-16-use-of-third-party-software)

**6. A "test network, chips have no value" strip on every screen. Unseen.** The closest thing is a "not real money" line in Replay's footer (`replay-home`). Keep the strip readable, and repeat it beside the main action, balance and claim button.
Earlier evidence (strong for a readable statement, weak for the strip): [Ruling summary](https://cms.law/en/gbr/legal-updates/upheld-asa-rules-against-gambling-ads-in-their-latest-action-against-social-casinos), [play-money help page](https://www.casino.org/replaypoker/help)

**7. A clearer, safer table. Change.** Captures confirm fixed bottom actions, presets, amounts on buttons and tick boxes away from live buttons (`crop-pokerstars-table.png`, `clubwpt-download.desktop.full`). Preset lists differ by room, so 1/3, 1/2, 2/3, pot, all-in stays our choice; add a distinct Fold color (`phenom-download.desktop.first`). Acting on release, starting at the minimum and confirming an all-in are unseen.
Earlier evidence (strong for limiting the slider and acting on release, medium for placement and size): [Slider controls](https://www.nngroup.com/articles/gui-slider-controls/), [acting on release](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation)

**8. Balance always visible. Unseen.** No signed-in table was reachable; app pictures show a lobby balance (`crop-888.png`). Splitting it into lobby balance, chips at tables and pending amounts remains a proposal.
Earlier evidence (strong): [UK account information](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-1-customer-account-information), [Malta directive](https://www.mga.org.mt/app/uploads/Directive-2-of-2018-Player-Protection-Directive.pdf)

**9. Named stages for pending transactions. Unseen.** No capture shows a transaction in progress. Keep "Sent", "Confirming", "Done", a block explorer link and lasting error messages.
Earlier evidence (strong for feedback and lasting errors, weak for these names): [System status](https://www.nngroup.com/articles/visibility-system-status/), [notification types](https://www.nngroup.com/articles/indicators-validations-notifications/)

**10. Fee and arriving amount before confirming. Change.** No confirm screen was seen. The public pages suggest showing cost and limits earlier too, on the method itself (`coinpoker-cashier.desktop.full`, `phenom-funding.desktop.full`).
Earlier evidence (strong): [Ontario standards](https://www.agco.ca/en/book/export/html/245361), [confirmation rules](https://www.nngroup.com/articles/confirmation-dialog/)

**11. Leaderboard with the player's own rank and neighbors. Unseen.** An own-rank row would be our own addition (`wsop-leaderboard`, `chesscom-leaderboard`).
Earlier evidence (weak): [Chess leaderboards](https://support.chess.com/en/articles/8705280-what-are-leaderboards), [field experiment, seen only as a search summary](https://aisel.aisnet.org/icis2021/user_behaivors/user_behaivors/19)

**12. One money page, and "My hands" in the account menu. Confirm for one money area; unseen for "My hands".** Phenom's pictured deposit window keeps deposit, withdraw and transactions together (`phenom-funding`).
Earlier evidence (weak for this layout, strong for keeping history available): [UK account information](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-1-customer-account-information), [a room's hand history](https://somuchpoker.com/online-poker/coinpoker/hand-history)

**13. Calm dark surfaces, color and motion. Confirm for surfaces and color; unseen for motion.** Close dark steps with one action color recur (`stake-home.desktop.first.png`, `888-home.desktop.full.png`). Keep brass for the main action, turn marker and dealer marker. Keep motion short and honor "reduce motion".
Earlier evidence (strong): [Dark mode problems](https://www.nngroup.com/articles/dark-mode-users-issues/), [reduced motion](https://w3c.github.io/wcag/understanding/animation-from-interactions.html)

### New recommendations that the captures support

**A. A tall phone table with presets directly above three equal buttons.** Let the table take most of the screen, player at the bottom, pot label against the board, and presets above Fold, Check or Call, and Bet or Raise with the amount on the button. Keep a typed amount and 44 px controls. The evidence is in parts:

- Tall table and three equal bottom buttons with the amount in the label: `crop-pokerstars-table.png` and `crop-fanduel.png` (Fold, Check, Bet 30,000), and `888-phones.png` with `crop-888.png` (Fold, Call 20, Raise to 40; tall oval).
- Pot label right above the board: `crop-pokerstars-table.png`, which has a slider with minus and plus and no pot-fraction presets.
- Presets above the buttons: `pp-mobile.png` (three round presets above three round buttons) and `betmgm-pokerapp.shots-crop` (three presets above two buttons, not three; their under-44 px size is inferred).
- Side column instead: 888 and Phenom (`crop-888.png`, `phenom-download.desktop.first`).

All of this comes from the rooms' own marketing and App Store pictures, not from a running client, and sizes read from them are estimates.

**B. A live table that a signed-out visitor can watch.** No poker room captured shows one, so this would set the site apart. Lichess shows how (`lichess-tv.phone.first.png`).

**C. A plain "how a hand is checked" page.** Rooms that show anything show a certificate or seal, not a per-hand check (`acr-rng.desktop.full`, `coinpoker-rng.desktop.full`). Walk through one real hand with its id, link it from the table, date it, use no PDF and claim only what can be proved (`bcgame-fair.desktop.full.png` (seen behind a region notice), `phenom-security.desktop.full`). The page must still say that the operator can see cards in this version.

**D. Lobby rows built like sportsbook price rows.** Name and stakes on the left, fixed-width number columns, one 48 px action cell with a two-line label, one column header per group and 2 to 4 px gaps (`draftkings-nfl.phone.first`, `betmgm-home.phone.first`). Show seats as "n / max" (`replay-home.desktop.full`). This is borrowed from sports betting; no poker room showed it.

**E. A labeled bottom bar with a docked "your seat" bar.** Show the docked bar only when the player holds a seat, and keep fixed layers well under BetMGM's 31% (`betmgm-home.phone.first`).

**F. One card and one button per limits tool.** Give each a plain sentence or money example, state when a change takes effect and reach the page from the header (`partypoker-safer.desktop.full.png`, `bet365-limits.desktop.full`, `draftkings-rg.desktop.full`).

**G. Cashier facts before the click.** Show method, minimum, maximum and fee on each choice, with one wrong-network warning (`coinpoker-cashier.desktop.full`, `phenom-funding.desktop.full`).

**H. Leaderboard rows that work on a phone.** About 48 px rows with rank, name and one number, filters above, the board first and the whole row as the link (`wsop-leaderboard`, `polymarket-leaderboard.phone.first.png`).

## Where the research disagrees with a current choice

**Identical home page buttons.** Usability guidance gives the top task the most visual weight and warns that if everything is emphasized, nothing stands out. It gives no fixed number of buttons. You asked on 2026-12-25 for the home page's three actions to look identical, and the mockups follow your order. The calmest captured screens lead with one button (`replay-home.desktop.first`). [Home page principles](https://nngroup.com/articles/homepage-design-principles/)

**The phone "Menu" button.** The phone header hides navigation behind "Menu". The cited study found hidden navigation was used less and cut discoverability by more than 20%. The captures are split: several good sites use a menu button, while betting and market sites favor a bottom bar. [Hidden menu study](https://www.nngroup.com/articles/hamburger-menus/)

**White text.** Material's guidance avoids pure white text on dark because it can appear to vibrate. It uses softer levels of white, and faint levels still need a contrast check. [Material dark theme](https://codelabs.developers.google.com/codelabs/design-material-darktheme)

**Leaderboards, if stakes become real.** A UK financial regulator found that leaderboards, badges and alerts in trading apps were linked to riskier or more frequent trading. This shows association, not cause, and it concerns trading, not poker. [FCA research](https://www.fca.org.uk/publications/research-articles/gaming-trading-how-trading-apps-could-be-engaging-consumers-worse)

**House bots, if stakes become real.** Labeling them suits a test room. Round 1 could not settle whether an operator may run bots for real money, and one researcher advises removing them before then.

**Practice before any check.** A trade article says the UK requires age and identity verification even before free play. Whether it would apply to the site is a legal question this research does not answer. [Trade article](https://igamingbusiness.com/marketing-affiliates/ux-design/ux-gambling-industry-regulations-funnels-uk-germany-brazil/)

**How many transaction stages.** One vendor document recommends only "Pending" and "Complete", plus "Failed", and no confirmation counter on networks that finalize quickly. That is less detail than recommendation 9. [Vendor document](https://docs.arc.io/integrate/wallets/transaction-lifecycle) (summary only)

## Patterns to avoid

A "dark pattern" is a design that steers people against their own interest.

### Push-to-play patterns seen on crypto casinos

- Promotion and raffle cards, VIP-progress boosts and a "playing" count on every tile (`stake-lobby.desktop.first.png`).
- Tournament countdowns with prize money and promotion banners above the games (`shuffle-home.phone.full.png`, `shuffle-home.desktop.first.png`, seen behind a region notice).
- A deposit bonus atop the navigation, lottery countdowns with "Bet Now" and a big-wins ticker (`bcgame-home.desktop.first.png`, `bcgame-home.desktop.full.png`, seen behind a region notice).
- A jackpot counter, draw countdown, winners ticker and seasonal decoration on buttons (`roobet-home.desktop.full.png`, seen behind a region notice).
- Live bet amounts printed under the safety policy (`roobet-rg.desktop.full.png`, seen behind a region notice).

### Patterns from rules and guidance

- **Automatic rebuys or top-ups.** UK guidance says poker players must choose each rebuy. One note reports that a large room nevertheless kept an auto rebuy option in the UK after revised guidance, so check the current text. [UK product design standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design)
- **Cancelling a withdrawal.** The UK bans it, and offering to redeposit pending funds is also ruled out. A New Jersey rule document (the link is filed under proposed rules; its current status was not checked) bars cancellation within 3 days of the request. [New Jersey rule document](https://www.nj.gov/oag/ge/docs/ProposedRules/oct2026/OnlineResponsibleGamingAdoption10192026.pdf)
- **High or suggested amounts.** In a British trial, low-value or free-text limit boxes led to limits 45 to 46% lower than high-value menus; the fall in deposits was not statistically significant. A Dutch draft rule notified to the EU (whether it is in force was not checked) forbids suggested limit amounts. [Trial report](https://www.gambleaware.org/media/dg5hsgpb/remoteinterventions-gambling-anchoringreportfinal.pdf), [Dutch draft rule](https://technical-regulation-information-system.ec.europa.eu/en/notification/25621/text/D/EN)
- **Bet-again prompts, urgency and false countdowns.** UK advertising rules restrict urgency, and EU consumer law treats false countdowns as unfair (the latter seen only as a summary). [ASA guidance](https://www.asa.org.uk/news/responsibility-and-problem-gambling-guidance.html)
- **Luring back, urging players to win back losses, or celebrating losses.** Applying the UK casino rule on win effects to poker is our own reading. [UK standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design)
- **Hidden or slow safety tools, or promotions beside them.** [Review of gambling dark patterns](https://real.mtak.hu/237479/1/2006-article-p99.pdf) (it notes limited behavioral evidence)
- **A big "Deposit" beside a faint decline, or repeated asking.** [EU Digital Services Act](https://eur-lex.europa.eu/eli/reg/2022/2065/oj)
- **Pre-ticked marketing consent.** [UK condition 5.1.12](https://www.gamblingcommission.gov.uk/licensees-and-businesses/lccp/condition/5-1-12-direct-marketing-preferences)
- **Fake winner feeds or unlabeled bot chat.** [Scam warning signs](https://sigma.world/play/blog/how-to-spot-scam-crypto-casino/) (summary only)
- **Asking for notification permission as the page loads.** [Permission guidance](https://web.dev/articles/push-notifications-permissions-ux)

## Rules that would apply before real money

The site is a test network with valueless chips today. This is design research, not legal advice. Which rules apply depends on the license and where players are, so a lawyer must confirm.

Most UK casino protections, such as session reality checks, do not reach player-against-player poker. These items still matter:

- Age and identity checks, an 18+ mark, operator contact details, license status and help links.
- Deposit limits offered before the first deposit, with no suggested amounts. In the UK, lowering applies at once and raising waits 24 hours. [UK financial limits](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-12-financial-limits)
- Time-outs and self-exclusion (a player blocking themselves), with withdrawal still open. [UK self-exclusion condition](https://www.gamblingcommission.gov.uk/licensees-and-businesses/lccp/condition/3-5-3-remote-sr-code)
- A manual choice for every rebuy, and no cancelling of withdrawals.
- Rake (the house fee) and rules disclosed before play.
- Measures against collusion and bots, a published policy and a way to report. [UK collusion standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-11-limiting-collusion-and-cheating)
- A clock when a full-screen view hides the device clock.
- A separate, explicit opt-in for real stakes, with test balances never converted. This is the researcher's design reading.

## Gaps

- **Poker lobby and table.** No poker room's live lobby or table could be seen signed out. Table findings come from the rooms' own marketing and App Store pictures, which may differ from the shipped app.
- **Sizes.** Sizes measured from pictures are estimates.
- **Blocked sites.** Six sites gave little or nothing, as listed above.
- **Not seen.** Signed-in screens, motion, sound, turn timers in action, screen-reader support and any crypto casino poker table.
- **Round 1 gaps that remain.** No benchmark for a wallet-based, test-chip sign-up path, no study of low-player-count screens, no credible independent review of the major crypto casinos, and some safer-gambling law texts not retrieved.

## Method

Round 2 captured public pages only, signed out. No account was created and nothing was typed. No cookie banner was accepted or otherwise clicked, so banners appear in the shots and hide parts of some screens. Each page was captured at desktop and phone size with a dump of its structure and styles, and five analysts wrote teardowns from what they saw.

On BC.Game, Roobet and Shuffle a region notice covered the page. The capture tool clicked nothing and did not dismiss it. The analysts described what the screenshots and structure dumps showed of the page behind the notice. Findings from those pages are marked "seen behind a region notice" and are weaker evidence.

Other blocked pages were recorded and not worked around. Two exceptions to note: one bet365 address was loaded a second time, and a second PokerStars country address was tried before the region rule was understood. One further site was excluded because the browser tool refused it. Some phone loads also failed.

The screenshots are kept outside the repository. The teardowns are in `docs/design/research/teardowns/`, with every observation and capture file name. The page count comes from their capture tables and includes redirects, "not found" pages and blocked pages.
