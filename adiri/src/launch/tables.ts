import { isDeepStrictEqual } from "node:util";
import type { Hex } from "viem";
import { createReadClient } from "../client.js";
import { makeActor, RunLog, transportFor } from "../table/chain.js";
import { createTable } from "../table/deploy.js";
import { configHash, recordedTable, tableInput, type LaunchConfig, type LaunchTable } from "./config.js";
import type { Print } from "./deploy.js";
import { identityProblems, readIdentity, type OnChainIdentity } from "./identity.js";
import { loadRecordedKey } from "./keys.js";
import type { LaunchTarget } from "./paths.js";
import { assertCurrentRevision, loadRecord, updateRecord, type LaunchRecord } from "./record.js";

// Tables added to a deployment that is already live: the config's tables beyond the record's, in order.

export interface TableStep {
  /** "record": the table is on the chain already (a run stopped before it wrote it down), so nothing is sent for it. */
  kind: "create" | "record";
  id: number;
  table: LaunchTable;
}

const numbered = (config: LaunchConfig): LaunchRecord["tables"] => config.tables.map((table, i) => ({ id: i + 1, config: recordedTable(table) }));

/**
 * Pure: what is left to do. `chain` is read for every table id of the config. Throws when the record, the config and the
 * chain do not agree on the tables that exist, so that nothing is ever created beside a table nobody can account for.
 */
export function planAddTables(record: LaunchRecord, config: LaunchConfig, chain: OnChainIdentity): TableStep[] {
  const known = record.tables.length;
  if (config.tables.length < known) throw new Error(`the launch config has fewer tables (${config.tables.length}) than the record (${known}); a table cannot be removed`);
  const wanted = numbered(config);
  record.tables.forEach((t, i) => {
    if (!isDeepStrictEqual({ id: t.id, config: recordedTable(t.config) }, wanted[i])) throw new Error(`table ${t.id} of the launch config differs from the record; add new tables after the existing ones and leave those as they are`);
  });
  // Every table that is on the chain must be the config's table of that id.
  const onChain = wanted.slice(0, Math.max(known, chain.tableCount));
  const problems = identityProblems({ ...record, tables: onChain }, chain);
  if (problems.length > 0) throw new Error(`the chain does not match the record and the config; nothing was sent:\n${problems.join("\n")}`);
  return wanted.slice(known).map((t) => ({ kind: t.id <= chain.tableCount ? "record" : "create", id: t.id, table: t.config }));
}

/** Writes the record after every step, so a crash in the middle keeps each confirmed table. `create` returns the transaction's hash. */
export async function applyTableSteps(
  record: LaunchRecord, config: LaunchConfig, steps: readonly TableStep[], create: (step: TableStep) => Promise<Hex>, save: (record: LaunchRecord) => void,
): Promise<LaunchRecord> {
  let current = record;
  for (const step of steps) {
    const transactions = step.kind === "create" ? [...current.transactions, { kind: "createTable", hash: await create(step) }] : current.transactions;
    const tables = [...current.tables, { id: step.id, config: recordedTable(step.table) }];
    current = { ...current, tables, transactions, configHash: tables.length === config.tables.length ? configHash(config) : current.configHash };
    save(current);
  }
  return current;
}

const stepLine = (s: TableStep, relayer: string): string =>
  `  table ${s.id}: ${s.kind === "create" ? "create" : "already on the chain, write it into the record"} (${s.table.kind === "tournament" ? "tournament, " : ""}blinds ${s.table.smallBlindWei}/${s.table.bigBlindWei} wei, buy-in ${s.table.minBuyInWei} to ${s.table.maxBuyInWei} wei, ${s.table.maxSeats} seats, ${s.table.houseBots ?? 0} house bot(s), relayer ${relayer})`;

/** From the operator: creates the missing tables with the record's relayer. A dry run reads public chain data only and loads no key. */
export async function addTables(target: LaunchTarget, config: LaunchConfig, dryRun: boolean, print: Print): Promise<void> {
  const record = loadRecord(target);
  // An added table is one more for the server to play on.
  assertCurrentRevision(record);
  const client = createReadClient(target.mode, transportFor(target.mode));
  const block = await client.getBlockNumber({ cacheTime: 0 });
  const chain = await readIdentity(client, { ...record, tables: numbered(config) }, block);
  const steps = planAddTables(record, config, chain);
  if (steps.length === 0) return print(`All ${record.tables.length} table(s) of the launch config exist and are in the record. Nothing was sent.`);
  print(`${dryRun ? "Would add" : "Adding"} ${steps.length} table(s) to HandLedger ${record.contracts.ledger}, from the operator ${record.roles.operator}:`);
  for (const step of steps) print(stepLine(step, record.roles.relayer));
  if (dryRun) return print("Dry run: nothing was sent and nothing was written.");

  const operator = await makeActor("operator", loadRecordedKey(target.keyDir, "operator", record.roles.operator), target.mode);
  const { publicClient, address, guard } = operator.signer;
  const count = (blockTag: "pending" | "latest"): Promise<number> => guard(() => publicClient.getTransactionCount({ address, blockTag }));
  // A creation that is still waiting for its block would be sent a second time.
  if ((await count("pending")) > (await count("latest"))) throw new Error("the operator has transactions waiting for a block; try again when they are in. Nothing was sent.");
  const log = new RunLog();
  const create = async (step: TableStep): Promise<Hex> => {
    const id = await createTable(operator, log, record.contracts.ledger, tableInput(step.table, record.roles.relayer));
    const sent = log.txs.at(-1)?.record;
    const hash = sent?.hash as Hex;
    if (id !== step.id) throw new Error(`the chain created table ${id} where table ${step.id} was expected (${hash}); the record was not changed for it`);
    print(`Table ${id} created in block ${sent?.blockNumber} (${hash})`);
    return hash;
  };
  const updated = await applyTableSteps(record, config, steps, create, (r) => updateRecord(target, r));

  const sentAt = log.txs.at(-1)?.record.blockNumber;
  const head = sentAt === undefined ? block : BigInt(sentAt);
  const problems = identityProblems(updated, await readIdentity(publicClient, updated, head));
  if (problems.length > 0) throw new Error(`after adding the tables the chain differs from the record:\n${problems.join("\n")}`);
  print(`Record written: ${target.recordFile} (${updated.tables.length} tables, read back at block ${head})`);
}
