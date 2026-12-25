import { existsSync } from "node:fs";
import { formatEther, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { createReadClient } from "../client.js";
import { capFees } from "../funded.js";
import { ADIRI } from "../network.js";
import { loadAllArtifacts } from "../table/artifacts.js";
import { lobbyOf, seatedAt, stackAt, type ChainReader } from "../table/browser/chainView.js";
import type { TableInfo } from "../table/browser/newcomer/context.js";
import { startBotsOf } from "../table/browser/newcomer/expect.js";
import { recover } from "../table/browser/newcomer/recovery.js";
import { RunLog, transportFor } from "../table/chain.js";
import { addressOf, type RunKeys } from "../table/keys.js";
import { drainKeys, handRefusal, planKey, planLine, returnRefusal, type DrainOptions, type KeyPlan, type KeyState } from "./drainPlan.js";
import { keyFile, loadLaunchKey, loadRecordedKey, type KeyName } from "./keys.js";
import type { LaunchTarget } from "./paths.js";
import { deploymentOf, loadRecord, type LaunchRecord } from "./record.js";

interface DrainKey {
  name: KeyName;
  address: Address;
  key: Hex;
}

async function readKey(client: PublicClient, readers: readonly ChainReader[], address: Address): Promise<KeyState> {
  const [mined, pending, walletWei, lobbyWei] = await Promise.all([
    client.getTransactionCount({ address }), client.getTransactionCount({ address, blockTag: "pending" }),
    client.getBalance({ address }), lobbyOf(readers[0] as ChainReader, address),
  ]);
  const seats: { table: number; stack: bigint }[] = [];
  for (const reader of readers) {
    const seat = await seatedAt(reader, address);
    if (seat.seated) seats.push({ table: reader.deployment.table, stack: await stackAt(reader, seat.seat) });
  }
  return { walletWei, lobbyWei, seats, mined, pending };
}

/** The open hands of every table a bot belongs to or sits at. */
async function handsAtBotTables(client: PublicClient, record: LaunchRecord, tables: ReadonlySet<number>): Promise<{ table: number; hand: bigint }[]> {
  const abi = loadAllArtifacts().HandLedger.abi as Abi;
  const open: { table: number; hand: bigint }[] = [];
  for (const table of tables) {
    const hand = (await client.readContract({ address: record.contracts.ledger, abi, functionName: "openHandOf", args: [table] })) as bigint;
    if (hand !== 0n) open.push({ table, hand });
  }
  return open;
}

/** Leaves, withdraws and sends with the newcomer run's recovery, which does these three for the wallets of a run. */
async function drainOne(target: LaunchTarget, key: DrainKey, tables: readonly TableInfo[], returnTo: Address, print: (line: string) => void): Promise<boolean> {
  const unused = key.key; // the recovery skips the run's relayer and treasury, so these two are never used
  const keys: RunKeys = { runId: "drain", relayer: unused, treasury: unused, players: [{ wallet: key.key, session: unused }] };
  const named = (line: string): void => print(`${key.name}: ${line.replace(/^recovery: wallet 0 /, "").replace("player0", key.name)}`);
  return recover({ mode: target.mode, keys, wallets: [0], tables, returnTo, log: new RunLog(), print: named });
}

/**
 * With the server, the bots and (for gifts) the admin process stopped: every named key leaves its seat, withdraws its lobby
 * balance and sends its wallet away. False when a key was not drained.
 */
export async function drain(
  target: LaunchTarget, options: DrainOptions, targetArgs: string, print: (line: string) => void,
  // The reads of the plan and its refusals; a test hands in a fake chain.
  client: PublicClient = createReadClient(target.mode, transportFor(target.mode)),
): Promise<boolean> {
  const record = loadRecord(target);
  // A new deployment needs a new relayer key, so this tells a key folder of another deployment, whose seats and balances are in
  // other contracts. The operator key stands in when the relayer key is lost.
  const proof = existsSync(keyFile(target.keyDir, "relayer")) ? "relayer" : "operator";
  loadRecordedKey(target.keyDir, proof, record.roles[proof]);
  let complete = true;
  const keys: DrainKey[] = [];
  for (const name of drainKeys(options.groups, record.tables)) {
    if (!existsSync(keyFile(target.keyDir, name))) {
      print(`${name}: NOT drained: ${keyFile(target.keyDir, name)} does not exist (leave it out with --keys if it was never made)`);
      complete = false;
      continue;
    }
    const key = loadLaunchKey(target.keyDir, name);
    keys.push({ name, key, address: addressOf(key) });
  }
  const refusal = returnRefusal(options.returnTo, keys, Object.values(record.contracts));
  if (refusal !== null) throw new Error(refusal);

  const chainId = await client.getChainId();
  if (chainId !== ADIRI.chainId) throw new Error(`the RPC reports chain ${chainId}, the Adiri preset is ${ADIRI.chainId}. Nothing was sent.`);
  const readers: ChainReader[] = record.tables.map((t) => ({ client, deployment: deploymentOf(record, t.id) }));
  const states = new Map<KeyName, KeyState>();
  for (const key of keys) states.set(key.name, await readKey(client, readers, key.address));

  const botTables = new Set<number>();
  for (const [name, state] of states) if (name.startsWith("bot-")) for (const seat of state.seats) botTables.add(seat.table);
  if (keys.some((k) => k.name.startsWith("bot-"))) for (const t of record.tables) if ((t.config.houseBots ?? 0) > 0) botTables.add(t.id);
  const inPlay = handRefusal(await handsAtBotTables(client, record, botTables));
  if (inPlay !== null) throw new Error(inPlay);

  const [block, tip] = await Promise.all([client.getBlock(), client.estimateMaxPriorityFeePerGas()]);
  const { maxFeePerGas } = capFees(block.baseFeePerGas ?? null, tip);
  const plans = new Map<KeyName, KeyPlan>();
  for (const key of keys) {
    const state = states.get(key.name) as KeyState;
    const plan = planKey(state, maxFeePerGas);
    plans.set(key.name, plan);
    print(planLine(key.name, key.address, state, plan, targetArgs));
    complete &&= plan.kind === "drain" || plan.kind === "nothing";
  }
  if (options.dryRun) {
    print("Dry run: nothing was sent.");
    return complete;
  }

  const tables: TableInfo[] = readers.map((reader) => {
    const c = reader.deployment.config;
    const houseBots = record.tables.find((t) => t.id === reader.deployment.table)?.config.houseBots ?? 0;
    return { id: reader.deployment.table, maxSeats: c.maxSeats, smallBlind: c.smallBlind, bigBlind: c.bigBlind, minBuyIn: c.minBuyIn, maxBuyIn: c.maxBuyIn, houseBots, startBots: startBotsOf(houseBots), reader };
  });
  const before = await client.getBalance({ address: options.returnTo });
  for (const key of keys) {
    if (plans.get(key.name)?.kind !== "drain") continue;
    complete = (await drainOne(target, key, tables, options.returnTo, print)) && complete;
  }
  const after = await client.getBalance({ address: options.returnTo, blockNumber: await client.getBlockNumber({ cacheTime: 0 }) });
  print(`${options.returnTo} received ${formatEther(after - before)} test TEL${complete ? "" : "; not every key was drained, see above"}`);
  return complete;
}
