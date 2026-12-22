import { loadConfig } from "./config";
import { createDb, migrate } from "./db";
import { buildApp } from "./http/app";
import { startTableService } from "./table/service";
import { onStopLine, shutDown } from "./table/shutdown";

const config = loadConfig(process.env);
const db = createDb(config.databaseUrl);
await migrate(db);
// buildApp needs the service routes, so the service logs through a plain JSON line writer on stderr.
const writeLog = (level: string) => (obj: object, msg: string): void => {
  process.stderr.write(`${JSON.stringify({ level, msg, ...obj })}\n`);
};
const tables = await startTableService(config, db, { info: writeLog("info"), warn: writeLog("warn"), error: writeLog("error") });
const app = await buildApp({ config, db, logger: true, tables: tables?.routes, health: tables?.health });

let stopping = false;
const shutdown = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  // A running hand gets a grace period; an open hand left behind is voided by the next start.
  const clean = await shutDown({
    tables,
    closeApp: async () => void (await app.close()),
    closeDb: () => db.close(),
    warn: writeLog("warn"),
  });
  if (clean) process.stdout.write("table server stopped cleanly\n", () => process.exit(0));
  else process.exit(1);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
if (process.env.TABLE_STDIN_STOP === "1") onStopLine(process.stdin, () => void shutdown());

await app.listen({ host: config.host, port: config.port });
