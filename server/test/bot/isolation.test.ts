// A bot is an ordinary client: its code may import nothing of the server's.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const BOT_DIR = fileURLToPath(new URL("../../src/bot", import.meta.url));
const ALLOWED = [/^@telcoinpoker\/shared$/, /^viem(\/[a-z-]+)?$/, /^ws$/, /^node:[a-z/_]+$/];
/** Static imports and re-exports, bare imports, and import() or require() calls. */
const SPECIFIER = /(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;

const files = (readdirSync(BOT_DIR, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));

function allowed(file: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return ALLOWED.some((pattern) => pattern.test(specifier));
  return resolve(dirname(join(BOT_DIR, file)), specifier).startsWith(BOT_DIR + sep);
}

describe("server/src/bot imports", () => {
  it("covers the bot's files", () => {
    expect(files).toEqual(expect.arrayContaining(["main.ts", "bot.ts", "rules.ts"]));
  });

  it.each(files)("%s imports only what a visitor's client could", (file) => {
    const specifiers = [...readFileSync(join(BOT_DIR, file), "utf8").matchAll(SPECIFIER)].map((m) => m[1] as string);
    expect(specifiers.filter((s) => !allowed(file, s))).toEqual([]);
  });

  it("would catch an import of the server's own modules", () => {
    for (const bad of ["../table/dealer", "../config", "../repos/auth", "pg", "fastify"]) expect(allowed("bot.ts", bad), bad).toBe(false);
  });
});
