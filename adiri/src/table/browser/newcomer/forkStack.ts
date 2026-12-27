// The fork run's own site: the launch tables deployed on a fork, a server with the faucet and the house bots, the web
// build and the bot process. Every process started here is recorded in `stack` at once, so a failure still stops it.
import type { ChildProcess } from "node:child_process";
import type { Abi, Address, Hex } from "viem";
import { loadLaunchConfig, botSlots, replacedTables, tableInput, tableNumbersText, type LaunchConfig } from "../../../launch/config.js";
import { LAUNCH_CONFIG_FILE } from "../../../launch/paths.js";
import { loadTestKey } from "../../../key.js";
import { rpcUrlFor } from "../../../mode.js";
import { forgeBuild, startFork } from "../../anvil.js";
import { loadAllArtifacts } from "../../artifacts.js";
import { forkTestClient, makeActor, RunLog, send, sendBatch, type Actor, type Call } from "../../chain.js";
import { GAS } from "../../config.js";
import { createTable, deploySlice, type Deployment } from "../../deploy.js";
import { writeDeploymentFile } from "../../deployFile.js";
import { FORK_TEST_BALANCE_WEI } from "../../fund.js";
import { addressOf, generateRunKeys, type RunKeys } from "../../keys.js";
import { together } from "../../together.js";
import { buildShared, buildWeb, childWatch, startHouseBots, startServer, startWeb, waitForHttp, type Child } from "../children.js";
import { API_ORIGIN, HAND_GAP_SECONDS, WEB_ORIGIN } from "../env.js";
import { sleep, waitUntil } from "../player.js";
import { lineSplitter } from "../speed.js";
import type { TableInfo } from "./context.js";
import { cashTables, startBotsOf } from "./expect.js";

/** A bot's gas, with room, on top of its buy-ins. */
const BOT_GAS_WEI = 20_000_000_000_000_000n;
/** A bot keeps this many buy-ins of the middle of its table's range (server/src/bot/rules.ts). */
const BOT_BUY_INS = 3n;
const SPONSOR_GAS = 100_000n;
/** The faucet holds this many claims. */
const FAUCET_CLAIMS = 10n;
/** The bots leave an empty table after this long (the default is 30 s). */
const BOT_IDLE_SECONDS = 6;
/** The server takes 10 sign-ins a minute from one address (server/src/http/app.ts), so twenty bots of one process take minutes. */
const BOTS_READY_MS = 360_000;
const BOT_READY_LINE = "connecting to the table";
/** The bots and the browser share an address: after the bots have signed in, the newcomer waits for the sign-in window to pass. */
const AUTH_LIMIT = 10;
const AUTH_WINDOW_MS = 61_000;
/** The default is 20 open channels per address; the run has 20 bots, a spectator per table and the players' own pages. */
const WS_PER_ADDRESS = 200;

/** Test TEL a bot's wallet gets for its own table: its buy-ins and its gas. */
export const botWei = (table: { minBuyInWei: bigint; maxBuyInWei: bigint }): bigint => (BOT_BUY_INS * (table.minBuyInWei + table.maxBuyInWei)) / 2n + BOT_GAS_WEI;

/** Counts the bots that reached their table, from their log lines: a child's tail is too short for twenty of them. */
export function connectedBots(): { add: (line: string) => void; count: () => number } {
  const seen = new Set<string>();
  return {
    add: (line) => {
      if (!line.includes(BOT_READY_LINE)) return;
      const bot = /"bot":"([^"]+)"/.exec(line)?.[1];
      if (bot !== undefined) seen.add(bot);
    },
    count: () => seen.size,
  };
}

export interface Stack {
  anvil?: ChildProcess;
  server?: Child;
  web?: Child;
  bots?: Child;
}

/** The run's keys by their use. `players` of the run-key file: the newcomer, the bots, the faucet, the second wallet. */
export interface Roles {
  newcomer: RunKeys["players"][number]["wallet"];
  bots: RunKeys["players"][number]["wallet"][];
  faucet: RunKeys["players"][number]["wallet"];
  probe: RunKeys["players"][number]["wallet"];
}

export function rolesOf(keys: RunKeys, botCount: number): Roles {
  const wallets = keys.players.map((p) => p.wallet);
  const [newcomer, faucet, probe] = [wallets[0], wallets[botCount + 1], wallets[botCount + 2]];
  if (newcomer === undefined || faucet === undefined || probe === undefined) throw new Error("the run has too few keys");
  return { newcomer, faucet, probe, bots: wallets.slice(1, botCount + 1) };
}

/** `tableId:value,value;tableId:value`, as HOUSE_BOTS and HOUSE_BOT_KEYS are written. */
export function perTable(slots: readonly { tableId: number; bot: number }[], values: readonly string[]): string {
  const ids = [...new Set(slots.map((s) => s.tableId))];
  return ids.map((id) => `${id}:${slots.filter((s) => s.tableId === id).map((s) => values[s.bot - 1]).join(",")}`).join(";");
}

/** The tables the server and the bots are given, as `launch:env` gives them: every table that is not closed or replaced, under its own id. */
export const servedTables = (config: Pick<LaunchConfig, "tables">): { id: number; config: LaunchConfig["tables"][number] }[] => {
  const all = config.tables.map((t, i) => ({ id: i + 1, config: t }));
  const replaced = replacedTables(all);
  return all.filter((t) => t.config.closed !== true && !replaced.has(t.id));
};

export interface ForkChain {
  config: LaunchConfig;
  keys: RunKeys;
  roles: Roles;
  log: RunLog;
  operator: Actor;
  relayer: Actor;
  treasury: Address;
  /** One per launch table, in table order. */
  deployments: Deployment[];
  startBlock: bigint;
  claimWei: bigint;
}

export async function fund(operator: Actor, log: RunLog, transfers: readonly (readonly [Address, bigint])[]): Promise<void> {
  const calls: Call[] = transfers.map(([to, value]) => ({ kind: "fund", to, abi: [], functionName: "", args: [], gas: GAS.transfer, value }));
  await sendBatch(operator, log, calls);
}

async function deployTables(operator: Actor, log: RunLog, config: LaunchConfig, relayer: Address, treasury: Address): Promise<Deployment[]> {
  const inputs = config.tables.map((t) => tableInput(t, relayer));
  const [first, ...rest] = inputs;
  if (first === undefined) throw new Error("the launch config has no table");
  const deployment = await deploySlice(operator, log, relayer, treasury, first);
  const all = [deployment];
  for (const input of rest) all.push({ ...deployment, table: await createTable(operator, log, deployment.ledger, input), config: input });
  return all;
}

/** What a run other than the newcomer's changes. Empty: the newcomer's stack. */
export interface StackOptions {
  /** No house bots, on any table. */
  noBots?: boolean;
  /** Further player wallets, at `keys.players[n]` after the roles. */
  extraPlayers?: number;
  /** The fork's operator, in place of the test key. */
  operatorKey?: Hex;
  /** Sent by the operator before the run's first block: what the audit does not count. */
  beforeTables?: (operatorKey: Hex) => Promise<void>;
  /** The server's database, by the run's id. Default in memory. */
  databaseUrl?: (runId: string) => string;
  /** More server settings. */
  serverExtra?: () => Record<string, string>;
}

/** Keys, funding and the tables of the launch config on the running fork. */
async function prepare(print: (line: string) => void, options: StackOptions): Promise<ForkChain> {
  const loaded = loadLaunchConfig(LAUNCH_CONFIG_FILE);
  const config = options.noBots === true ? { ...loaded, tables: loaded.tables.map((t) => ({ ...t, houseBots: undefined })) } : loaded;
  const claimWei = config.funding.faucetClaimWei;
  if (claimWei === undefined) throw new Error("the launch config has no faucetClaimWei");
  const slots = botSlots(servedTables(config));
  const botCount = slots.length;
  const log = new RunLog();
  const operatorKey = options.operatorKey ?? loadTestKey();
  const operator = await makeActor("operator", operatorKey, "fork");
  await forkTestClient().setBalance({ address: operator.signer.address, value: FORK_TEST_BALANCE_WEI });
  await options.beforeTables?.(operatorKey);
  await operator.rig.resync();
  const keys = generateRunKeys(botCount + 3 + (options.extraPlayers ?? 0));
  print(`Run ${keys.runId}: keys stored outside the repo, never printed.`);
  const roles = rolesOf(keys, botCount);
  const relayer = await makeActor("relayer", keys.relayer, "fork");
  const treasury = addressOf(keys.treasury);
  const startBlock = await operator.signer.publicClient.getBlockNumber();
  await fund(operator, log, [
    [relayer.signer.address, config.funding.relayerStartWei],
    [addressOf(roles.faucet), claimWei * FAUCET_CLAIMS],
    // Bot n's table is the n-th slot, in table order.
    ...slots.map((slot) => [addressOf(roles.bots[slot.bot - 1]!), botWei(config.tables[slot.tableId - 1]!)] as const),
  ]);
  const deployments = await deployTables(operator, log, config, relayer.signer.address, treasury);
  writeDeploymentFile(keys.runId, deployments[0] as Deployment);
  // The faucet is the sponsor, so the site offers the one-signature claim.
  await send(operator, log, { kind: "setSponsor", to: (deployments[0] as Deployment).vault, abi: loadAllArtifacts().PlayerVault.abi as Abi, functionName: "setSponsor", args: [addressOf(roles.faucet)], gas: SPONSOR_GAS });
  print(`Deployed ${deployments.length} tables of the launch config (ids ${deployments.map((d) => d.table).join(", ")}).`);
  return { config, keys, roles, log, operator, relayer, treasury, deployments, startBlock, claimWei };
}

/** Starts the run's server; also how a run restarts it. */
export function startForkServer(chain: ForkChain, options: StackOptions = {}): Child {
  const { config, roles, deployments, keys } = chain;
  const first = deployments[0] as Deployment;
  const served = servedTables(config);
  const slots = botSlots(served);
  const rpcUrl = rpcUrlFor("fork");
  return startServer({
    mode: "fork", rpcUrl, ledger: first.ledger, vault: first.vault, registry: first.registry, relayerKey: keys.relayer, tableId: first.table,
    handGapSeconds: HAND_GAP_SECONDS.play, databaseUrl: options.databaseUrl?.(keys.runId) ?? "pglite:memory",
    extra: {
      TABLE_IDS: served.map((t) => t.id).join(","),
      TABLE_NUMBERS: tableNumbersText(config.tables.map((t, i) => ({ id: i + 1, config: t })), new Set(config.tables.flatMap((t, i) => (t.closed === true ? [i + 1] : [])))),
      ...(slots.length > 0 ? { HOUSE_BOTS: perTable(slots, roles.bots.map(addressOf)) } : {}),
      FAUCET_PRIVATE_KEY: roles.faucet,
      FAUCET_CLAIM_WEI: String(chain.claimWei),
      WS_MAX_CONNECTIONS_PER_IP: String(WS_PER_ADDRESS),
      ...options.serverExtra?.(),
    },
    secrets: [roles.faucet],
  });
}

function startProcesses(chain: ForkChain, stack: Stack, options: StackOptions): void {
  stack.server = startForkServer(chain, options);
  stack.web = startWeb();
}

function startBots(chain: ForkChain, stack: Stack): void {
  const { config, roles, deployments } = chain;
  const first = deployments[0] as Deployment;
  const slots = botSlots(servedTables(config));
  stack.bots = startHouseBots(
    {
      HOUSE_BOT_KEYS: perTable(slots, roles.bots),
      TELCOIN_NETWORK: "adiri",
      HAND_LEDGER_ADDRESS: first.ledger,
      PLAYER_VAULT_ADDRESS: first.vault,
      TABLE_RPC_URL: rpcUrlFor("fork"),
      BOT_API_ORIGIN: API_ORIGIN,
      BOT_WEB_ORIGIN: WEB_ORIGIN,
      BOT_IDLE_LEAVE_SECONDS: String(BOT_IDLE_SECONDS),
    },
    roles.bots,
  );
}

/** Listens from the start of the process: called right after it, before any of its output arrives. */
async function botsReady(bots: Child, count: number): Promise<void> {
  const connected = connectedBots();
  for (const stream of [bots.proc.stdout, bots.proc.stderr]) {
    if (stream === null) continue;
    const lines = lineSplitter(connected.add);
    stream.on("data", (data: Buffer) => lines.push(data.toString("utf8")));
  }
  await waitUntil(`${count} house bots to connect`, BOTS_READY_MS, async () => {
    if (bots.proc.exitCode !== null) throw new Error(`the house bots exited with code ${bots.proc.exitCode}:\n${bots.tail.join("\n")}`);
    return connected.count() >= count ? true : undefined;
  }, 500);
  if (count >= AUTH_LIMIT) await sleep(AUTH_WINDOW_MS);
}

export async function startForkStack(stack: Stack, print: (line: string) => void, options: StackOptions = {}): Promise<ForkChain> {
  print("building");
  const readyChain = async (): Promise<ForkChain> => {
    await forgeBuild();
    stack.anvil = await startFork();
    childWatch.add({ name: "anvil fork", proc: stack.anvil, tail: [] });
    return prepare(print, options);
  };
  const [chain] = await together([readyChain(), buildShared().then(() => buildWeb())]);
  // A failed run abandons these steps without stopping them: nothing more is started for it.
  childWatch.check();
  startProcesses(chain, stack, options);
  await waitForHttp(`${API_ORIGIN}/api/tables`, stack.server as Child);
  await waitForHttp(`${WEB_ORIGIN}/leaderboard`, stack.web as Child);
  childWatch.check();
  if (chain.roles.bots.length > 0) {
    startBots(chain, stack);
    await botsReady(stack.bots as Child, chain.roles.bots.length);
  }
  print(`Server on ${API_ORIGIN}, web on ${WEB_ORIGIN}, ${chain.roles.bots.length} house bots connected.`);
  return chain;
}

export function tableInfos(chain: ForkChain): TableInfo[] {
  const client = chain.operator.signer.publicClient;
  const cash = new Set(cashTables(chain.config).map((t) => t.id));
  return chain.deployments.filter((d) => cash.has(d.table)).map((deployment) => {
    const t = chain.config.tables[deployment.table - 1] as LaunchConfig["tables"][number];
    return {
      id: deployment.table, smallBlind: t.smallBlindWei, bigBlind: t.bigBlindWei, minBuyIn: t.minBuyInWei, maxBuyIn: t.maxBuyInWei,
      houseBots: t.houseBots ?? 0, startBots: startBotsOf(t.houseBots ?? 0), maxSeats: t.maxSeats, reader: { client, deployment },
    };
  });
}
