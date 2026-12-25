// The engine and the computer players run in a visitor's browser as well as on the server: no Node-only code in them.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PERSONAS, allInRunOut, chooseTurn, dealer, potViews, publicHand, type BotDeal } from "../src/index.js";

const DIRS = ["../src/engine", "../src/bot"].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
/** A static import, a re-export, a bare import, or an import() or require() call of a Node module. */
const NODE_IMPORT = /(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]node:/;
const NODE_GLOBALS = /\bBuffer\b|\bprocess\./;

describe("browser-safe shared code", () => {
  it("exports the computer players and the wire-view builders", () => {
    for (const value of [chooseTurn, PERSONAS, publicHand, potViews, allInRunOut]) expect(value).toBeDefined();
  });

  it("exports the computer players' deal as BotDeal, apart from the engine's Deal", () => {
    const dealt: BotDeal = dealer([0, 1], [], [{ range: 1, strength: 1 }], () => 0.5)();
    expect(dealt.hands).toHaveLength(1);
    expect(dealt.board).toHaveLength(5);
  });

  it.each(DIRS)("%s uses nothing of Node", (dir) => {
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    const bad = files.filter((f) => {
      const source = readFileSync(join(dir, f), "utf8");
      return NODE_IMPORT.test(source) || NODE_GLOBALS.test(source);
    });
    expect(bad).toEqual([]);
  });
});
