// @vitest-environment node
// The practice table runs in the page alone: no server, no chain, no wallet, no storage, no clock of its own.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DIR = dirname(fileURLToPath(import.meta.url));
/** Static imports and re-exports, bare imports, and import() or require() calls. */
const SPECIFIER = /(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
const BANNED = ["fetch(", "WebSocket", "localStorage", "Date.now", "Math.random", "setTimeout", "window.ethereum"];

/** The tests are left out: they need the test runner and the file system, and they are not in the page. */
const files = (readdirSync(DIR, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));

function allowed(file: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return specifier === "@telcoinpoker/shared";
  return resolve(dirname(join(DIR, file)), specifier).startsWith(DIR + sep);
}

describe("web/src/lib/practice isolation", () => {
  it("covers the driver's files", () => {
    expect(files).toEqual(expect.arrayContaining(["game.ts", "frame.ts", "index.ts"]));
  });

  it.each(files)("%s imports only the shared package and its own folder", (file) => {
    const specifiers = [...readFileSync(join(DIR, file), "utf8").matchAll(SPECIFIER)].map((m) => m[1] as string);
    expect(specifiers.filter((s) => !allowed(file, s))).toEqual([]);
  });

  it.each(files)("%s uses no network, storage, wallet, timer or ambient randomness", (file) => {
    const source = readFileSync(join(DIR, file), "utf8");
    expect(BANNED.filter((word) => source.includes(word))).toEqual([]);
  });

  it("would catch an import from outside", () => {
    for (const bad of ["../unit", "../table/layout", "viem", "node:fs", "react"]) expect(allowed("game.ts", bad), bad).toBe(false);
  });
});
