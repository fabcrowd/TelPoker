import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXED_HEADERS } from "../../../web/src/lib/securityHeaders.js";
import { cleanStops, isServing, stackSettings, type Readiness } from "../../src/launch/dockerStack.js";
import { handSteps, timedOutLine, timedOutTurns } from "../../src/launch/handStory.js";
import { REPO_ROOT } from "../../src/launch/paths.js";
import { headerCount, headerProblems, secretNames, secretNamesIn } from "../../src/launch/webProof.js";
import type { ChainLog } from "../../src/table/auditTypes.js";

let index = 0;
const log = (name: string, seconds: number, args: Record<string, unknown> = {}): ChainLog => ({
  name, blockNumber: BigInt(seconds), logIndex: index++, transactionIndex: 0, txHash: "0x00", timestamp: BigInt(seconds), args: { handId: 7n, ...args },
});
const timeout = (seconds: number, seat: number): ChainLog => log("Acted", seconds, { seat, timedOut: true });
const leave = (seconds: number, seat: number): ChainLog => log("LeaveRequested", seconds, { handId: undefined, seat });

describe("the web app in the stack", () => {
  const file = (path: string): string => readFileSync(join(REPO_ROOT, path), "utf8").replaceAll("\r\n", "\n");
  const compose = file("infra/docker-compose.yml");
  const service = /\n {2}web:\n([\s\S]*?)\n\n/.exec(compose)?.[1] ?? "";

  it("publishes no port, sits on the edge network alone and is not a proxy the server believes", () => {
    expect(service).toContain("image: ${WEB_IMAGE:-${SERVER_IMAGE:?");
    expect(service).not.toMatch(/ports:|env_file|- data/);
    expect(service).toMatch(/mem_limit: 512m\n(?: {4}#.*\n)* {4}cpu_shares: 256\n/);
    expect(service).toMatch(/networks:\n {6}- edge\n {4}logging/);
    const names = [...(/environment:\n([\s\S]*?)\n {4}# Replaces/.exec(service)?.[1] ?? "").matchAll(/^ {6}(\w+):/gm)].map((m) => m[1]);
    expect(names).toEqual(["NODE_ENV", "NODE_OPTIONS", "API_ORIGIN", "SSR_SHARED_SECRET", "TRUST_EDGE_FORWARDED_FOR"]);
    expect(compose).toContain("TRUSTED_PROXIES: 172.30.57.10\n");
  });

  it("builds with public values only, which the workflow reads from one file", () => {
    expect(file("infra/Dockerfile.server")).not.toMatch(/^(ARG|ENV) .*(SECRET|KEY|PASSWORD)/m);
    const values = file("infra/launch/web.env").split("\n").filter((line) => line !== "" && !line.startsWith("#"));
    expect(values).toEqual(["NEXT_PUBLIC_API_ORIGIN=https://api.telcoinpoker.com", "NEXT_PUBLIC_SITE_ORIGIN=https://telcoinpoker.com", "NEXT_PUBLIC_EARLIER_VAULTS=0xD1180bD22f568175314C30c41d8dCb9EF0AEA6F2,0x83b673507CFB60cE5C10FC4C812b12707a3d9225,0x6b7947489f6caa04674FD5a5523aB96CeAFE7E38"]);
    const workflow = file(".github/workflows/server-image.yml");
    expect(workflow).toContain("grep '^NEXT_PUBLIC_' infra/launch/web.env");
    expect(workflow).toContain("- web/**\n");
    expect(workflow).not.toContain("telcoinpoker.com");
  });

  it("tells a secret by its name", () => {
    expect(secretNamesIn('"Env":["NODE_ENV=production"] ARG NEXT_PUBLIC_API_ORIGIN')).toEqual([]);
    expect(secretNamesIn("ENV SSR_SHARED_SECRET=x\nARG RELAYER_PRIVATE_KEY")).toEqual(["SSR_SHARED_SECRET", "RELAYER_PRIVATE_KEY"]);
    expect(secretNames(["PATH", "SSR_SHARED_SECRET", "DATABASE_URL", "ADMIN_GIFT_KEY", "POSTGRES_PASSWORD"])).toEqual(["SSR_SHARED_SECRET", "DATABASE_URL", "ADMIN_GIFT_KEY", "POSTGRES_PASSWORD"]);
  });

  it("gets no second copy of a header from Caddy, and no large request body", () => {
    const site = /\n\{\$WEB_SITE_ADDRESS[^\n]*\{\n([\s\S]*?)\n\}/.exec(file("infra/Caddyfile"))?.[1] ?? "";
    expect(site).toContain("reverse_proxy web:3000");
    expect(site).toContain("request_body {\n\t\tmax_size 64KB\n\t}");
    for (const name of Object.keys(FIXED_HEADERS)) expect(site).not.toContain(name);
    expect(headerProblems("p", ["X-Frame-Options", "DENY", "x-frame-options", "DENY", "Server", "s"], false)).toContain("p: X-Frame-Options is sent 2 times");
    expect(headerCount(["Server", "s"], "server")).toBe(1);
  });
});

describe("the hosts of the tables", () => {
  it("come from the same pass contract in the table server as in the dashboard", () => {
    const compose = readFileSync(join(REPO_ROOT, "infra/docker-compose.yml"), "utf8").replaceAll("\r\n", "\n");
    for (const name of ["server", "admin"]) {
      expect(new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)\\n\\n`).exec(compose)?.[1], name).toContain("\n      ADMIN_PASS_ADDRESS: ${ADMIN_PASS_ADDRESS:-}\n");
    }
    expect(readFileSync(join(REPO_ROOT, "server/.env.example"), "utf8")).toContain("# ADMIN_PASS_ADDRESS=");
  });
});

describe("a turn that a timeout ended", () => {
  it("is explained by a leave during the hand, however short the wait", () => {
    const [turn] = timedOutTurns([log("HandOpened", 100), leave(103, 1), timeout(104, 1)], 45);
    expect(turn).toEqual({ handId: "7", seat: 1, waited: 4, why: "leaving" });
    expect(timedOutLine(turn as NonNullable<typeof turn>)).toMatch(/had asked to leave/);
  });

  it("is explained by the act clock from the hand's last step", () => {
    const logs = [log("HandOpened", 100), log("Acted", 110, { seat: 0, timedOut: false }), timeout(155, 1)];
    expect(timedOutTurns(logs, 45)).toEqual([{ handId: "7", seat: 1, waited: 45, why: "clock" }]);
    expect(timedOutTurns(logs, 46)[0]?.why).toBe("unexplained");
  });

  it("is not explained by another seat's leave, a later one, or one before the hand", () => {
    expect(timedOutTurns([leave(90, 1), log("HandOpened", 100), leave(101, 0), timeout(104, 1), leave(105, 1)], 45)[0]?.why).toBe("unexplained");
  });

  it("sorts the events by their place on the chain and leaves played turns out", () => {
    expect(timedOutTurns([timeout(104, 1), leave(103, 1), log("HandOpened", 100)], 45)[0]?.why).toBe("leaving");
    expect(timedOutTurns([log("HandOpened", 100), log("Acted", 101, { seat: 0, timedOut: false })], 45)).toEqual([]);
  });
});

describe("the steps of a hand", () => {
  it("are the hand's own events from the given second on", () => {
    const logs = [log("HandOpened", 100), timeout(150, 1), log("HandOpened", 160, { handId: 8n }), log("HandVoided", 215, { reason: 1 })];
    expect(handSteps(logs, "7", 120)).toEqual(["+30 s turn of seat 1 timed out", "+95 s voided, reason 1"]);
  });
});

describe("the container stack", () => {
  const body: Readiness = { ok: true, database: true, tables: [{ table: 1, state: "running" }], relayerAddress: null, relayerBalanceWei: null, relayerLow: false };

  it("serves only with a 200 and the table running", () => {
    expect(isServing(200, body)).toBe(true);
    expect(isServing(503, body)).toBe(false);
    expect(isServing(200, { ...body, tables: [] })).toBe(false);
    expect(isServing(200, { ...body, tables: [{ table: 1, state: "stopping" }] })).toBe(false);
  });

  it("counts the server's own clean-stop lines", () => {
    expect(cleanStops("a\ntable server stopped cleanly\r\nb\ntable server stopped cleanly\n")).toBe(2);
    expect(cleanStops("not table server stopped cleanly yet")).toBe(0);
  });

  it("takes the table values from launch:env and points the browser at Caddy", () => {
    const settings = stackSettings({ TABLE_IDS: "1", RELAYER_MIN_BALANCE_WEI: "5" }, "pg", "ssr");
    expect(settings).toMatchObject({
      TABLE_IDS: "1", RELAYER_MIN_BALANCE_WEI: "5", POSTGRES_PASSWORD: "pg", SSR_SHARED_SECRET: "ssr", WEB_ORIGIN: "http://localhost:3200", PUBLIC_WS_URL: "ws://localhost:4200/ws",
    });
  });
});

describe("the Holder Distribution data host in the stack", () => {
  const file = (path: string): string => readFileSync(join(REPO_ROOT, path), "utf8").replaceAll("\r\n", "\n");
  const compose = file("infra/docker-compose.yml");
  const block = (name: string): string => new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)\\n\\n`).exec(compose)?.[1] ?? "";
  // The whole text of the service, blank lines included: it is the last service, so it ends where the networks begin.
  const service = compose.includes("\n  hd-live:\n") ? compose.slice(compose.indexOf("\n  hd-live:\n"), compose.indexOf("\nnetworks:\n")) : "";

  it("starts only with its profile, from one file at a named commit with a named SHA-256", () => {
    expect(service.match(/^ {2}[\w-]+:$/gm)).toEqual(["  hd-live:"]);
    for (const part of [
      "image: ${HD_LIVE_IMAGE:-node:22-alpine}",
      "profiles:\n      - hd\n",
      "user: node",
      "read_only: true",
      "tmpfs:\n      - /tmp\n",
      "mem_limit: 256m",
      "cpu_shares: 128",
      "cap_drop:\n      - ALL",
      "no-new-privileges:true",
      '"https://raw.githubusercontent.com/fabcrowd/holderdistribution/" + commit + "/scripts/live/liveServer.js"',
      "if (got !== want) throw",
      "' && exec node /tmp/liveServer.mjs",
    ]) {
      expect(service, part).toContain(part);
    }
    // Compose would replace a $ in the script with a value of infra/.env.
    expect(/command:\n([\s\S]*?)\n {4}#/.exec(service)?.[1]).not.toContain("$");
  });

  it("gets its own values and no other one of infra/.env", () => {
    const values = (/environment:\n([\s\S]*?)\n {4}healthcheck/.exec(service)?.[1] ?? "").split("\n").filter((line) => !line.trim().startsWith("#"));
    expect(values).toEqual([
      "      NODE_ENV: production",
      "      NODE_OPTIONS: --max-old-space-size=128",
      '      PORT: "8080"',
      expect.stringMatching(/^ {6}HD_LIVE_COMMIT: \$\{HD_LIVE_COMMIT:-[0-9a-f]{40}\}$/),
      expect.stringMatching(/^ {6}HD_LIVE_SHA256: \$\{HD_LIVE_SHA256:-[0-9a-f]{64}\}$/),
      "      HD_SITE_ORIGINS: ${HD_SITE_ORIGINS:-https://holderdistribution.com}",
    ]);
    expect(service.match(/\$\{\w+/g)).toEqual(["${HD_LIVE_IMAGE", "${HD_LIVE_COMMIT", "${HD_LIVE_SHA256", "${HD_SITE_ORIGINS"]);
  });

  it("has no disk, no port, no extra right, and a network that only Caddy shares", () => {
    expect(service).not.toMatch(/ports:|env_file|volumes:|depends_on|privileged|cap_add|devices:|extra_hosts|network_mode|pid:|ipc:|- edge|- data|SERVER_IMAGE|POSTGRES|SECRET|KEY|PASSWORD/);
    expect(service).toMatch(/\n {4}networks:\n {6}- hd\n {4}logging: \*logging\n$/);
    const services = compose.slice(compose.indexOf("\nservices:\n"), compose.indexOf("\nnetworks:\n")).split("\n\n");
    const onItsNetwork = services.filter((text) => /^ {6}(- )?hd\b/m.test(text)).map((text) => /^ {2}([\w-]+):$/m.exec(text)?.[1]);
    expect(onItsNetwork).toEqual(["caddy", "hd-live"]);
    // The room's network addresses stay as they were, and Caddy does not wait for this service.
    expect(block("caddy")).toContain("      edge:\n        # Named again in TRUSTED_PROXIES below. Change both together.\n        ipv4_address: 172.30.57.10\n      # Shared with the data host only");
    expect(block("caddy")).toContain("\n      hd: {}\n    logging: *logging");
    expect(block("caddy")).not.toContain("hd-live");
    expect(/\nnetworks:\n([\s\S]*?)\nvolumes:\n/.exec(compose)?.[1]).toMatch(/\n {2}hd:\n(?: {4}#.*\n)+$/);
  });

  it("is served by Caddy under its own name, which asks for no certificate until that name is set", () => {
    const site = /\n\{\$HD_DATA_SITE_ADDRESS:http:\/\/hd\.localhost\} \{\n([\s\S]*?)\n\}/.exec(file("infra/Caddyfile"))?.[1] ?? "";
    expect(site).toContain("\treverse_proxy hd-live:8080");
    expect(site).not.toMatch(/server:4000|web:3000|:4300/);
    expect(block("caddy")).toContain("      HD_DATA_SITE_ADDRESS: ${HD_DATA_SITE_ADDRESS:-http://hd.localhost}\n");
    expect(file("infra/.env.example")).toContain("\n# HD_DATA_SITE_ADDRESS=data.holderdistribution.com\n");
  });
});
