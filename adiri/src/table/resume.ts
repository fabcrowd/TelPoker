import { formatEther, type Address, type Hex } from "viem";
import { loadTestKey } from "../key.js";
import type { Mode } from "../mode.js";
import { loadAllArtifacts } from "./artifacts.js";
import { makeActor, send, RunLog, type Actor } from "./chain.js";
import { OPERATOR_RESERVE_WEI, PLAYER_FUNDING_WEI, RELAYER_FUNDING_WEI, GAS } from "./config.js";
import type { Deployment } from "./deploy.js";
import { firstBlockWhere, loadCurrentDeploymentRecord } from "./deployFile.js";
import { preflight, waitForTestWallet, type FundingPlan } from "./fund.js";
import { addressOf, loadRunKeys, redactAll } from "./keys.js";
import type { PartialRun, PreparedChain } from "./session.js";
import { openHandId, seatedAt } from "./browser/chainView.js";

/** What the refusal decision looks at. */
export interface ResumeFacts {
  registryHasCode: boolean;
  vaultHasCode: boolean;
  ledgerHasCode: boolean;
  /** The run's relayer key is the table's relayer. */
  relayerMatches: boolean;
  openHand: bigint;
  /** Labels of the run keys that hold a seat. */
  seatedKeys: readonly string[];
}

/** Pure: why this deployment cannot be reopened; empty when it can. */
export function resumeRefusals(facts: ResumeFacts): string[] {
  const reasons: string[] = [];
  const missing = [facts.registryHasCode ? null : "ComplianceRegistry", facts.vaultHasCode ? null : "PlayerVault", facts.ledgerHasCode ? null : "HandLedger"].filter((n) => n !== null);
  if (missing.length > 0) reasons.push(`the recorded ${missing.join(", ")} contract${missing.length > 1 ? "s have" : " has"} no code on this chain: the record is for another chain or mode`);
  if (!facts.relayerMatches) reasons.push("the run's relayer key is not the table's relayer: this is not the run's deployment");
  if (facts.openHand !== 0n) reasons.push(`hand ${facts.openHand} is open on the table: rescue or wait for it to end first`);
  if (facts.seatedKeys.length > 0) reasons.push(`${facts.seatedKeys.join(", ")} still hold a seat at the table: rescue the run first`);
  return reasons;
}

/** Pure: how much each wallet must receive to reach the usual amount, given what it holds. Nothing for a wallet that holds enough. */
export function topUpAmounts(balances: { relayer: bigint; players: readonly bigint[] }): { relayer: bigint; players: bigint[] } {
  const need = (target: bigint, have: bigint): bigint => (have >= target ? 0n : target - have);
  return { relayer: need(RELAYER_FUNDING_WEI, balances.relayer), players: balances.players.map((b) => need(PLAYER_FUNDING_WEI, b)) };
}

/** Pure: how much a wallet still has to deposit so that its lobby balance reaches the target; an existing balance counts. */
export function depositShortfall(lobbyWei: bigint, targetWei: bigint): bigint {
  return lobbyWei >= targetWei ? 0n : targetWei - lobbyWei;
}

/** Pure: the wallets whose lobby balance is worth a withdraw, in the order given. */
export function withdrawPlan<T extends { lobbyWei: bigint }>(lobbies: readonly T[]): T[] {
  return lobbies.filter((l) => l.lobbyWei > 0n);
}

/**
 * The failure path of a session: each bot withdraws its whole lobby balance to its own wallet, so the sweep-back that
 * follows can return it. A refused or failed withdraw is printed and does not stop the others.
 */
export async function withdrawBotLobbies(
  actors: readonly Actor[],
  deployment: Deployment,
  log: RunLog,
  print: (line: string) => void,
  secrets: readonly Hex[] = [],
): Promise<bigint> {
  const client = (actors[0] as Actor).signer.publicClient;
  const abi = loadAllArtifacts().PlayerVault.abi;
  const lobbies = await Promise.all(
    actors.map(async (a) => ({
      actor: a,
      label: a.name,
      lobbyWei: (await client.readContract({ address: deployment.vault, abi, functionName: "lobbyBalance", args: [a.signer.address] })) as bigint,
    })),
  );
  let total = 0n;
  for (const l of withdrawPlan(lobbies)) {
    try {
      await send(l.actor, log, { kind: "withdraw", to: deployment.vault, abi, functionName: "withdraw", args: [l.lobbyWei], gas: GAS.withdraw });
      total += l.lobbyWei;
      print(`${l.label}: withdrew its ${formatEther(l.lobbyWei)} test TEL lobby balance before the sweep-back`);
    } catch (error) {
      print(`${l.label}: withdraw of its lobby balance failed: ${redactAll((error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "error", secrets)}`);
    }
  }
  return total;
}

export interface ResumeOptions {
  mode: Mode;
  runId: string;
  playerCount: number;
  waitForFundsMs: number | undefined;
  print: (line: string) => void;
}

/**
 * The part of a fresh run that comes before the table opens, without the deployment: refuses when the run cannot be
 * reopened, tops up the relayer and the bots from the test wallet, and returns what a fresh run's setup returns.
 */
export async function prepareResume(opts: ResumeOptions, partial: PartialRun): Promise<PreparedChain & { relayerNonceAtStart: number }> {
  const { mode, runId, print } = opts;
  const log = new RunLog();
  partial.log = log;
  const keys = loadRunKeys(runId);
  partial.keys = keys;
  const record = loadCurrentDeploymentRecord(runId, mode);
  const operator = await makeActor("operator", loadTestKey(), mode);
  const client = operator.signer.publicClient;
  const artifacts = loadAllArtifacts();
  const [registryCode, vaultCode, ledgerCode] = await Promise.all([record.registry, record.vault, record.ledger].map((address) => client.getCode({ address })));
  const hasCode = (code: string | undefined): boolean => code !== undefined && code !== "0x";
  const treasuryAddress = addressOf(keys.treasury);
  const relayerAddress = addressOf(keys.relayer);
  const players = keys.players.slice(0, opts.playerCount);
  if (players.length < opts.playerCount) throw new Error(`run ${runId} has ${keys.players.length} player keys, the table needs ${opts.playerCount}`);
  const playerAddresses = players.map((p) => addressOf(p.wallet));
  const config = hasCode(ledgerCode)
    ? ((await client.readContract({ address: record.ledger, abi: artifacts.HandLedger.abi, functionName: "tableConfig", args: [record.table] })) as Deployment["config"])
    : undefined;
  const reader = { client, deployment: { ...record, config } as unknown as Deployment };
  const hasTable = hasCode(ledgerCode);
  const seated: string[] = [];
  if (hasTable) for (const [i, a] of playerAddresses.entries()) if ((await seatedAt(reader, a)).seated) seated.push(`player${i}`);
  const refusals = resumeRefusals({
    registryHasCode: hasCode(registryCode), vaultHasCode: hasCode(vaultCode), ledgerHasCode: hasTable,
    relayerMatches: config !== undefined && String(config.relayer).toLowerCase() === relayerAddress.toLowerCase(),
    openHand: hasTable ? await openHandId(reader) : 0n, seatedKeys: seated,
  });
  if (refusals.length > 0 || config === undefined) throw new Error(`run ${runId} cannot be resumed on ${mode}:\n${refusals.join("\n")}`);

  const relayer = await makeActor("relayer", keys.relayer, mode);
  const wallets = await Promise.all(players.map((p, i) => makeActor(`player${i}`, p.wallet, mode)));
  const balances = {
    relayer: await client.getBalance({ address: relayerAddress }),
    players: await Promise.all(playerAddresses.map((address) => client.getBalance({ address }))),
  };
  const topUp = topUpAmounts(balances);
  const totalTopUp = topUp.relayer + topUp.players.reduce((a, b) => a + b, 0n);
  const plan: FundingPlan = { playerCount: players.length, perPlayerWei: PLAYER_FUNDING_WEI, relayerWei: RELAYER_FUNDING_WEI, operatorReserveWei: OPERATOR_RESERVE_WEI, totalWei: totalTopUp + OPERATOR_RESERVE_WEI };
  print(`Resume: run ${runId}, ledger ${record.ledger}, vault ${record.vault}, table ${record.table}. Top-up needed ${formatEther(totalTopUp)} test TEL (the wallets were swept back).`);
  if (mode === "real" && opts.waitForFundsMs !== undefined) await waitForTestWallet(operator, plan, opts.waitForFundsMs, print);
  await preflight(operator, mode, plan, print);

  const before = { wallets: balances.players, treasury: await client.getBalance({ address: treasuryAddress }) };
  // The session's first block: everything at or after it belongs to this session. The earlier history is read from the deployment block.
  const startBlock = (await client.getBlockNumber()) + 1n;
  const relayerNonceAtStart = await client.getTransactionCount({ address: relayerAddress });
  const transfers = [{ to: relayerAddress, value: topUp.relayer }, ...playerAddresses.map((to, i) => ({ to, value: topUp.players[i] as bigint }))].filter((t) => t.value > 0n);
  for (const t of transfers) await send(operator, log, { kind: "fund", to: t.to as Address, abi: [], functionName: "", args: [], gas: GAS.transfer, value: t.value });
  const deploymentBlock = record.deploymentBlock ?? (await findDeploymentBlock(client, record.registry));
  const deployment: Deployment = {
    registry: record.registry, vault: record.vault, ledger: record.ledger, table: record.table, treasury: treasuryAddress, relayer: relayerAddress,
    operator: operator.signer.address, deploymentBlock, config, txHashes: [],
  };
  const prepared: PreparedChain = { keys, operator, relayer, wallets, plan, deployment, log, before, treasuryAddress, startBlock };
  return Object.assign(prepared, { relayerNonceAtStart });
}

interface BlockClient {
  getBlockNumber(): Promise<bigint>;
  getCode(args: { address: Address; blockNumber: bigint }): Promise<string | undefined>;
}

/**
 * For a record written before the deployment block was kept: the first block at which the registry has code, found by
 * binary search on eth_getCode. The result is trusted only when the registry has no code one block earlier. A node that
 * refuses old state, or code that was there before the found block, makes this throw: a later block would hide the
 * earlier history from the audit.
 */
export async function findDeploymentBlock(client: BlockClient, registry: Address): Promise<bigint> {
  const head = await client.getBlockNumber();
  const hasCode = async (blockNumber: bigint): Promise<boolean> => {
    const code = await client.getCode({ address: registry, blockNumber });
    return code !== undefined && code !== "0x";
  };
  let found: bigint | null;
  try {
    found = await firstBlockWhere(hasCode, 0n, head);
  } catch (error) {
    throw new Error(`cannot find the deployment block of ${registry}: the node cannot answer eth_getCode for old blocks (${(error instanceof Error ? error.message : String(error)).split("\n")[0]}); give the run a deployment record with its block`);
  }
  if (found === null) throw new Error(`no code at ${registry} on this chain`);
  if (found > 0n && (await hasCode(found - 1n).catch(() => true))) {
    throw new Error(`the registry ${registry} has code before block ${found}: the deployment block cannot be established`);
  }
  return found;
}
