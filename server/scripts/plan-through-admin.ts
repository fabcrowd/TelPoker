// Plans one game through the admin panel's own path (the form of its page "Games"), in a process of its own, for the fork's
// practice run (adiri/scripts/tournament-fork.ts). Stdin: JSON with `databaseUrl`, `webOrigin`, `tables` (the list the game
// server gave) and `form` (the fields of the form). The password is random, stays in this process and is printed nowhere.
import { randomBytes, randomUUID } from "node:crypto";
import { AdminActions } from "../src/admin/actions";
import { buildAdminApp } from "../src/admin/app";
import { MODULES } from "../src/admin/modules";
import type { LiveTable } from "../src/admin/serverStatus";
import { createDb, migrate } from "../src/db";

if (process.env.NODE_ENV === "production") throw new Error("Refusing to plan a practice game when NODE_ENV=production.");

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { databaseUrl: string; webOrigin: string; tables: LiveTable[]; form: Record<string, string> };

const password = randomBytes(24).toString("base64url");
const db = createDb(input.databaseUrl);
await migrate(db);
const app = buildAdminApp({
  db,
  username: "admin",
  password,
  serverUrl: "http://unused",
  houseBots: new Set<string>(),
  serverStatus: async () => ({ ready: null, claimWei: null, tables: input.tables }),
  actions: { log: new AdminActions(db), webOrigin: input.webOrigin },
  modules: MODULES,
});
const answer = await app.inject({
  method: "POST",
  url: "/admin/events/plan",
  headers: {
    authorization: `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`,
    "content-type": "application/x-www-form-urlencoded",
    origin: input.webOrigin,
  },
  payload: new URLSearchParams({ id: randomUUID(), ...input.form }).toString(),
});
await app.close();
await db.close();
process.stdout.write(`PLANNED ${JSON.stringify({ status: answer.statusCode, location: answer.headers.location ?? null })}\n`);
