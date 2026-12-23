# TelcoinPoker brand guide

**The idea.** A private card room at night, with one lamp over the felt. The mark is a spade that is also that lamp: its body is the brass shade, its stem is the light.

## Logo

| Form | Files | Use |
|---|---|---|
| Mark | `mark-*.svg` | Icons and small spaces, next to or under the name |
| Horizontal lockup | `lockup-horizontal-*.svg` | The default: header, footer, documents |
| Stacked lockup | `lockup-stacked-*.svg` | Centered or narrow spaces |

Each form comes in three colorings: `brass-on-ink` (the first choice, on `--ink-900`, `--ink-850`, `--ink-800` or `--ink-950`), `one-color-light` (on any other dark ground) and `one-color-dark` (on a light ground or in print).

- **Clear space:** at least a quarter of the mark's height on every side.
- **Minimum size:** mark 16 px (use `web/public/favicon.svg` there, which has its own ink ground), horizontal lockup 20 px high, stacked lockup 56 px high.
- **Wordmark:** one word, "TelcoinPoker", in one color. Archivo at 116% width, "Telcoin" at weight 560 and "Poker" at 820, letter-spacing -0.012em. In the lockup files it is drawn as outlines.

In the web app use the components in `web/src/app/BrandMark.tsx`: `<BrandMark size={28} />` and `<BrandLockup form="horizontal" | "stacked" size={28} />`, where `size` is the height of the mark. The wordmark there is real text.

The paths of the mark live in that file and in `favicon.svg`, and a test keeps the three brass-on-ink logo files equal to them (the one-color files are not checked by a test: redraw them together). After a change to the mark, run `node scripts/og-image.mjs` in `web/` to redraw the share image and the app icons. The logo files here have to be redrawn too.

## Color

The tokens live in `web/src/app/globals.css`. `docs/UI-DESIGN.md` 3.1 has the full table.

| Token | Hex | Role |
|---|---|---|
| `--ink-950` | `#07090b` | Footer ground |
| `--ink-900` | `#0b0f12` | Page ground, app icon ground, browser bar |
| `--ink-850` | `#0f1518` | Header ground |
| `--ink-800` | `#12181c` | Panels |
| `--line` | `#2a363d` | Borders and rules |
| `--text` | `#f2f5f7` | Headings, the wordmark |
| `--text-2` | `#b9c5cc` | Copy |
| `--text-3` | `#8d9ca6` | Labels and fine print |
| `--brass-500` | `#e9b44c` | The shade of the mark, the primary action, the current page |
| `--brass-300` | `#f6d48a` | The light of the mark, the focus ring |
| `--tel-400` | `#4cc2ff` | Links in text, anything on chain |
| `--felt-mid` | `#17636c` | The felt, only where a table is drawn |
| `--amber-400` | `#f2c14e` | The testnet note, warnings |

Brass is the one warm accent. On most screens it appears in the logo, one button and the inlay under the current page.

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

Spacing comes from one scale: `--space-1` to `--space-7` (4, 8, 12, 16, 20, 32, 48 px). The brass inlay (`--inlay`, 2 px) marks the current page.

## Voice

Plain words, short sentences, US spelling. Say what the product does and what it does not do.

- Use the trust facts of `docs/UI-DESIGN.md` 11.1 word for word: "The operator can see live cards in v1." "Every card becomes public after the hand settles." "We never sell TEL." Also: "The contracts are not audited."
- Say "test TEL" and that it has no value wherever amounts or play on the testnet are introduced.
- Never claim that fairness is proven or that the operator cannot see cards.
- Never imply real money, prizes, a licence, an audit, or a tie to Telcoin or the Telcoin Association.
- Never invent numbers, quotes, partners or facts about the network.

## Do not

- Do not recolor the mark outside the three colorings, or put brass on a light ground.
- Do not add a glow, a gradient, a bevel or a shadow to the logo.
- Do not close the gap between the shade and the light, turn the mark, or stretch it.
- Do not split the name into two words, or set "Telcoin" alone or in another color.
- Do not use or imitate Telcoin's logo or brand colors.
