import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), "utf8");
const globals = read("src/app/globals.css");
const sheets = {
  globals,
  header: read("src/app/Header.module.css"),
  footer: read("src/app/Footer.module.css"),
  tabs: read("src/components/Tabs.module.css"),
  stats: read("src/components/StatsGrid.module.css"),
  lobby: read("src/components/lobby/Lobby.module.css"),
  leaderboard: read("src/components/leaderboard/Leaderboard.module.css"),
  lamplight: read("src/app/table/lamplight.css"),
  table: read("src/components/table/Table.module.css"),
  term: read("src/components/table/Term.module.css"),
  chat: read("src/components/chat/Chat.module.css"),
  portrait: read("src/components/account/PortraitEditor.module.css"),
  getStarted: read("src/components/onboarding/GetStarted.module.css"),
  practice: read("src/components/practice/Practice.module.css"),
};

/** The value of one property in the rule that starts a line with exactly this selector. */
function declared(sheet: string, selector: string, property: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(sheet)?.[1];
  const value = new RegExp(`(?:^|[;\\s])${property}: ([^;]+);`).exec(body ?? "")?.[1];
  if (value === undefined) throw new Error(`No ${property} in ${selector}`);
  return value;
}

function hex(value: string): string {
  const token = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
  const found = token ? new RegExp(`\\n  ${token}: (#[0-9a-f]{6});`).exec(globals)?.[1] : value;
  if (!found || !/^#[0-9a-f]{6}$/.test(found)) throw new Error(`No hex colour for ${value}`);
  return found;
}

function luminance(color: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(hex(a)), luminance(hex(b))].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const PAGE_SURFACES = ["var(--ink-900)", "var(--ink-850)", "var(--ink-800)", "var(--ink-950)", "var(--wood-800)"];
const TEXT_MIN = 4.5;
const RING_MIN = 3;
const BOUNDARY_MIN = 3;

/** "Felt and wood" (docs/design/brand/README.md, "Color"): wood is the ground, felt the panels and controls, cream the text. */
const PALETTE = {
  "--ink-950": "#100b09",
  "--ink-900": "#18100c",
  "--ink-850": "#08262c",
  "--ink-800": "#0d3239",
  "--ink-750": "#0f3a42",
  "--ink-700": "#103e46",
  "--ink-600": "#12454d",
  "--wood-800": "#251a15",
  "--wood-600": "#3d2c22",
  "--wood-500": "#4d382b",
  "--line": "#1f5a62",
  "--felt-line": "#5f9ea4",
  "--brass-700": "#8f6a26",
  "--text": "#f3ead7",
  "--text-2": "#d6cbb4",
  "--text-3": "#bcb39f",
};

describe("contrast on the dark site", () => {
  it.each(Object.entries(PALETTE))("%s is %s", (token, color) => {
    expect(hex(`var(${token})`)).toBe(color);
  });

  // Hovered and marked rows are a lighter felt, where the status colors have the least room.
  it.each(["var(--text)", "var(--text-2)", "var(--text-3)", "var(--coral-400)", "var(--mint-400)", "var(--amber-400)", "var(--tel-400)", "var(--brass-300)"])("%s is readable on a marked row and a button", (color) => {
    for (const surface of ["var(--ink-750)", "var(--ink-700)"]) expect(contrast(color, surface), surface).toBeGreaterThanOrEqual(TEXT_MIN);
  });


  it.each(["body", "a", "a:hover", ".muted", ".status-ok", ".status-bad", ".error", ".t th", ".t td"])("%s is readable on every page surface", (selector) => {
    for (const surface of PAGE_SURFACES) expect(contrast(declared(globals, selector, "color"), surface), surface).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it.each([
    ["globals", ".btn"],
    ["globals", ".btn:hover"],
    ["globals", ".btn-secondary"],
    ["globals", ".btn-secondary:hover"],
    ["globals", ".input, .select"],
    ["globals", ".banner"],
    ["globals", ".warn"],
    ["tabs", ".active,\n.active:hover"],
    ["lobby", ".choice input:checked + span"],
  ] as const)("%s %s is readable on its own background", (sheet, selector) => {
    expect(contrast(declared(sheets[sheet], selector, "color"), declared(sheets[sheet], selector, "background"))).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it.each([
    ["header", ".link", "header", ".header"],
    ["header", ".link:hover, .link[aria-current]", "header", ".header"],
    ["footer", ".footer", "footer", ".footer"],
    ["footer", ".links a", "footer", ".footer"],
    ["footer", ".network", "footer", ".footer"],
    ["tabs", ".tab", "tabs", ".tabs"],
    ["stats", ".label", "stats", ".stat"],
    ["stats", ".positive", "stats", ".stat"],
    ["stats", ".negative", "stats", ".stat"],
    ["lobby", ".off", "lobby", '.row[data-selected="true"]'],
    ["leaderboard", ".table .more", "leaderboard", ".row[data-you] > *, .row[data-you]:hover > *"],
  ] as const)("%s %s is readable on %s %s", (sheet, selector, behindSheet, behind) => {
    expect(contrast(declared(sheets[sheet], selector, "color"), declared(sheets[behindSheet], behind, "background"))).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  /** The edge a control draws, from whichever property draws it, with a token that names another followed to its color. */
  function edge(sheet: string, selector: string): string {
    for (const property of ["border-color", "border", "box-shadow"]) {
      let value: string;
      try {
        value = declared(sheet, selector, property);
      } catch {
        continue;
      }
      let color = /var\(--[a-z0-9-]+\)|#[0-9a-f]{6}/.exec(value)?.[0];
      const alias = (name: string): string | undefined => new RegExp(`\\n  ${name}: (var\\(--[a-z0-9-]+\\));`).exec(globals)?.[1];
      const token = /^var\((--[a-z0-9-]+)\)$/.exec(color ?? "")?.[1];
      color = (token && alias(token)) || color;
      if (color) return color;
    }
    throw new Error(`${selector} draws no edge`);
  }

  // Controls and marks whose edge is all that sets them apart from the surface they stand on (WCAG 1.4.11).
  it.each([
    ["globals", ".input, .select", "globals", ".card"],
    ["lamplight", ".tp-input", "lamplight", ".tp-panel"],
    ["lamplight", ".tp-toggle", "lamplight", ".tp-panel"],
    ["lamplight", ".tp-seg", "lamplight", ".tp-panel"],
    ["lamplight", ".tp-preact .box", "lamplight", ".tp-preact"],
    ["lamplight", ".tp-slider .trk", "table", ".actionArea"],
    ["lamplight", ".tp-btn.quiet", "lamplight", ".tp-panel"],
    ["lamplight", ".tp-btn.quiet", "lamplight", ".tp-panel-raised"],
    ["chat", ".input", "chat", ".dock"],
    ["lobby", ".search input", "lobby", ".panel"],
    ["lobby", ".track", "lobby", ".panel"],
    ["lobby", ".choice span", "lobby", ".panel"],
    ["lobby", ".action .btn.watch", "lobby", ".panel"],
    ["lobby", ".action .btn.watch", "lobby", '.row[data-selected="true"]'],
    ["portrait", ".face", "globals", ".card"],
    ["getStarted", ".segment", "getStarted", ".box"],
    ["lobby", ".marks i", "lobby", ".panel"],
    ["lobby", ".marks i", "lobby", '.row[data-selected="true"]'],
    ["table", ".drawer :global(.tp-iconbtn)", "table", ".drawer"],
    ["term", ".help", "lamplight", ".tp-panel"],
    ["table", "  .corner", "table", ".actionArea"],
  ] as const)("%s %s has an edge of at least 3:1 on %s %s", (sheet, selector, behindSheet, behind) => {
    expect(contrast(edge(sheets[sheet], selector), declared(sheets[behindSheet], behind, "background"))).toBeGreaterThanOrEqual(BOUNDARY_MIN);
  });

  // Ordinary (not main) labelled buttons: wood, so that they do not read as the felt panel they stand on, with a gold edge.
  const PHONE_CORNER = ["table", "  .corner", null] as const;
  it.each([
    ["globals", ".btn-secondary", ".btn-secondary:hover"],
    ["lamplight", ".tp-btn", ".tp-btn:hover"],
    // "Min / 60 BB / Max" in the buy-in and top-up sheets.
    ["lamplight", ".tp-preset", ".tp-preset:hover"],
    ["lobby", ".btn", ".btn:hover"],
    ["chat", ".send", ".send:hover"],
    ["chat", ".small", ".small:hover"],
    ["table", ".topBar :global(.tp-btn.quiet)", ".topBar :global(.tp-btn.quiet:hover)"],
    ["practice", ".bar :global(.tp-btn.quiet)", ".bar :global(.tp-btn.quiet:hover)"],
    PHONE_CORNER,
  ] as const)("%s %s is wood with a gold edge and readable words, at rest and hovered", (sheet, selector, hover) => {
    const text = declared(sheets[sheet], selector, "color");
    expect(declared(sheets[sheet], selector, "background")).toBe("var(--wood-600)");
    expect(contrast(text, "var(--wood-600)")).toBeGreaterThanOrEqual(TEXT_MIN);
    const gold = edge(sheets[sheet], selector);
    expect(gold).toBe("var(--brass-500)");
    for (const ground of ["var(--ink-800)", "var(--ink-850)", "var(--ink-900)", "var(--wood-800)"]) expect(contrast(gold, ground), ground).toBeGreaterThanOrEqual(BOUNDARY_MIN);
    if (hover === null) return;
    expect(declared(sheets[sheet], hover, "background")).toBe("var(--wood-500)");
    expect(contrast(text, "var(--wood-500)")).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  // Text links, and the buttons drawn as links: light gold, cream under the pointer.
  it.each([
    ["globals", "a", "var(--brass-300)"],
    ["globals", "a:hover", "var(--text)"],
    ["lobby", ".link", "var(--brass-300)"],
    ["lobby", ".link:hover", "var(--text)"],
    ["chat", ".join", "var(--brass-300)"],
    ["chat", ".textButton", "var(--brass-300)"],
    ["chat", ".textButton:hover", "var(--text)"],
    ["term", ".more", "var(--brass-300)"],
    ["leaderboard", ".name a:hover", "var(--brass-300)"],
  ] as const)("%s %s is the link color %s, readable on the ground, the felt and the marked rows", (sheet, selector, color) => {
    expect(declared(sheets[sheet], selector, "color")).toBe(color);
    for (const surface of [...PAGE_SURFACES, "var(--ink-750)", "var(--ink-700)"]) expect(contrast(color, surface), surface).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it("keeps the presets of the hand's action bar in felt with the felt line, hovered too", () => {
    const bar = ".tp-actionbar .tp-preset, .tp-actionbar .tp-iconbtn";
    expect(declared(sheets.lamplight, bar, "background")).toBe("var(--ink-750)");
    expect(declared(sheets.lamplight, bar, "border-color")).toBe("var(--line-strong)");
    expect(declared(sheets.lamplight, bar, "color")).toBe("var(--text)");
    expect(sheets.lamplight).toContain("\n.tp-actionbar { --line-strong: var(--felt-line); }");
    // The hover's wood weighs as much as the bar's rule, so the bar's rule wins only by standing later.
    expect(sheets.lamplight.indexOf(`\n${bar} {`)).toBeGreaterThan(sheets.lamplight.indexOf("\n.tp-preset:hover {"));
  });

  // It stands inside running text, and its gold is close to the text color.
  it("underlines the chat's button that is drawn as a link", () => {
    expect(declared(sheets.chat, ".textButton", "text-decoration")).toBe("underline");
    expect(declared(sheets.chat, ".textButton", "text-underline-offset")).toBe("3px");
  });

  it("draws a focus ring of at least 3:1 on every surface a control stands on", () => {
    const ring = /var\(--[a-z0-9-]+\)/.exec(declared(globals, ":focus-visible", "outline"))?.[0] ?? "";
    for (const surface of [...PAGE_SURFACES, "var(--ink-750)", "var(--ink-700)", "var(--ink-600)"]) expect(contrast(ring, surface), surface).toBeGreaterThanOrEqual(RING_MIN);
  });

  // No blue in controls: a design decision of 2026-12-26 that the owner has not ruled on (the owner asked it of links). What is left in TEL blue is no control: a text color, a tag, a seat's "Call" mark, a meter and a flying card.
  it("uses TEL blue in no control of these sheets", () => {
    const blue = (["globals", "lobby", "lamplight"] as const).flatMap((name) =>
      [...sheets[name].replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*var\(--tel-[^{}]*)\}/g)].map((rule) => `${name} ${rule[1]!.trim()}`),
    );
    expect(blue.filter((rule) => !rule.endsWith(":root"))).toEqual(["lamplight .c-tel", "lamplight .tp-tag.tel", "lamplight .tp-act.call", "lamplight .tp-meter.tel > i", "lamplight .tp-flight-card"]);
  });

  it.each([".choice input:checked + span", ".switch input:checked + .track"])("marks the lobby's chosen %s in gold, as the current tab", (selector) => {
    const rule = sheets.lobby.slice(sheets.lobby.indexOf(`\n${selector} {`));
    expect(rule.slice(0, rule.indexOf("}"))).toContain("var(--brass-500)");
  });

  // The three action buttons must differ at a glance: felt for Fold, wood for Call, brass for Raise.
  it("draws Fold, Call and Raise on three different fills with readable words", () => {
    const fills = ["fold", "call", "raise"].map((action) => declared(sheets.lamplight, `.tp-action.${action}`, "background"));
    expect(new Set(fills).size).toBe(3);
    ["fold", "call", "raise"].forEach((action, i) => {
      const color = declared(sheets.lamplight, `.tp-action.${action}`, "color");
      expect(contrast(color, fills[i]!), action).toBeGreaterThanOrEqual(TEXT_MIN);
    });
  });

  it("leaves no light surface in the site's own rules", () => {
    const rules = globals.slice(0, globals.indexOf("/* Lamplight tokens"));
    for (const [, color = ""] of rules.matchAll(/background: ([^;]+);/g)) {
      if (color === "none" || color.startsWith("var(--brass")) continue;
      expect(luminance(hex(color)), color).toBeLessThan(0.05);
    }
  });
});
