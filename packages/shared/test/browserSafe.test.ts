// The engine and the computer players run in a visitor's browser as well as on the server: no Node-only code in them.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PERSONAS, allInRunOut, chooseTurn, dealer, potViews, publicHand, type BotDeal } from "../src/index.js";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const DIRS = ["engine", "bot"].map((dir) => join(SRC, dir));
/** The specifier of a static import, a re-export, a bare import, or an import() or require() call. */
const SPECIFIER = /(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
/** The only packages this code may use; both run in a browser. Anything else, `crypto` and `fs` included, fails. */
const PACKAGES = new Set(["viem", "zod"]);
const NODE_GLOBALS = /\bBuffer\b|\bprocess\s*(?:\?\.|[.[])|\b__dirname\b|\b__filename\b/;

function specifiersOf(source: string): string[] {
  return [...source.matchAll(SPECIFIER)].map((match) => match[1] as string);
}

/** Why one specifier is refused, or null. A relative one must stay inside the package's `src`. */
function refusal(file: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return PACKAGES.has(specifier) ? null : `${specifier} is not an allowed package`;
  const target = resolve(dirname(file), specifier);
  return relative(SRC, target).startsWith("..") ? `${specifier} leaves the package` : null;
}

function sourceOf(importer: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const target = resolve(dirname(importer), specifier).replace(/\.js$/, ".ts");
  return existsSync(target) ? target : null;
}

/** Every problem in the files of a folder and in every file of the package they import, however far. */
function scan(dir: string): { problems: string[]; visited: string[] } {
  const start = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => join(dir, f));
  const seen = new Set<string>();
  const queue = [...start];
  const problems: string[] = [];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    const name = relative(SRC, file);
    if (NODE_GLOBALS.test(source)) problems.push(`${name}: uses a Node global`);
    for (const specifier of specifiersOf(source)) {
      const why = refusal(file, specifier);
      if (why !== null) problems.push(`${name}: ${why}`);
      const next = sourceOf(file, specifier);
      if (next !== null) queue.push(next);
    }
  }
  expect(start.length).toBeGreaterThan(0);
  return { problems, visited: [...seen].map((file) => relative(SRC, file).replaceAll("\\", "/")) };
}

describe("browser-safe shared code", () => {
  it("exports the computer players and the wire-view builders", () => {
    for (const value of [chooseTurn, PERSONAS, publicHand, potViews, allInRunOut]) expect(value).toBeDefined();
  });

  it("exports the computer players' deal as BotDeal, apart from the engine's Deal", () => {
    const dealt: BotDeal = dealer([0, 1], [], [{ range: 1, strength: 1 }], () => 0.5)();
    expect(dealt.hands).toHaveLength(1);
    expect(dealt.board).toHaveLength(5);
  });

  it.each(DIRS)("%s and all it imports use nothing of Node", (dir) => {
    expect(scan(dir).problems).toEqual([]);
  });

  it("follows relative imports out of the folder it starts in", () => {
    // The strategy imports the wire types and the ranking; neither is in `bot`, so only following imports reaches them.
    const visited = scan(join(SRC, "bot")).visited;
    expect(visited).toEqual(expect.arrayContaining(["bot/strategy.ts", "api/table.ts", "engine/rank7.ts"]));
  });

  it("refuses a Node module by its bare name, a Node global by index, and a path that leaves the package", () => {
    const file = join(SRC, "bot", "strategy.ts");
    expect(specifiersOf('import { createHash } from "crypto";\nimport "fs";\nconst x = await import("node:path");')).toEqual(["crypto", "fs", "node:path"]);
    for (const specifier of ["crypto", "fs", "node:path", "../../../../server/src/config.js"]) expect(refusal(file, specifier)).not.toBeNull();
    for (const specifier of ["viem", "zod", "./personas.js", "../api/table.js"]) expect(refusal(file, specifier)).toBeNull();
    expect(NODE_GLOBALS.test('process["env"].X')).toBe(true);
    expect(NODE_GLOBALS.test("process?.env")).toBe(true);
    expect(NODE_GLOBALS.test("the dealer process is separate")).toBe(false);
  });
});
