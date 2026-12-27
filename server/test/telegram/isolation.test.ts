// The Telegram bot is an outsider: it reads the public API and may import nothing of the server's.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DIR = fileURLToPath(new URL("../../src/telegram", import.meta.url));
const LOG = fileURLToPath(new URL("../../src/bot/log", import.meta.url));
const ALLOWED = [/^grammy$/, /^zod$/, /^@telcoinpoker\/shared$/, /^node:[a-z/_]+$/];
const SPECIFIER = /(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").replaceAll("\r\n", "\n");

const files = (readdirSync(DIR, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));

function allowed(file: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return ALLOWED.some((pattern) => pattern.test(specifier));
  const target = resolve(dirname(join(DIR, file)), specifier);
  return target.startsWith(DIR + sep) || target === LOG;
}

describe("server/src/telegram imports", () => {
  it.each(files)("%s imports only the library, the shared package and its own files", (file) => {
    const specifiers = [...readFileSync(join(DIR, file), "utf8").matchAll(SPECIFIER)].map((m) => m[1] as string);
    expect(specifiers.filter((s) => !allowed(file, s))).toEqual([]);
  });

  it("would catch an import of the server's own modules", () => {
    expect(files).toEqual(expect.arrayContaining(["main.ts", "bot.ts"]));
    for (const bad of ["../table/dealer", "../table/relayer", "../faucet/service", "../admin/main", "../repos/auth", "../db/pg", "../config", "../bot/api", "pg", "viem", "fastify"]) {
      expect(allowed("bot.ts", bad), bad).toBe(false);
    }
  });

  it("never writes to the console", () => {
    for (const file of files) expect(readFileSync(join(DIR, file), "utf8"), file).not.toContain("console.");
  });
});

describe("deployment", () => {
  it("has a script, a runtime dependency, and a service of its own that holds no other key", () => {
    const pkg = JSON.parse(read("../../package.json"));
    expect(pkg.scripts.telegram).toBe("node --import tsx src/telegram/main.ts");
    expect(pkg.dependencies.grammy).toBeDefined();
    const service = /\n {2}telegram:\n([\s\S]*?)\n\n/.exec(read("../../../infra/docker-compose.yml"))?.[1] ?? "";
    for (const part of [
      "image: ${SERVER_IMAGE",
      "profiles:\n      - telegram",
      "restart: unless-stopped",
      'command: ["npm", "run", "telegram", "-w", "@telcoinpoker/server"]',
      "path: ./.env.telegram\n        required: false",
      "disable: true",
      "cap_drop:\n      - ALL",
      "no-new-privileges:true",
      "networks:\n      - edge\n    logging: *logging",
    ]) {
      expect(service).toContain(part);
    }
    expect(service).not.toMatch(/ports:|expose:|environment:|volumes:|- data/);
  });

  it("keeps the key file out of git and names every setting in the example, without a value for a secret", () => {
    expect(read("../../../.gitignore").split("\n")).toContain(".env.*");
    const example = read("../../../infra/telegram.env.example");
    for (const key of ["TELEGRAM_BOT_TOKEN", "TELEGRAM_API_ORIGIN", "TELEGRAM_WEB_ORIGIN", "TELEGRAM_GROUP_ID", "TELEGRAM_ADMIN_CHAT_ID", "TELEGRAM_ALLOWED_HOSTS", "TELEGRAM_EVENTS", "TELEGRAM_LIVE_UPDATES","TELEGRAM_CAS_KEY", "TELEGRAM_CAS_ALLOWED", "TELCOIN_NETWORK"]) {
      expect(example).toMatch(new RegExp(`^${key}=`, "m"));
    }
    expect(example).toMatch(/^TELEGRAM_BOT_TOKEN=$/m);
    expect(example).toMatch(/^TELEGRAM_CAS_KEY=$/m);
  });
});
