import { loadConfig } from "../src/config";
import { createDb, migrate } from "../src/db";
import { runSeed } from "./lib/seedData";

const log = (message: string): void => {
  process.stdout.write(`[seed] ${message}\n`);
};

if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing to seed when NODE_ENV=production.");
}
const config = loadConfig(process.env);
const db = createDb(config.databaseUrl);
try {
  await migrate(db);
  await runSeed(db, log);
} finally {
  await db.close();
}
