// The admin dashboard process (npm run admin -w @telcoinpoker/server). Separate from the game server on purpose: it never
// holds the relayer key, a seed or a card.
import { createDb } from "../db";
import { buildAdminApp } from "./app";
import { loadAdminEnv, readOnlyUrl } from "./env";

const env = loadAdminEnv(process.env);
const db = createDb(readOnlyUrl(env.databaseUrl));
const app = buildAdminApp({ db, port: env.port, serverUrl: env.serverUrl, houseBots: env.houseBots, logger: true });

let stopping = false;
const stop = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  await app.close();
  await db.close();
  process.exit(0);
};
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

await app.listen({ host: env.host, port: env.port });
