// Brass is the one warm accent (docs/design/brand/README.md, "Color"). Outside the poker table bright brass has seven
// roles only: the page's main action, the edge of an ordinary button, the words of a text link, the inlay that marks the
// current page or item, the focus ring, a drawing of a table or the lamp, and the mark of the logo. A new use of brass
// fails here until it is listed with its role.
// The dark brass, --brass-700, is also the rim of panels and controls, and reaches them as --line-strong.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

type Role = "primary" | "edge" | "link" | "current" | "focus" | "drawing" | "logo" | "live";

const SRC = __dirname;
/**
 * The table (docs/UI-DESIGN.md) and the drawings of the table and the lamp, which choose their own colors. `components/table/`
 * also holds the table's pieces that other pages show as they are at the table: cards, portraits, the hand chart.
 * Those pieces are scanned (SHOWN_ELSEWHERE), but only their code: their styles are in the table's two shared
 * stylesheets (components/table/Table.module.css and app/table/lamplight.css), which stay excluded.
 */
const SHOWN_ELSEWHERE = ["components/table/Banners.tsx", "components/table/CardFace.tsx", "components/table/HandRanks.tsx", "components/table/Portrait.tsx"];
const EXCLUDED = ["app/table/", "components/table/", "components/landing/TableScene.tsx", "components/status/LampDrawing.tsx", "components/account/Portrait.tsx"];

const ALLOWED_RULES: Readonly<Record<string, readonly { selector: string; role: Role }[]>> = {
  "app/globals.css": [
    { selector: ":focus-visible", role: "focus" },
    { selector: ".btn", role: "primary" },
    { selector: ".btn:hover", role: "primary" },
    { selector: ".skip-link:focus, .skip-link:focus-visible", role: "primary" },
    { selector: ".btn-secondary", role: "edge" },
    { selector: "a", role: "link" },
    // A ticked box is a chosen item: gold, as the current one (no blue in controls).
    { selector: ".checkbox input", role: "current" },
  ],
  "app/Header.module.css": [
    { selector: ".link[aria-current]::after, .link[data-current]::after", role: "current" },
  ],
  "components/account/FeltPanel.module.css": [{ selector: ".table", role: "drawing" }],
  "components/chat/Chat.module.css": [
    { selector: ".chat :focus-visible", role: "focus" },
    { selector: ".glance:focus-visible, .felt:focus-visible, .close:focus-visible, .title:focus-visible", role: "focus" },
    { selector: ".small", role: "edge" },
    { selector: ".send", role: "edge" },
    { selector: ".join", role: "link" },
    { selector: ".textButton", role: "link" },
  ],
  "components/leaderboard/Leaderboard.module.css": [
    { selector: ".name a:focus-visible", role: "focus" },
    { selector: ".name a:hover", role: "link" },
  ],
  "components/practice/Practice.module.css": [{ selector: ".bar :global(.tp-btn.quiet)", role: "edge" }],
  "components/account/PortraitEditor.module.css": [{ selector: ".option input:focus-visible + .face", role: "focus" }],
  "components/landing/Landing.module.css": [
    { selector: ".pulse", role: "drawing" },
  ],
  "components/learn/Learn.module.css": [{ selector: ".contents a[aria-current]", role: "current" }],
  "components/lobby/Lobby.module.css": [
    { selector: ".lobby :focus-visible", role: "focus" },
    { selector: ".switch input:focus-visible + .track", role: "focus" },
    { selector: ".choice input:focus-visible + span", role: "focus" },
    { selector: ".btn.primary", role: "primary" },
    { selector: ".btn.primary:hover", role: "primary" },
    { selector: ".btn", role: "edge" },
    { selector: ".link", role: "link" },
    { selector: '.row[data-selected="true"]', role: "current" },
    { selector: '.row[data-live="true"]', role: "live" },
    { selector: '.row[data-live="true"], .row[data-live="true"][data-selected="true"]', role: "live" },
    { selector: ".switch input:checked + .track", role: "current" },
    { selector: ".choice input:checked + span", role: "current" },
    // The small table of the preview panel.
    { selector: ".potValue", role: "drawing" },
    { selector: '.seat[data-mine="true"] .face', role: "drawing" },
  ],
  "components/nav/NavMenu.module.css": [{ selector: '.item[aria-current]', role: "current" }],
  "components/nav/TabBar.module.css": [{ selector: ".tab[aria-current]::before", role: "current" }],
};

/** Code files that use brass, beyond the excluded drawings, each with its role: the logo's mark, or a drawing. */
const BRASS_IN_CODE: Readonly<Record<string, Extract<Role, "logo" | "drawing">>> = {
  "app/BrandMark.tsx": "logo",
  "components/table/Portrait.tsx": "drawing",
};
/** The one use of brass allowed in BrandMark.tsx: the fill of each of the mark's two paths. */
const MARK_FILL = /<path fill="var\(--brass-\d+\)" d=\{MARK_(?:SHADE|LIGHT)\} \/>/g;

const BRASS = /var\(\s*--brass-|#(?:e9b44c|f6d48a|efc266|c9963a|8f6a26)|rgba?\(\s*(?:233[\s,]+180[\s,]+76|246[\s,]+212[\s,]+138|239[\s,]+194[\s,]+102|201[\s,]+150[\s,]+58|143[\s,]+106[\s,]+38)(?!\d)/i;
/** The one token that carries brass under another name: the rim of panels and controls. */
const RIM = "app/globals.css | :root | --line-strong: var(--brass-700)";
/** An outline that draws something: not `none` or `0`, and not only an offset or a width. */
const RING = /^outline(?:-color)?\s*:\s*(?!(?:none|0)\s*(?:!|$))/;

/** A use of the rim, with or without a fallback color. */
const RIM_USE = /var\(\s*--line-strong(?![\w-])/g;
/** What an edge is in an inline style or an SVG attribute, up to the value that follows it. */
const EDGE_IN_CODE = /\b(?:border[A-Za-z]*|outline[A-Za-z]*|boxShadow|stroke)\s*[:=]\s*\{?[^;,{}]*$/;
const rimInCss = (declaration: string): boolean => declaration.search(RIM_USE) >= 0 && !/^(border|outline|box-shadow)/.test(declaration);
const rimInCode = (source: string): string[] =>
  source.split("\n").filter((line) => [...line.matchAll(RIM_USE)].some((use) => !EDGE_IN_CODE.test(line.slice(0, use.index))));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const FILES = sources(SRC)
  .map((path) => ({ name: relative(SRC, path).replaceAll("\\", "/"), path }))
  .filter(({ name }) => SHOWN_ELSEWHERE.includes(name) || !EXCLUDED.some((skip) => (skip.endsWith("/") ? name.startsWith(skip) : name === skip)));

interface Use {
  file: string;
  selector: string;
  declaration: string;
}

const tidy = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Every declaration, under the selector of its own rule, also inside @media and @keyframes. */
function cssDeclarations(file: string, css: string): Use[] {
  const declarations: Use[] = [];
  const open: string[] = [];
  let chunk = "";
  const take = (): void => {
    const declaration = tidy(chunk);
    const selector = open.at(-1) ?? "";
    if (declaration) declarations.push({ file, selector, declaration });
    chunk = "";
  };
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, " ")) {
    if (char === "{") {
      open.push(tidy(chunk));
      chunk = "";
    } else if (char === "}") {
      take();
      open.pop();
    } else if (char === ";") take();
    else chunk += char;
  }
  return declarations;
}

/** The tokens' own definitions are not uses. */
const definesToken = ({ file, selector, declaration }: Use): boolean => file === "app/globals.css" && selector === ":root" && declaration.startsWith("--");

const read = (path: string): string => readFileSync(path, "utf8");
const cssAll = FILES.filter(({ name }) => name.endsWith(".css")).flatMap(({ name, path }) => cssDeclarations(name, read(path)));
const cssFound = cssAll.filter((use) => BRASS.test(use.declaration) && !definesToken(use));
const codeFound = FILES.filter(({ name }) => !name.endsWith(".css") && BRASS.test(read(join(SRC, name)))).map(({ name }) => name);

const listed = (use: Use): boolean => (ALLOWED_RULES[use.file] ?? []).some((rule) => rule.selector === use.selector);

/** A rule for an `a`, or for a link or a button drawn as one by its class name. */
const LINK_SELECTOR = /(?:^|[\s>+~,(])a(?![\w-])|\.(?:link|join|textButton|more|foldLink|howLink)(?![\w-])/;

describe("brass keeps to its seven roles", () => {
  // The scan takes every style file, the table's too: a link is not blue anywhere.
  it("draws no link in TEL blue", () => {
    const links = sources(SRC)
      .filter((path) => path.endsWith(".css"))
      .flatMap((path) => cssDeclarations(relative(SRC, path).replaceAll("\\", "/"), read(path)))
      .filter((use) => LINK_SELECTOR.test(use.selector) && use.declaration.startsWith("color:"));
    // A scan that finds no link would guard nothing.
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((use) => use.declaration.includes("--tel-")).map((use) => `${use.file} | ${use.selector} | ${use.declaration}`)).toEqual([]);
  });

  it("uses brass only as the border in an ordinary button's rule, and only as the words in a link's", () => {
    const property: Partial<Record<Role, RegExp>> = { edge: /^border(-color)?:/, link: /^color:/ };
    const wrong = cssFound.filter((use) => {
      const role = (ALLOWED_RULES[use.file] ?? []).find((rule) => rule.selector === use.selector)?.role;
      return role !== undefined && property[role] !== undefined && !property[role].test(use.declaration);
    });
    expect(wrong.map((use) => `${use.file} | ${use.selector} | ${use.declaration}`)).toEqual([]);
  });

  it("is used in no rule that is not listed", () => {
    expect(cssFound.filter((use) => !listed(use)).map((use) => `${use.file} | ${use.selector} | ${use.declaration}`)).toEqual([]);
  });

  it("lists no rule that has no brass", () => {
    const stale = Object.entries(ALLOWED_RULES).flatMap(([file, rules]) =>
      rules.filter((rule) => !cssFound.some((use) => use.file === file && use.selector === rule.selector)).map((rule) => `${file} | ${rule.selector}`),
    );
    expect(stale).toEqual([]);
  });

  it("draws every focus ring in --brass-300", () => {
    const rings = cssAll.filter((use) => use.selector.includes(":focus") && RING.test(use.declaration));
    // A scan that finds no ring would guard nothing.
    expect(rings.length).toBeGreaterThan(0);
    expect(rings.filter((use) => !use.declaration.includes("var(--brass-300)")).map((use) => `${use.file} | ${use.selector} | ${use.declaration}`)).toEqual([]);
  });

  it("has one second name, the rim: --line-strong is the dark brass, and no other token is made of brass", () => {
    // An alias such as --accent: var(--brass-500) would carry brass past the scan of the uses.
    const aliases = cssAll.filter((use) => use.declaration.startsWith("--") && !use.declaration.startsWith("--brass-") && BRASS.test(use.declaration));
    expect(aliases.map((use) => `${use.file} | ${use.selector} | ${use.declaration}`)).toEqual([RIM]);
  });

  it("draws the rim only as an edge, never as text or a fill", () => {
    const uses = cssAll.filter((use) => use.declaration.search(RIM_USE) >= 0);
    // A scan that finds no rim would guard nothing.
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.filter((use) => rimInCss(use.declaration)).map((use) => `${use.file} | ${use.selector} | ${use.declaration}`)).toEqual([]);
  });

  // Every code file, the table and the drawings too: an inline style is out of reach of the scan of the style files.
  it("draws the rim only as an edge in code too", () => {
    const misused = sources(SRC)
      .filter((path) => !path.endsWith(".css"))
      .flatMap((path) => rimInCode(read(path)).map((line) => `${relative(SRC, path).replaceAll("\\", "/")} | ${line.trim()}`));
    expect(misused).toEqual([]);
  });

  it("sees the rim with a fallback color, and in an inline style", () => {
    expect(rimInCss("color: var(--line-strong, #8f6a26)")).toBe(true);
    expect(rimInCss("border-color: var(--line-strong, #8f6a26)")).toBe(false);
    expect(rimInCode('<p style={{ color: "var(--line-strong)" }}>')).toHaveLength(1);
    expect(rimInCode('<p style={{ background: "var(--line-strong, #8f6a26)" }}>')).toHaveLength(1);
    expect(rimInCode('<p style={{ borderColor: "var(--line-strong)" }}>')).toEqual([]);
    expect(rimInCode('<path stroke={lit ? "var(--brass-600)" : "var(--line-strong)"} />')).toEqual([]);
  });

  it("is used in no code outside the logo and the listed drawings", () => {
    expect([...codeFound].sort()).toEqual(Object.keys(BRASS_IN_CODE).sort());
  });

  it("is used in BrandMark.tsx only as the fill of the mark's two paths", () => {
    const source = read(join(SRC, "app/BrandMark.tsx"));
    expect(source.match(MARK_FILL)).toHaveLength(2);
    expect(source.replace(MARK_FILL, "")).not.toMatch(BRASS);
  });
});
