// Wires the table service from config: relayer, chain adapter, one loop per table, the hub and the routes.
import type { TableStatus } from "@telcoinpoker/shared";
import type { ServerConfig } from "../config";
import type { Db } from "../db/types";
import type { TableHealth, TableHealthState } from "../http/health";
import { eventsRepo } from "../repos/events";
import { playersRepo, type PlayersRepo } from "../repos/players";
import { allHouseBots, statsRepo, type StatsRepo } from "../repos/stats";
import { watchBalance } from "./balanceWatch";
import { createChainAdapter } from "./chain";
import { HandRecorder, RECORDER_FLUSH_LIMIT_MS } from "./handRecorder";
import { connectHolders, createTableHosts } from "./host";
import { TableHub } from "./hub";
import { Relayer } from "./relayer";
import { EventSchedule } from "./schedule";
import { STOP_TABLES_LIMIT_MS } from "./shutdown";
import { checkTableTimeouts } from "./timeGate";
import { createHandIdGenerator, TableLoop, type LoopLogger } from "./tableLoop";
import type { TournamentStore } from "./tournament";
import { TxTimings } from "./txTimings";
import { chainFor, createViemTransport } from "./viemTransport";
import type { IdentityResolver } from "./types";
import type { TableRoutesDeps } from "./ws";

export interface TableService {
  routes: TableRoutesDeps;
  health: TableHealth;
  loops: ReadonlyMap<number, TableLoop>;
  /** Stops new hands, gives running hands a grace period, sweeps rake and claims hand fees once. */
  stop(): Promise<void>;
}

/** A waiting table is "running" too: it serves players. */
export function tableState(status: TableStatus, stopping: boolean): TableHealthState {
  if (status === "halted") return "halted";
  return stopping || status === "stopped" ? "stopping" : "running";
}

/** Every table shares one relayer, so its halt halts them all. */
export function haltAll(loops: Iterable<Pick<TableLoop, "relayerHalted">>, reason: string): void {
  for (const loop of loops) loop.relayerHalted(reason);
}

/** What a seat shows about its owner, read from the stored profile. */
export function identityFrom(players: PlayersRepo): IdentityResolver {
  return async (owner) => {
    const row = await players.findByAddress(owner);
    if (row === null) return null;
    return { username: row.username, country: row.country, portrait: row.portrait, ...(row.excludedReason === "staff" ? { staff: true as const } : {}) };
  };
}

/** Where settled hands are stored: it knows every table's house bots, whose chips count nothing on the leaderboard. */
export const handStore = (db: Db, env: Pick<NonNullable<ServerConfig["table"]>, "houseBots">): StatsRepo => statsRepo(db, allHouseBots(env.houseBots));

export async function startTableService(config: ServerConfig, db: Db, log: LoopLogger): Promise<TableService | null> {
  const env = config.table;
  if (env === null) return null;
  const chain = chainFor(config.telcoin.network, env.rpcUrl);
  const { publicClient, address, transport } = createViemTransport({ chain, rpcUrl: env.rpcUrl, privateKey: env.relayerKey, pollMs: env.pollMs });
  const timings = new TxTimings();
  // Made before the relayer, so that a halt at any moment finds the map, empty or not.
  const loops = new Map<number, TableLoop>();
  const relayer = await Relayer.create({
    transport,
    expectedChainId: config.telcoin.network.chainId,
    feeCeilingWei: env.feeCeilingWei,
    receiptTimeoutMs: env.receiptTimeoutMs,
    onHalt: (reason) => {
      log.error({ reason }, "relayer halted");
      haltAll(loops.values(), reason);
    },
    onReceipt: (timing) => timings.record(timing),
  });
  const adapter = createChainAdapter({
    publicClient,
    relayer,
    relayerAddress: address,
    handLedger: env.handLedger,
    playerVault: env.playerVault,
    chainId: config.telcoin.network.chainId,
    warn: (message) => log.warn({}, message),
  });
  const players = playersRepo(db);
  const identity = identityFrom(players);
  const recorder = new HandRecorder({
    store: handStore(db, env),
    scope: `${config.telcoin.network.chainId}:${env.handLedger.toLowerCase()}`,
    logger: log,
  });
  const handIds = createHandIdGenerator();
  const hubRef: { hub: TableHub | null } = { hub: null };
  const sink = {
    publish: (table: number, message: Parameters<TableHub["publish"]>[1]) => hubRef.hub?.publish(table, message),
    sendTo: (owner: Parameters<TableHub["sendTo"]>[0], message: Parameters<TableHub["sendTo"]>[1]) => hubRef.hub?.sendTo(owner, message),
    isOnline: (owner: Parameters<TableHub["isOnline"]>[0]) => hubRef.hub?.isOnline(owner) ?? false,
    isWatching: (owner: Parameters<TableHub["isWatching"]>[0], table: number) => hubRef.hub?.isWatching(owner, table) ?? false,
    offlineSince: (owner: Parameters<TableHub["offlineSince"]>[0]) => hubRef.hub?.offlineSince(owner) ?? null,
    keepKey: (owner: Parameters<TableHub["keepKey"]>[0], key: Parameters<TableHub["keepKey"]>[1]) => hubRef.hub?.keepKey(owner, key),
  };
  const events = eventsRepo(db);
  const schedule = new EventSchedule({
    read: () => events.list(Date.now()),
    warn: (obj, msg) => log.warn(obj, msg),
    changed: () => {
      for (const loop of loops.values()) loop.eventChanged();
    },
  });
  // Before any request can arrive, so a restart does not let a newcomer into a closed table.
  await schedule.refresh();
  // What a tournament changes is read into the schedule at once, not at its next read.
  const readAgain = async <T>(written: Promise<T>): Promise<T> => {
    const value = await written;
    await schedule.refresh();
    return value;
  };
  const tournaments: TournamentStore = {
    ...events,
    startTournament: (id, entrants, atMs) => readAgain(events.startTournament(id, entrants, atMs)),
    markFinished: (id, atMs) => readAgain(events.markFinished(id, atMs)),
    callOff: (id, reason, nowMs) => readAgain(events.callOff(id, reason, nowMs)),
  };
  for (const table of env.tableIds) {
    const event = () => schedule.forTable(table);
    loops.set(table, new TableLoop({ table, chain: adapter, sink, identity, handIds, options: env.loop, timings, logger: log, recorder, houseBots: env.houseBots.get(table), event, tournaments, number: env.tableNumbers.get(table) }));
  }
  // Refuse to start on a table whose contract timeouts leave no safe room, before any loop touches the chain.
  for (const table of env.tableIds) checkTableTimeouts(table, (await adapter.loadTable(table)).config, env.loop);
  const reader = env.adminPass === undefined ? null : connectHolders(chain, env.rpcUrl, env.adminPass);
  const hosts = createTableHosts(reader, Date.now, (reason) => log.warn({ reason }, "the admin pass holders could not be read; hosts are refused after a minute"));
  const hub = new TableHub({ chain: adapter, loops, identity, hosts });
  hubRef.hub = hub;
  for (const loop of loops.values()) await loop.start();
  schedule.start();
  const balance = watchBalance({
    read: () => publicClient.getBalance({ address }),
    minWei: env.relayerMinBalanceWei,
    warn: (obj, msg) => log.warn(obj, msg),
  });
  let stopping = false;
  return {
    loops,
    health: {
      tables: () => [...loops].map(([table, loop]) => ({ table, state: tableState(loop.status, stopping) })),
      relayer: () => ({ address, ...balance.last() }),
    },
    routes: {
      hub,
      loops,
      webOrigin: config.webOrigin,
      info: {
        chainId: config.telcoin.network.chainId,
        contracts: { complianceRegistry: env.complianceRegistry, playerVault: env.playerVault, handLedger: env.handLedger },
        explorerUrl: config.telcoin.network.blockExplorerUrls?.[0] ?? null,
        publicWsUrl: env.publicWsUrl,
      },
    },
    stop: async () => {
      stopping = true;
      balance.stop();
      schedule.stop();
      // A second short of the caller's limit, so waiting for the statistics never turns a clean stop into a failed one.
      const flushUntil = Date.now() + STOP_TABLES_LIMIT_MS - 1_000;
      await Promise.all([...loops.values()].map((loop) => loop.stop()));
      await recorder.flush(Math.min(RECORDER_FLUSH_LIMIT_MS, flushUntil - Date.now()));
    },
  };
}
