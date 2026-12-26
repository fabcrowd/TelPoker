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
  it.each(["var(--text)", "var(--text-2)", "var(--text-3)", "var(--coral-400)", "var(--mint-400)", "var(--amber-400)", "var(--tel-400)"])("%s is readable on a marked row and a button", (color) => {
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

  it("draws a focus ring of at least 3:1 on every surface a control stands on", () => {
    const ring = /var\(--[a-z0-9-]+\)/.exec(declared(globals, ":focus-visible", "outline"))?.[0] ?? "";
    for (const surface of [...PAGE_SURFACES, "var(--ink-750)", "var(--ink-700)", "var(--ink-600)"]) expect(contrast(ring, surface), surface).toBeGreaterThanOrEqual(RING_MIN);
  });

  it("leaves no light surface in the site's own rules", () => {
    const rules = globals.slice(0, globals.indexOf("/* Lamplight tokens"));
    for (const [, color = ""] of rules.matchAll(/background: ([^;]+);/g)) {
      if (color === "none" || color.startsWith("var(--brass")) continue;
      expect(luminance(hex(color)), color).toBeLessThan(0.05);
    }
  });
});
