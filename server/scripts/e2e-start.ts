import { loadConfig } from "../src/config";
import { createDb, migrate } from "../src/db";
import { buildApp } from "../src/http/app";
import { E2E_CHAIN_COOKIE, E2E_PLAYER_ADDRESS } from "./lib/e2ePlayer";
import { runSeed, seedE2eHands } from "./lib/seedData";

const log = (message: string): void => {
  process.stdout.write(`[e2e-start] ${message}\n`);
};

if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing to start the E2E server when NODE_ENV=production.");
}

// One process for the Playwright run: fresh in-memory database, migrated, seeded, then served.
process.env.DATABASE_URL ??= "pglite:memory";
const config = loadConfig(process.env);
const db = createDb(config.databaseUrl);
await migrate(db);
await runSeed(db, log);
await seedE2eHands(db, E2E_PLAYER_ADDRESS);
const app = await buildApp({ config, db, logger: false });
// No tables run here, so this route does not exist otherwise; see E2E_CHAIN_COOKIE.
app.get("/api/table/config", async (req, reply) => {
  if (!req.cookies[E2E_CHAIN_COOKIE]) return reply.callNotFound();
  return { success: true, data: { chainId: config.telcoin.network.chainId } };
});

const shutdown = async (): Promise<void> => {
  await app.close();
  await db.close();
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

await app.listen({ host: config.host, port: config.port });
log(`listening on http://${config.host}:${config.port}`);
