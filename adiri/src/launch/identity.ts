import { canChangeBlinds } from "@telcoinpoker/shared";
import type { Abi, Address, PublicClient } from "viem";
import { loadAllArtifacts, type ContractName } from "../table/artifacts.js";
import { STAFF_FLAG, type TableConfigInput } from "../table/deploy.js";
import { tableInput } from "./config.js";
import { LAUNCH_ROLES, type LaunchRole } from "./keys.js";
import type { LaunchRecord } from "./record.js";

/** The fixed part of a launch as the chain holds it: who holds which role, and the parameters of every table. */
export interface OnChainIdentity {
  complianceSigner: Address;
  vaultOperator: Address;
  vaultRegistry: Address;
  tableVault: Address;
  ledgerOperator: Address;
  ledgerVault: Address;
  ledgerTreasury: Address;
  tableCount: number;
  flags: Record<LaunchRole, number>;
  /** By table id, for every table of the record. */
  tables: Record<number, TableConfigInput>;
  /** By table id: how often the players' votes have doubled the blinds, as the contract says. */
  blindLevels: Record<number, number>;
}

type Contracts = Pick<LaunchRecord["contracts"], "registry" | "vault" | "ledger">;

/** Reads the launch's contracts at one block. */
export function readerAt(client: PublicClient, contracts: Contracts, blockNumber: bigint): (name: ContractName, functionName: string, args?: readonly unknown[]) => Promise<unknown> {
  const artifacts = loadAllArtifacts();
  const at: Record<ContractName, Address> = { ComplianceRegistry: contracts.registry, PlayerVault: contracts.vault, HandLedger: contracts.ledger };
  return (name, functionName, args = []) => client.readContract({ address: at[name], abi: artifacts[name].abi as Abi, functionName, args, blockNumber });
}

export async function readIdentity(client: PublicClient, record: Pick<LaunchRecord, "contracts" | "roles" | "tables">, blockNumber: bigint): Promise<OnChainIdentity> {
  const read = readerAt(client, record.contracts, blockNumber);
  const [complianceSigner, vaultOperator, vaultRegistry, tableVault, ledgerOperator, ledgerVault, ledgerTreasury] = (await Promise.all([
    read("ComplianceRegistry", "signer"), read("PlayerVault", "operator"), read("PlayerVault", "registry"), read("PlayerVault", "tableVault"),
    read("HandLedger", "operator"), read("HandLedger", "vault"), read("HandLedger", "treasury"),
  ])) as [Address, Address, Address, Address, Address, Address, Address];
  const flags = Object.fromEntries(await Promise.all(LAUNCH_ROLES.map(async (role) => [role, Number(await read("ComplianceRegistry", "flagsOf", [record.roles[role]]))]))) as Record<LaunchRole, number>;
  const tables = Object.fromEntries(await Promise.all(record.tables.map(async (t) => [t.id, (await read("HandLedger", "tableConfig", [t.id])) as TableConfigInput]))) as Record<number, TableConfigInput>;
  const changeable = canChangeBlinds(await client.getCode({ address: record.contracts.ledger, blockNumber }));
  const blindLevels = Object.fromEntries(await Promise.all(record.tables.map(async (t) => [t.id, changeable ? Number(await read("HandLedger", "blindLevelOf", [t.id])) : 0]))) as Record<number, number>;
  return { complianceSigner, vaultOperator, vaultRegistry, tableVault, ledgerOperator, ledgerVault, ledgerTreasury, tableCount: Number(await read("HandLedger", "tableCount")), flags, tables, blindLevels };
}

/** Pure: every way the chain differs from the record. Blinds that a vote doubled are no difference. An empty list means the deployment is what the record says. */
export function identityProblems(record: Pick<LaunchRecord, "contracts" | "roles" | "tables">, chain: OnChainIdentity): string[] {
  const { contracts, roles } = record;
  const problems: string[] = [];
  const same = (what: string, found: unknown, want: unknown): void => {
    if (String(found).toLowerCase() !== String(want).toLowerCase()) problems.push(`${what} is ${String(found)}, expected ${String(want)}`);
  };
  same("ComplianceRegistry.signer", chain.complianceSigner, roles.compliance);
  same("PlayerVault.operator", chain.vaultOperator, roles.operator);
  same("PlayerVault.registry", chain.vaultRegistry, contracts.registry);
  same("PlayerVault.tableVault", chain.tableVault, contracts.ledger);
  same("HandLedger.operator", chain.ledgerOperator, roles.operator);
  same("HandLedger.vault", chain.ledgerVault, contracts.vault);
  same("HandLedger.treasury", chain.ledgerTreasury, roles.treasury);
  same("HandLedger.tableCount", chain.tableCount, record.tables.length);
  for (const role of LAUNCH_ROLES) if ((chain.flags[role] & STAFF_FLAG) === 0) problems.push(`the ${role} address ${roles[role]} is not flagged as staff`);
  for (const t of record.tables) {
    const found = chain.tables[t.id];
    const want = tableInput(t.config, roles.relayer);
    const doubled = BigInt(chain.blindLevels[t.id] ?? 0);
    const now: TableConfigInput = { ...want, smallBlind: want.smallBlind << doubled, bigBlind: want.bigBlind << doubled };
    for (const key of Object.keys(want) as (keyof TableConfigInput)[]) same(`table ${t.id} ${key}`, found?.[key], now[key]);
  }
  return problems;
}
