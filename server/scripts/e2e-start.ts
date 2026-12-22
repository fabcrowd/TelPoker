import { loadConfig } from "../src/config";
import { createDb, migrate } from "../src/db";
import { buildApp } from "../src/http/app";
import { runSeed } from "./lib/seedData";

const log = (message: string): void => {
  process.stdout.write(`[e2e-start] ${message}\n`);
};

// One process for the Playwright run: fresh in-memory database, migrated, seeded, then served.
process.env.DATABASE_URL ??= "pglite:memory";
const config = loadConfig(process.env);
const db = createDb(config.databaseUrl);
await migrate(db);
await runSeed(db, log);
const app = await buildApp({ config, db, logger: false });

const shutdown = async (): Promise<void> => {
  await app.close();
  await db.close();
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

await app.listen({ host: config.host, port: config.port });
log(`listening on http://${config.host}:${config.port}`);
