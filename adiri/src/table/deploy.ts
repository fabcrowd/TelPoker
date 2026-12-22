import { encodeDeployData, parseEventLogs, type Abi, type Address, type Hex } from "viem";
import type { Confirmed } from "../rig.js";
import { loadAllArtifacts, type ContractName } from "./artifacts.js";
import { send, sendBatch, type Actor, type Call, type RunLog } from "./chain.js";
import { GAS } from "./config.js";

/** The staff bit of ComplianceRegistry (STAFF = 4): refused by the money-in check. */
export const STAFF_FLAG = 4;

export interface TableConfigInput {
  smallBlind: bigint;
  bigBlind: bigint;
  minBuyIn: bigint;
  maxBuyIn: bigint;
  maxSeats: number;
  rakeBps: number;
  rakeCap: bigint;
  actTimeout: number;
  seedTimeout: number;
  settleTimeout: number;
  relayer: Address;
  /** Per-hand fee in wei, at most the big blind (the last field of the contract's TableConfig). */
  handFee: bigint;
}

export interface Deployment {
  registry: Address;
  vault: Address;
  ledger: Address;
  treasury: Address;
  relayer: Address;
  operator: Address;
  table: number;
  /** Block of the first deployment: every log of the run is at or after it. */
  deploymentBlock: bigint;
  config: TableConfigInput;
  txHashes: Hex[];
}

export async function deployContract(operator: Actor, log: RunLog, name: ContractName, args: readonly unknown[], gas: bigint): Promise<Confirmed & { address: Address }> {
  const artifact = loadAllArtifacts()[name];
  const data = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode, args });
  await operator.rig.refreshFees();
  const confirmed = await operator.rig.confirm(await operator.rig.send({ data, gas }));
  log.add(`deploy${name}`, operator, confirmed);
  const address = confirmed.receipt.contractAddress;
  if (confirmed.receipt.status !== "success" || address === null || address === undefined) {
    throw new Error(`deployment of ${name} failed: ${confirmed.hash}`);
  }
  return { ...confirmed, address };
}

/** From the operator: creates one table and returns its id, read from the TableCreated event. */
export async function createTable(operator: Actor, log: RunLog, ledger: Address, config: TableConfigInput): Promise<number> {
  const { abi } = loadAllArtifacts().HandLedger;
  const created = await send(operator, log, { kind: "createTable", to: ledger, abi, functionName: "createTable", args: [config], gas: GAS.createTable });
  const events = parseEventLogs({ abi: abi as Abi, logs: created.receipt.logs, eventName: "TableCreated" });
  const table = Number((events[0]?.args as { table?: number } | undefined)?.table);
  if (!Number.isInteger(table) || table < 1) throw new Error("createTable emitted no TableCreated event");
  return table;
}

/**
 * From the operator (the test wallet, also the compliance signer): deploy the three contracts, set the table contract
 * once, flag operator, relayer and treasury as staff, and create the table.
 */
export async function deploySlice(operator: Actor, log: RunLog, relayer: Address, treasury: Address, config: Omit<TableConfigInput, "relayer">): Promise<Deployment> {
  const artifacts = loadAllArtifacts();
  const firstTx = log.txs.length;
  const registry = await deployContract(operator, log, "ComplianceRegistry", [operator.signer.address], GAS.deployRegistry);
  const vault = await deployContract(operator, log, "PlayerVault", [operator.signer.address, registry.address], GAS.deployVault);
  const ledger = await deployContract(operator, log, "HandLedger", [operator.signer.address, vault.address, treasury], GAS.deployLedger);
  const full: TableConfigInput = { ...config, relayer };

  const setup: Call[] = [
    { kind: "setTableVault", to: vault.address, abi: artifacts.PlayerVault.abi, functionName: "setTableVault", args: [ledger.address], gas: GAS.setTableVault },
    ...[operator.signer.address, relayer, treasury].map((who) => ({
      kind: "setFlags",
      to: registry.address,
      abi: artifacts.ComplianceRegistry.abi,
      functionName: "setFlags",
      args: [who, STAFF_FLAG],
      gas: GAS.setFlags,
    })),
  ];
  await sendBatch(operator, log, setup);
  const table = await createTable(operator, log, ledger.address, full);
  return {
    registry: registry.address,
    vault: vault.address,
    ledger: ledger.address,
    treasury,
    relayer,
    operator: operator.signer.address,
    table,
    deploymentBlock: registry.receipt.blockNumber,
    config: full,
    txHashes: log.txs.slice(firstTx).map((t) => t.record.hash as Hex),
  };
}
