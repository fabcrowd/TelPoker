# TelcoinPoker brand guide

**The idea.** A private card room at night, with one lamp over the felt, where every hand is written to a chain of blocks. The mark is a spade whose top is cut off as a lid, the way the top face of a block is drawn. It reads as cards first and as a block second, and the cut gives it a face: a player in shades.

The mark is brass. The body is one tone, `--brass-500`, both halves alike, and the lid and the stem are the lighter `--brass-300`. A gap of ground sets the lid apart from the body, and a second gap sets the stem apart, which is still the lamp's light on the felt. On the site the mark stands in brass next to the name, which stays in `--text`.

## Logo

| Form | Files | Use |
|---|---|---|
| Mark | `mark-*.svg` | Icons and small spaces, next to or under the name |
| Horizontal lockup | `lockup-horizontal-*.svg` | The default: header, footer, documents |
| Stacked lockup | `lockup-stacked-*.svg` | Centered or narrow spaces |
| Telegram photos | `telegram/group.png`, `telegram/help-bot.png`, `telegram/admins.png` | The group, its help bot and the admins' group (`docs/LAUNCH.md` 9b) |

Each form comes in three colorings: `brass-on-ink` (the first choice: the header, the footer, icons, the share image `web/public/og.png`, any dark ground: the body in `--brass-500`, the lid and the stem in `--brass-300`), `one-color-light` (on a dark ground where one ink is wanted, as in the Telegram group's photo) and `one-color-dark` (on a light ground or in print).

- **Clear space:** at least a quarter of the mark's height on every side. The app icons keep it inside their own square: the mark is drawn at 76% of it (`ICON_SCALE` in `web/scripts/og-image.mjs`).
- **Minimum size:** mark 16 px (use `web/public/favicon.svg` there, which has its own ink ground), horizontal lockup 20 px high, stacked lockup 56 px high.
- **Round frames:** Telegram and some phones show a square picture in a circle. The Telegram photos are 640 px squares with the mark at 62% in the middle: `#f2f5f7` on `#0b0f12` for the group, `#0b0f12` on `--brass-500` for the help bot and `#0b0f12` on `#f2f5f7` for the admins' group, so the three differ in a chat list. The bot's photo is set with BotFather's `/setuserpic`.
- **Wordmark:** one word, "TelcoinPoker", in one color. Archivo at 116% width, "Telcoin" at weight 560 and "Poker" at 820, letter-spacing -0.012em. In the lockup files it is drawn as outlines.
- **Felt print:** on the felt of a table, and only there, the horizontal lockup is printed faint: the light coloring at 7% opacity, 30 px high in the table's own pixels, and larger on a table drawn small, so that it is never under 20 px on screen. Fading is not a fourth coloring: the ink stays `--text` (`#f3ead7`), and the `one-color-light` files keep their own ink, `#f2f5f7`.
- **Without the font:** a page that does not serve Archivo draws the outlined lockup file, never the name in another typeface. The operator's dashboard at `/admin` does this.

In the web app use the components in `web/src/app/BrandMark.tsx`: `<BrandMark size={28} />` and `<BrandLockup form="horizontal" | "stacked" size={28} />`, where `size` is the height of the mark. The wordmark there is real text.

The two paths of the mark (`MARK_SHADE`, the body; `MARK_LIGHT`, the lid and the stem) live in that file and in `favicon.svg`, and a test keeps the nine logo files equal to them, each in the fills of its coloring (the Telegram photos, the share image and the app icons are not checked by a test: redraw them together). After a change to the mark, run `node scripts/og-image.mjs` in `web/` to redraw the share image and the app icons. The logo files here and the mark in the artboards of `docs/design/canvas/project/` have to be redrawn too (the six of the group "Site structure, 2026-12-24"; the older artboards draw their header with an earlier picture, a brass card with a dark spade).

## Color

Felt and wood, the two materials of a poker table. Wood is the room and its ordinary buttons, felt is every panel you read and every field you fill in, cream is the text, a solid fill of bright brass is the one main thing to press and a brass word is a link. The tokens live in `web/src/app/globals.css`.

### Wood: the ground

Use it for the page, the bars that stand on it and the ordinary button. Never fill a card, a list or a form with wood.

An ordinary button, one with a label that is not the screen's main action, is `--wood-600` with a `--brass-500` edge and `--text` words, and `--wood-500` under the pointer. It is the same on the ground, on a bar and on a felt panel, so it never reads as part of the panel.

| Token | Hex | Job |
|---|---|---|
| `--ink-950` | `#100b09` | Footer ground |
| `--ink-900` | `#18100c` | Page ground, with a faint grain (`--grain`) |
| `--wood-800` | `#251a15` | Header, table top bar, tab bar |
| `--wood-600` | `#3d2c22` | Edges and rules on wood, and the fill of an ordinary button. Never the only edge of a control: it is too faint |
| `--wood-500` | `#4d382b` | An ordinary button under the pointer |

The browser bar and the installed app take the wood ground, `--ink-900`. The app icons and the share image keep their own dark ground.

### Felt: panels and controls, and the table

Use it for the panels and fields that stand on the wood, and for the table. Never use it for the page ground, the header, the footer or an ordinary button.

| Token | Hex | Job |
|---|---|---|
| `--ink-850` | `#08262c` | Wells inside felt: inputs, chat lists, seat plates, Fold |
| `--ink-800` | `#0d3239` | Panels, cards, menus, dialogs, the table's control block |
| `--ink-750` | `#0f3a42` | A marked or hovered row |
| `--ink-700` | `#103e46` | Toasts and pop-ups, hovered menu items and icon buttons |
| `--ink-600` | `#12454d` | A hovered row button with no fill ("Watch"), a chosen segment or tab, tags and tracks |
| `--line` | `#1f5a62` | Dividers and the edges of wells, lists and keys, on felt and on the ground. Never the border of a control |
| `--felt-line` | `#5f9ea4` | Edges of form fields, the box of the table's pre-action buttons, switches, slider and progress tracks, seat marks and choices, of quiet buttons with no fill (a row's "Watch"), of the action controls and presets in the table's control block, of the table's icon buttons in that block and the drawer, and of portraits at the table. A native checkbox sets no edge of its own: the browser draws it. At least 3:1 on the felt surfaces above. Never a fill or text |
| `--felt-mid` | `#17636c` | The playing felt, with `--felt-hi` and `--felt-lo`. A player may pick another table felt |

### Brass rim

`--brass-700`, `#8f6a26`, reached as `--line-strong`: the thin border of panels and tags, and of the table's icon buttons outside its control block and drawer. It also edges flags, key caps, step icons, the portraits of the lobby's preview, the loading table, the hover mark of a contents list, the pinned leaderboard row and the drawing of the lamp. It is under 3:1 on the panel felts (`--ink-800` 2.78, `--ink-750` 2.50, `--ink-700` 2.37, `--ink-600` 2.15), so it is never the only edge of a field, box, switch or track. It is 3.22 on the darkest felt well, `--ink-850`, where seat plates use it, and 3.81 on the wooden page ground, `--ink-900`. Never text and never a fill.

### Bright brass

`--brass-500` `#e9b44c` and `--brass-300` `#f6d48a`. One solid brass button per screen, for the main action, plus the jobs listed below.

### Cream: the text

Never a large background.

| Token | Hex | Job |
|---|---|---|
| `--text` | `#f3ead7` | Headings, numbers, names, the name in the logo |
| `--text-2` | `#d6cbb4` | Copy |
| `--text-3` | `#bcb39f` | Labels and fine print |

### Signals, always with a word or a shape

| Token | Hex | Job |
|---|---|---|
| `--tel-400` | `#4cc2ff` | Marks of what is on chain, and the "Call" mark at a seat (in its deeper blue, `--tel-600`). Never a text link. Never a control either: a design decision of 2026-12-26 that the owner has not ruled on (the owner asked it of links). A switched-on or chosen control is marked in gold as the current item is, and the Call button is an ordinary button |
| `--amber-400` | `#f2c14e` | The testnet note, warnings, waiting. Never a button |
| `--mint-400` | `#5bd6a0` | A win, a finished step |
| `--coral-400` | `#ff7a6b` | A loss, an error |

Brass is the one warm accent. The bright brass appears on most screens in the logo, one solid button, the edges of the other buttons, the links and the inlay under the current page.

Outside the table, the bright brass has these jobs and no other:

- **The logo:** the mark, its body `--brass-500`, its lid and stem `--brass-300`. The name beside it stays `--text`, and the print on the felt stays one ink.

- **The main action:** the one filled brass button of a screen. No other button is filled with brass.
- **The edge of an ordinary button:** `--brass-500` around the wood fill: the header's "Sign in", a row's "Sit", "Quick seat", the chat's "Send", the labelled buttons of the table's bar and, on an upright phone, its "Chat" and "Menu" corners. A quiet button with no fill, such as a row's "Watch", takes a `--felt-line` edge, and so does every control without a label that stands on felt. The table's icon buttons on the wooden bar and the room behind the table keep the rim, which is over 3:1 on wood. At the table three other controls are outlined in bright brass. "Sit" on an empty seat has no fill: it is an offer and not the main action. Several seats show it at once, so it fills only under the pointer or focus. The key chip reading "Renew session key" (short: "Renew") says that the session key needs renewal, and pressing it renews the key. The chip has the same outline, but is not a button, when the key has under an hour left. The chosen bet preset is outlined to say which preset set the raise amount, until the player changes it by hand. The landing section has one brass action, "Take a seat", and two quiet ones. Signed out, the lobby's "Open table" further down `/` is brass too, below the first screen.
- **A text link:** `--brass-300`, and `--text` under the pointer. So are the buttons drawn as links. A link keeps its underline, and so does the chat's "Show everyone" button, which stands in running text. A username in the leaderboard is `--text` and turns `--brass-300` with an underline under the pointer. Links drawn as buttons or as navigation keep their own colors.
- **The current page or item:** the inlay (`--inlay`, 2 px, `--brass-500`) under a header link, beside a menu item, under an entry of a contents list, beside the chosen row of the lobby's table list, and under its chosen filter. A switched-on switch takes a `--brass-500` edge and a ticked box a `--brass-500` fill. The words stay `--text`.
- **A lobby table with live players:** a 2 px `--brass-500` border on that row or tile. House bots alone do not count. The chosen row keeps its inlay as well.
- **The focus ring:** `--brass-300`, on every control.
- **A drawing of the table or the lamp:** the landing scene, the lamp of the error pages, the rail of the account head, the small table of the lobby's preview.

Apart from those jobs, text, icons and row tints are never brass, and the only other brass border is the rim. A caution or the testnet note is `--amber-400`, a finished step `--mint-400`, and a highlight that needs no color is `--text` on `--ink-750`. Two checks hold the site to this: `web/src/brandRoles.test.ts` reads every style file outside the table (and every style file for a blue link), and `web/e2e/brand.spec.ts` counts the solid brass buttons of each page in a browser. `web/src/app/contrast.test.ts` pins the values of the ink, wood, line, rim and cream tokens (`--ink-950` to `--ink-600`, `--wood-800`, `--wood-600`, `--wood-500`, `--line`, `--felt-line`, `--brass-700`, `--text` to `--text-3`), and holds text and focus rings to their contrast and the edges of the controls and marks it lists to 3:1. It does not pin the bright brass, TEL blue, mint, amber, coral or `--felt-mid`. `web/e2e/brand.spec.ts` pins `--brass-500` and `--brass-300` as colors on the drawn page. No test pins the values of TEL blue, mint, amber, coral or `--felt-mid`. The table itself follows `docs/UI-DESIGN.md` 3.1, where brass is also the pot, the bet and the seat whose turn it is.

## Type

One family, Archivo, served from this site.

| Style | Width | Weight | Size |
|---|---|---|---|
| Display | 118% | 800 | 44 px |
| H1 | 112% | 750 | 30 px |
| H2 | 108% | 700 | 21 px |
| Body | 100% | 400 | 15 px |
| Navigation | 100% | 600 | 14 to 15 px |
| Small | 100% | 400 | 13 px |
| Label | 100% | 600 | 12 px |
| Reading | 100% | 400 | 16 to 17 px |
| H3 and panel titles | 100% | 650 to 700 | 16 to 18 px |

Display is the title of a page that stands alone (About, Terms, How to play, Sign in, a player's profile, an error page) and H1 the title of a screen. On a phone a Display title shrinks: to H1 on the long pages and the error pages, and to Display at 28 to 34 px on the sign-in pages and a profile. Reading is the copy of those long pages and of the common questions, where a visitor reads paragraphs; everywhere else copy is Body. Label is for column heads, tags and field labels, and nothing on a page is smaller than 11 px.

Spacing comes from one scale: `--space-1` to `--space-7` (4, 8, 12, 16, 20, 32, 48 px). The brass inlay (`--inlay`, 2 px) marks the current page.

## Voice

Plain words, short sentences, US spelling. Say what the product does and what it does not do.

- Use the trust facts of `docs/UI-DESIGN.md` 11.1 word for word: "The operator can see live cards in v1." "Every card becomes public after the hand settles." "We never sell TEL." Also: "The contracts are not audited."
- Say "test TEL" and that it has no value wherever amounts or play on the testnet are introduced.
- Never claim that fairness is proven or that the operator cannot see cards.
- Never imply real money, prizes, a licence, an audit, or a tie to Telcoin or the Telcoin Association.
- Never invent numbers, quotes, partners or facts about the network.

## Do not

- Do not recolor the mark outside the three colorings, or put brass on a light ground. Do not fade the logo anywhere but on the felt.
- Do not add a glow, a gradient, a bevel or a shadow to the logo.
- Do not give the two halves of the body different colors, close the gap under the lid or the gap above the stem, turn the mark, or stretch it.
- Do not split the name into two words, or set "Telcoin" alone or in another color.
- Do not use or imitate Telcoin's logo or brand colors.
