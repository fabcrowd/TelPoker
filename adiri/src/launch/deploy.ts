import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, type Address } from "viem";
import { ADIRI } from "../network.js";
import { loadAllArtifacts } from "../table/artifacts.js";
import { auditHead } from "../table/auditFetch.js";
import { makeActor, RunLog, send, type Actor, type Call } from "../table/chain.js";
import { GAS } from "../table/config.js";
import { createTable, deployContract, STAFF_FLAG } from "../table/deploy.js";
import { DEPLOYMENT_REVISION } from "../table/deployFile.js";
import { addressOf } from "../table/keys.js";
import { configHash, operatorNeedWei, recordedTable, tableInput, type LaunchConfig } from "./config.js";
import { identityProblems, readIdentity } from "./identity.js";
import { LAUNCH_ROLES, loadLaunchKey, type LaunchAddresses } from "./keys.js";
import type { LaunchTarget } from "./paths.js";
import { assertNotDeployed, writeRecord, type LaunchRecord } from "./record.js";

export type Print = (line: string) => void;

export const balanceOf = (actor: Actor, address: Address = actor.signer.address): Promise<bigint> =>
  actor.signer.guard(() => actor.signer.publicClient.getBalance({ address }));

export const transfer = (to: Address, value: bigint): Call => ({ kind: "fund", to, abi: [], functionName: "", args: [], gas: GAS.transfer, value });

/** The addresses of the four launch keys. Two roles with one key are refused. */
export function launchAddresses(keyDir: string): LaunchAddresses {
  const addresses = Object.fromEntries(LAUNCH_ROLES.map((role) => [role, addressOf(loadLaunchKey(keyDir, role))])) as LaunchAddresses;
  if (new Set(Object.values(addresses)).size !== LAUNCH_ROLES.length) throw new Error("the launch keys must be four different keys");
  return addresses;
}

/** Pure: null when the operator can pay for the launch, else what is missing and where to send it. */
export function shortfallMessage(operator: Address, balanceWei: bigint, needWei: bigint): string | null {
  if (balanceWei >= needWei) return null;
  return `The operator ${operator} holds ${formatEther(balanceWei)} test TEL and the deployment needs ${formatEther(needWei)}: send it ${formatEther(needWei - balanceWei)} more (from the faucet, or with npm run launch:fund-operator). Nothing was sent.`;
}

/**
 * Preflight, then the whole deployment, then a read-back of the final state. The record is written only when the chain
 * equals it. A deployment that stops half way leaves a file with the hashes it had sent.
 */
export async function deployLaunch(target: LaunchTarget, config: LaunchConfig, again: boolean, print: Print): Promise<LaunchRecord> {
  assertNotDeployed(target, again);
  const roles = launchAddresses(target.keyDir);
  // makeActor reads eth_chainId and refuses to sign for any chain but the Adiri preset's.
  const operator = await makeActor("operator", loadLaunchKey(target.keyDir, "operator"), target.mode);
  const compliance = await makeActor("compliance", loadLaunchKey(target.keyDir, "compliance"), target.mode);
  const need = operatorNeedWei(config);
  const balance = await balanceOf(operator);
  print(`Preflight: chain ${ADIRI.chainId}, ${config.tables.length} table(s), config ${configHash(config)}`);
  print(`Preflight: the operator ${roles.operator} holds ${formatEther(balance)} test TEL, the deployment needs ${formatEther(need)}`);
  const short = shortfallMessage(roles.operator, balance, need);
  if (short !== null) throw new Error(short);
  if ((await operator.signer.guard(() => operator.signer.publicClient.getTransactionCount({ address: roles.relayer }))) !== 0) {
    throw new Error(`the relayer ${roles.relayer} has already sent transactions; a launch needs a fresh relayer key`);
  }

  const log = new RunLog();
  try {
    const record = await sendDeployment({ target, config, roles, operator, compliance, log, print });
    for (const file of writeRecord(target, record)) print(`Record written: ${file}`);
    return record;
  } catch (error) {
    if (log.txs.length > 0) print(`Hashes of the unfinished deployment: ${writeUnfinished(target, log)}`);
    throw error;
  }
}

interface Parts {
  target: LaunchTarget;
  config: LaunchConfig;
  roles: LaunchAddresses;
  operator: Actor;
  compliance: Actor;
  log: RunLog;
  print: Print;
}

async function sendDeployment({ target, config, roles, operator, compliance, log, print }: Parts): Promise<LaunchRecord> {
  const abis = loadAllArtifacts();
  const { funding } = config;
  // The signer first: it needs gas before it can flag anyone.
  await send(operator, log, transfer(roles.compliance, funding.complianceGasWei));
  const registry = await deployContract(operator, log, "ComplianceRegistry", [roles.compliance], GAS.deployRegistry);
  print(`ComplianceRegistry ${registry.address}`);
  const vault = await deployContract(operator, log, "PlayerVault", [roles.operator, registry.address], GAS.deployVault);
  print(`PlayerVault ${vault.address}`);
  const ledger = await deployContract(operator, log, "HandLedger", [roles.operator, vault.address, roles.treasury], GAS.deployLedger);
  print(`HandLedger ${ledger.address}`);
  // Staff is flagged before the vault can take a deposit (it refuses every deposit until setTableVault).
  for (const role of LAUNCH_ROLES) {
    await send(compliance, log, { kind: "setFlags", to: registry.address, abi: abis.ComplianceRegistry.abi, functionName: "setFlags", args: [roles[role], STAFF_FLAG], gas: GAS.setFlags });
  }
  print("Operator, compliance signer, relayer and treasury are flagged as staff");
  const tables: LaunchRecord["tables"] = [];
  for (const table of config.tables) {
    const id = await createTable(operator, log, ledger.address, tableInput(table, roles.relayer));
    tables.push({ id, config: recordedTable(table) });
    print(`Table ${id} created`);
  }
  await send(operator, log, { kind: "setTableVault", to: vault.address, abi: abis.PlayerVault.abi, functionName: "setTableVault", args: [ledger.address], gas: GAS.setTableVault });
  await send(operator, log, transfer(roles.relayer, funding.relayerStartWei));
  print(`Relayer ${roles.relayer} funded with ${formatEther(funding.relayerStartWei)} test TEL`);

  const record: LaunchRecord = {
    network: "adiri", mode: target.mode, chainId: ADIRI.chainId, revision: DEPLOYMENT_REVISION, configHash: configHash(config), deployedAt: new Date().toISOString(),
    deploymentBlock: registry.receipt.blockNumber, contracts: { registry: registry.address, vault: vault.address, ledger: ledger.address }, roles, tables,
    transactions: log.txs.map((t) => ({ kind: t.kind, hash: t.record.hash as `0x${string}` })),
  };
  const client = operator.signer.publicClient;
  const head = await auditHead(client, roles.operator, log.txs.map((t) => BigInt(t.record.blockNumber)));
  const problems = identityProblems(record, await readIdentity(client, record, head));
  const relayerWei = await client.getBalance({ address: roles.relayer, blockNumber: head });
  if (relayerWei < funding.relayerStartWei) problems.push(`the relayer holds ${relayerWei} wei, expected at least ${funding.relayerStartWei}`);
  if (problems.length > 0) throw new Error(`the deployed state is not what was asked for:\n${problems.join("\n")}`);
  print(`Read back at block ${head}: roles, staff flags, table parameters and the relayer's balance are as asked (${log.txs.length} transactions, all successful)`);
  return record;
}

function writeUnfinished(target: LaunchTarget, log: RunLog): string {
  const file = join(target.resultsDir, `unfinished.${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  mkdirSync(target.resultsDir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(log.txs.map((t) => ({ kind: t.kind, ...t.record })), null, 2)}\n`);
  return file;
}
