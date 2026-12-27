// The admin dashboard process (npm run admin -w @telcoinpoker/server). Separate from the game server on purpose: it never
// holds the relayer key, a seed or a card. Its own key opens the gift wallet and nothing else.
import { createDb } from "../db";
import { createFaucetWallet } from "../faucet/wallet";
import { chainFor, DEFAULT_RECEIPT_POLL_MS } from "../table/viemTransport";
import { AdminActions } from "./actions";
import { buildAdminApp } from "./app";
import { startChainReader } from "./chain/reader";
import { connectChainSource } from "./chain/source";
import { createBalanceReader } from "./balances";
import { loadAdminEnv } from "./env";
import { Gifts } from "./gifts";
import { MODULES } from "./modules";
import { connectPass } from "./pass/chain";
import { checkAtStart } from "./pass/list";
import { connectChainState } from "./players/chainState";
import { readServerStatus } from "./serverStatus";

/** Shorter than the web host waits for a page. A gift that takes longer is settled at a later look. */
const RECEIPT_TIMEOUT_MS = 5_000;

const env = loadAdminEnv(process.env);
const db = createDb(env.databaseUrl);
// Gifts need a usable WEB_ORIGIN, which turns actions on, so this one connection serves both.
const writer = env.actions === null ? null : createDb(env.actions.databaseUrl);
const log = (reason: string, msg: string): void => void process.stderr.write(`${JSON.stringify({ level: "error", msg, reason })}\n`);
const chain = env.chain === null ? null : chainFor(env.chain.network, env.chain.rpcUrl);

function openGifts(): { gifts: Gifts; webOrigin: string } | undefined {
  if (env.gifts === null || env.chain === null || chain === null || writer === null) return undefined;
  const wallet = createFaucetWallet({ chain, rpcUrl: env.chain.rpcUrl, privateKey: env.gifts.key, receiptTimeoutMs: RECEIPT_TIMEOUT_MS, pollMs: DEFAULT_RECEIPT_POLL_MS });
  const busyAccounts = async () => {
    const { ready } = await readServerStatus(env.serverUrl);
    return ready === null ? null : [ready.relayerAddress, ready.faucetAddress];
  };
  return { gifts: new Gifts({ db: writer, wallet, busyAccounts, log }), webOrigin: env.gifts.webOrigin };
}

const chainState = env.chain === null || chain === null ? undefined : connectChainState(chain, env.chain.rpcUrl, env.chain.vault);

// The chain reader keeps tables of its own, so it needs the connection that may write. It holds no key.
const reader =
  env.chain === null || chain === null || writer === null
    ? null
    : startChainReader({ db: writer, source: connectChainSource(chain, env.chain.rpcUrl), vault: env.chain.vault, log });
if (env.chain !== null && writer === null) log("it needs WEB_ORIGIN", "the chain reader is off");

// The sessions need the connection that may write; a pass contract needs WEB_ORIGIN, so there is one.
function openPass() {
  if (env.pass === null || writer === null) return undefined;
  const { address, network, rpcUrl, webOrigin } = env.pass;
  const reader = connectPass(chainFor(network, rpcUrl), rpcUrl, address);
  void checkAtStart(reader, log); // not waited for: the password works without the chain
  return { reader, address, network, webOrigin, db: writer };
}

const app = buildAdminApp({
  db,
  username: env.username,
  password: env.password,
  adminPass: openPass(),
  serverUrl: env.serverUrl,
  houseBots: env.houseBots,
  tableNumbers: env.tableNumbers,
  balances: env.chain === null || chain === null ? undefined : createBalanceReader(chain, env.chain.rpcUrl, env.chain.vault),
  gifting: openGifts(),
  actions: env.actions === null || writer === null ? undefined : { log: new AdminActions(writer), webOrigin: env.actions.webOrigin },
  playerChain: chainState?.playerChain,
  systemChips: chainState?.systemChips,
  modules: MODULES,
  logger: true,
});

let stopping = false;
const stop = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  await app.close();
  await reader?.stop();
  await Promise.all([db.close(), writer?.close()]);
  process.exit(0);
};
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

await app.listen({ host: env.host, port: env.port });
void reader?.round();
