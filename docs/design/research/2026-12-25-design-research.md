# Design research findings

Date: 2026-12-25. This is design research, not legal advice.

## Summary

Seven research notes covered lobby and table design, crypto gambling sites, phone use, home pages and first visits, safer-gambling rules, visual style, and account pages. All used public web pages.

The notes report 173 sources read in full (28, 26, 25, 28, 30, 22 and 14). Many were read through a tool that condenses the page first. The total counts a source again when two notes used it. Three notes report 90 sources seen only as search summaries (19, 17 and 54). The other four give no count.

The five changes that matter most:

1. Make betting on a phone hard to get wrong: fixed action buttons, preset amounts, and a slider that is only secondary.
2. Show tables, and offer a practice hand, before asking for a wallet.
3. Replace the hidden phone menu with a visible bottom bar.
4. State plainly that chips have no value, and label every bot.
5. On money actions, show the balance, the fee, what arrives, and each stage of a pending transaction.

## Recommendations

Strength means: **strong**, an official rule, first-party documentation or a measured study; **medium**, several trade-press reports; **weak**, one source, a forum or a search summary. "(summary only)" marks a page nobody opened.

### 1. One row per stake, with "Seat me" and an expander

**Change.** Show one lobby row for each stake. "Seat me" fills the fullest table. An expander lets a player choose a table or seat, or just watch.

**Why.** A large poker room tried grouped rows with a "seat me" button to fix long lists and many one-player tables. The noted downside was that it hurts players who want short-handed games. In 2025 the same room removed table choice at low stakes on its global site, and players complained that they could no longer watch before joining. Keeping choice and watching is the researcher's conclusion from those complaints.

**Strength.** Medium.

**Sources.** [Table grouping trial](https://pokerfuse.com/news/poker-room-news/pokerstars-to-address-lobby-concerns-with-table-groupings/), [2025 lobby change](https://www.pokerlistings.com/news/pokerstars-tweaks-cash-game-lobby-what-you-need-to-know), [player complaints](https://pokerfuse.com/latest-news/2025/7/pokerstars-no-longer-lets-you-pick-table-low/)

### 2. A waiting list for full tables

**Change.** Offer "Join waitlist" on a full table and tell the player when a seat opens, with a short window to accept.

**Why.** One review of a room without a waiting list called it the biggest thing missing, since players had to watch and wait. Another room added a full-width "Join Waitlist" button on phones.

**Strength.** Weak.

**Sources.** [Room review](https://www.bettingusa.com/poker/reviews/global-poker/), [room changelog](https://phenompoker.featurebase.app/changelog), [waiting list guide](https://somuchpoker.com/poker-term/poker-seating-list-expert-guide) (summary only)

### 3. A visible bottom bar on phones

**Change.** Use four labeled tabs (Tables, Practice, Leaderboard, Account) in place of a hidden menu, and keep main actions within thumb reach. At the table, the action buttons replace the bar, with a labeled exit at the top. One note suggested different tabs (Lobby, My table, Cashier, Account), so the exact set is a design choice.

**Why.** In a study of 179 participants on 6 sites, people used hidden navigation less than visible or combined navigation (57% against 86% on phones). Apple's guidance says a tab bar is for moving between sections, should stay visible and should not overflow into "More". Touch targets need real size: Apple's default control is 44 by 44 points. Thumb-reach data is old (2013), and its author later said his reach drawings were inaccurate.

**Strength.** Strong for visible navigation.

**Sources.** [Hidden menu study](https://www.nngroup.com/articles/hamburger-menus/), [Apple tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars.md), [touch target size](https://www.nngroup.com/articles/touch-target-size/), [how people hold phones](https://www.uxmatters.com/mt/archives/2013/02/how-do-users-really-hold-mobile-devices.php)

### 4. Tables and a practice hand before any wallet step

**Change.** Put real tables on the first phone screen of the home page. Let a visitor look around and try a practice hand before connecting a wallet.

**Why.** Usability guidance says to show real samples of the product high on the page and to ask for an account only when someone commits. A language-learning app raised daily active users by about 20% by moving sign-up after the first lesson, but that is not a gambling product. No source gave a figure for guest or demo play in poker. A practice hand is new engineering, and it should deal as the real game does: advertising and licensing rules fault free play that wins more often.

**Strength.** Strong for browsing before sign-up. Weak for how much a practice hand would help here.

**Sources.** [Home page principles](https://nngroup.com/articles/homepage-design-principles/), [login walls](https://www.nngroup.com/articles/login-walls/), [sign-up timing tests](https://review.firstround.com/the-tenets-of-a-b-testing-from-duolingos-master-growth-hacker), [ruling on a misleading demo](https://www.asa.org.uk/rulings/cassava-enterprises-gibraltar-ltd-a13-241431.html), [UK free-play standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-6-result-determination-for-play-for-free-games)

### 5. Disclose bots on the home page and in lobby rows

**Change.** Label bots on the home page, lobby rows, seats and help pages.

**Why.** The UK standard requires operator-run bots to be disclosed clearly and prominently, including on home pages and in rules or help pages. It also asks the operator to say whether players may use software. Labeled bots are better than an invented player count.

**Strength.** Strong.

**Sources.** [UK standard on third-party software](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-16-use-of-third-party-software)

### 6. A "test network, chips have no value" strip on every screen

**Change.** Add a thin but clearly readable strip. Repeat the statement beside the main action, the balance and the claim button.

**Why.** The UK advertising regulator upheld complaints where social-casino ads suggested real money could be won, and a small, faint or late disclaimer did not fix that. Established play-money rooms say plainly that their chips have no value. The every-screen strip itself is the researcher's proposal, so keep "thin" from becoming "hard to read".

**Strength.** Strong for a readable statement. Weak for the strip as a format.

**Sources.** [Ruling summary](https://cms.law/en/gbr/legal-updates/upheld-asa-rules-against-gambling-ads-in-their-latest-action-against-social-casinos), [play-money statement](https://www.pokerstars.com/poker/), [play-money help page](https://www.casino.org/replaypoker/help)

### 7. A clearer, safer table

**Change.**

- Make cards and numbers larger, and keep names and stacks high in contrast.
- Show preset bet buttons first (1/3, 1/2, 2/3, pot, all-in), plus a typed amount and plus and minus steps. The slider comes second.
- Keep Fold, Check/Call and Bet/Raise in the same places on every betting round.
- Put "decide in advance" tick boxes away from where live buttons appear.
- Start the bet amount at the minimum, act when the finger lifts so a player can slide off to cancel, and ask for confirmation only on an all-in.

**Why.** Sliders are hard to set precisely by touch, and Apple advises pairing one with a text field and step buttons. Players of two other rooms reported accidental calls or all-ins when a control changed or a new one sat where "Call" normally is. Another redesign drew complaints about dark red text, and a report of smaller cards causing eye strain comes from a weak, unverified site. The exact preset list is our choice: rooms differ, and no note mentions a 2/3 button.

**Strength.** Strong for limiting the slider and acting on release. Medium for button placement and size.

**Sources.** [Slider controls](https://www.nngroup.com/articles/gui-slider-controls/), [Apple sliders](https://developer.apple.com/design/human-interface-guidelines/sliders.md), [acting on release](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation), [preset sizes on phones](https://ggpoker.com/blog/all-about-the-ggpoker-mobile-app/), [tick box misclicks](https://forum.casino.org/t/plz-fix-the-stupid-button-placement/45225), [control where Call sits](https://pokerfuse.com/news/poker-room-news/221095-traffic-soars-software-issues-plague-new-wsop/), [hard-to-read text](https://pokerfuse.com/news/poker-room-news/221052-wsop-deploys-new-table-layout-pa-ahead-software/), [eye strain report](https://pokerrift.com/news/ggpoker-ui-update-eye-strain-complaints/), [confirmation rules](https://www.nngroup.com/articles/confirmation-dialog/)

### 8. Balance always visible

**Change.** Show the balance at the table and on every money screen, split into the lobby balance, chips at tables and amounts still pending. The split is the researcher's proposal.

**Why.** UK rules require the current balance, or an easy link to it, on gambling screens including poker tables and on money pages. Malta's rules require balance and currency to be visible at all times.

**Strength.** Strong.

**Sources.** [UK account information standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-1-customer-account-information), [Malta player protection directive](https://www.mga.org.mt/app/uploads/Directive-2-of-2018-Player-Protection-Directive.pdf)

### 9. Named stages for pending transactions

**Change.** Show "Sent", "Confirming" and "Done", with a link to the public transaction record (the block explorer). When something fails, give the reason and the next step, and keep the message until the player dismisses it.

**Why.** Usability guidance asks for immediate feedback and a progress indicator for slow processes, and warns that brief pop-up messages ("toasts") get missed. A large exchange names each withdrawal stage and shows why one failed.

**Strength.** Strong for feedback and lasting errors. Weak for these exact stage names.

**Sources.** [Showing system status](https://www.nngroup.com/articles/visibility-system-status/), [error and notification types](https://www.nngroup.com/articles/indicators-validations-notifications/), [pending transaction display](https://www.rainbowkit.com/docs/recent-transactions), [exchange withdrawal stages](https://support.kraken.com/articles/360000674046-Cryptocurrency-withdrawal-statuses) (summary only)

### 10. Fee and arriving amount before confirming

**Change.** Show "You send, network fee, you receive" before the player confirms. Name the outcome on the button, for example "Withdraw 1,200 chips".

**Why.** Ontario requires fees to be disclosed before any deposit or withdrawal. Confirmation guidance says to restate the action and its effect and to label buttons with the outcome, not "Yes". It also says never to confirm routine actions.

**Strength.** Strong.

**Sources.** [Ontario standards](https://www.agco.ca/en/book/export/html/245361), [confirmation rules](https://www.nngroup.com/articles/confirmation-dialog/), [fee display example](https://robinhood.com/support/articles/crypto-transfers) (summary only)

### 11. Leaderboard with the player's own rank and neighbors

**Change.** Always show the player's own row and the players just above and below. Say what is missing to qualify, and show the true size of the field.

**Why.** A field experiment found that showing nearby competitors may drive engagement better than a top-only list, but only its search summary was seen. A large chess site shows a player's own rank and percentile. Ranking by a rate with a minimum number of hands is the researcher's suggestion, as fairer to casual players.

**Strength.** Weak for neighbors. Weak for showing own rank (one source).

**Sources.** [Chess leaderboards](https://support.chess.com/en/articles/8705280-what-are-leaderboards), [field experiment](https://aisel.aisnet.org/icis2021/user_behaivors/user_behaivors/19) (summary only), [design advice](https://yukaichou.com/advanced-gamification/how-to-design-effective-leaderboards-boosting-motivation-and-engagement/) (summary only)

### 12. One money page, and "My hands" in the account menu

**Change.** Put balances, deposit to the lobby balance, withdraw and recent transactions on one page. Add "My hands" to the account navigation.

**Why.** Account menus work as navigation, and items are clearer when named by task. UK rules require players to be able to see at least three months of history themselves. No survey of what players value in hand history was found.

**Strength.** Weak for this exact layout. Strong for making history available.

**Sources.** [UK account information standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-1-customer-account-information), [account menu structure](https://baymard.com/research-articles/account-drop-down-structure) (summary only), [a room's hand history](https://somuchpoker.com/online-poker/coinpoker/hand-history)

### 13. Calm dark surfaces, color and motion

**Change.** Separate dark surfaces by shade, not by shadow. Give each color one job; keep brass for the main action, the turn marker and the dealer marker. Keep motion short, never let it delay an action, and honor the device's "reduce motion" setting.

**Why.** Shadows do not create depth on dark backgrounds, and thin grey lines can vanish. Highly saturated colors read poorly there. Motion guidance puts small changes around 100 milliseconds and pop-up windows at 200 to 300 milliseconds. Color must never be the only signal for suits, wins or warnings.

**Strength.** Strong.

**Sources.** [Dark mode problems](https://www.nngroup.com/articles/dark-mode-users-issues/), [Material dark theme](https://codelabs.developers.google.com/codelabs/design-material-darktheme), [color scale roles](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale), [animation duration](https://www.nngroup.com/articles/animation-duration/), [motion styles](https://carbondesignsystem.com/elements/motion/overview/), [reduced motion](https://w3c.github.io/wcag/understanding/animation-from-interactions.html)

## Where the research disagrees with a current choice

**Identical home page buttons.** Usability guidance gives the top task the most visual weight and warns that if everything is emphasized, nothing stands out. It gives no fixed number of buttons. You asked on 2026-12-25 for the home page's three actions to look identical, and the mockups follow your order. [Home page principles](https://nngroup.com/articles/homepage-design-principles/)

**The phone "Menu" button.** The phone header now hides navigation behind "Menu". The cited study found hidden navigation was used less and cut discoverability by more than 20%. [Hidden menu study](https://www.nngroup.com/articles/hamburger-menus/)

**White text.** Material's guidance avoids pure white text on dark because it can appear to vibrate. It uses softer levels of white, and faint levels still need a contrast check. [Material dark theme](https://codelabs.developers.google.com/codelabs/design-material-darktheme)

**Leaderboards, if stakes become real.** A UK financial regulator found that leaderboards, badges and alerts in trading apps were linked to riskier or more frequent trading. This shows association, not cause, and it concerns trading, not poker. [FCA research](https://www.fca.org.uk/publications/research-articles/gaming-trading-how-trading-apps-could-be-engaging-consumers-worse)

**House bots, if stakes become real.** Labeling them suits a test room. The notes could not settle whether an operator may run bots for real money, and one researcher advises removing them before then.

**Practice before any check.** A trade article says the UK requires age and identity verification even before free play. Whether it would apply to the site is a legal question this research does not answer. [Trade article](https://igamingbusiness.com/marketing-affiliates/ux-design/ux-gambling-industry-regulations-funnels-uk-germany-brazil/)

**How many transaction stages.** One vendor document recommends only "Pending" and "Complete", plus "Failed", and no confirmation counter on networks that finalize quickly. That is less detail than recommendation 9. [Vendor document](https://docs.arc.io/integrate/wallets/transaction-lifecycle) (summary only)

## Patterns to avoid

A "dark pattern" is a design that steers people against their own interest.

- **Automatic rebuys or top-ups.** UK guidance says poker players must choose each rebuy. One note reports that a large room nevertheless kept an auto rebuy option in the UK after revised guidance, so check the current text. [UK product design standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design)
- **Cancelling a withdrawal.** The UK bans it, and offering to redeposit pending funds is also ruled out. A New Jersey rule document (the link is filed under proposed rules; its current status was not checked) bars cancellation within 3 days of the request. [UK standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design), [New Jersey rule document](https://www.nj.gov/oag/ge/docs/ProposedRules/oct2026/OnlineResponsibleGamingAdoption10192026.pdf)
- **High or suggested amounts.** In a British trial, low-value or free-text limit boxes led to limits 45 to 46% lower than high-value menus; the fall in deposits was not statistically significant. A Dutch draft rule notified to the EU (whether it is in force was not checked) forbids suggested limit amounts. [Trial report](https://www.gambleaware.org/media/dg5hsgpb/remoteinterventions-gambling-anchoringreportfinal.pdf), [Dutch draft rule](https://technical-regulation-information-system.ec.europa.eu/en/notification/25621/text/D/EN)
- **Bet-again prompts and urgency.** UK advertising rules restrict urgency such as "bet now". [ASA guidance](https://www.asa.org.uk/news/responsibility-and-problem-gambling-guidance.html)
- **False countdowns or scarcity.** EU consumer law treats them as unfair. [Legal commentary](https://www.osborneclarke.com/insights/digital-fairness-act-unpacked-dark-patterns) (summary only)
- **Luring back or urging players to win back losses.** [UK standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design)
- **Celebrating losses.** A UK casino rule bans win effects when the return is at or below the stake; applying it to poker is our own reading. A sample of slot games often did this, and the authors advise against it. [UK standard](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design), [sound study](https://www.cambridge.org/core/product/5EDC0F428BC06371179A8636250BA204/core-reader)
- **Hidden or slow safety tools, or promotions beside them.** [Review of gambling dark patterns](https://real.mtak.hu/237479/1/2006-article-p99.pdf) (it notes limited behavioral evidence), [a Dutch draft rule notified to the EU (whether it is in force was not checked)](https://technical-regulation-information-system.ec.europa.eu/en/notification/25621/text/D/EN)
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

- **Lobby and table.** No source described six-seat geometry or where the player, dealer button and pot sit. No app screens were viewed.
- **Crypto sites.** No credible independent review of the major crypto casinos was found, and their home pages were not captured. No standard wording for disclosing limits of fairness was found.
- **Phones.** Sportsbook evidence is thin. No research covered poker turn timers, button colors for fold, call and raise, or screen-reader support in poker apps.
- **First visits.** No benchmark exists in the notes for a free, wallet-based, test-chip sign-up path. No source tested low-player-count screens for poker. The onboarding note did not research US state rules.
- **Safer gambling.** Some texts were not retrieved, including the Swedish law and the Danish order. European accessibility duties were not researched. No poker research on tilt or time pressure was found.
- **Visual style.** No authoritative source covered flat versus textured tables, chip drawing, poker animation timing, avatars or gaming typefaces.
- **Account pages.** No study covered preset reactions versus typed chat, leaderboards with few players, or which statistics casual players value.

## First-hand look

The lead looked at four public home pages in a browser on 2026-12-25, without signing in: a crypto poker room (dark page, one red primary button, professional players' photos as the hero, a live count of players online in a corner), two chess sites (one puts a playable board first with a single green button; the other opens straight onto a grid of game speeds that start a game in one click, with live games below), and a prediction market (a live market with real numbers fills the first screen, with no marketing headline at all). The common thread: the product itself is the first thing a visitor sees. Two other poker sites could not be opened by the browser tool.
