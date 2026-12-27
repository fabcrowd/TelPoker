import { existsSync } from "node:fs";
import { Phase } from "@telcoinpoker/shared";
import { formatEther, type Abi, type Address, type PublicClient } from "viem";
import { loadAllArtifacts } from "../table/artifacts.js";
import { takeSnapshot } from "../table/auditFetch.js";
import { SPONSOR_REVISION } from "../table/deployFile.js";
import { addressOf } from "../table/keys.js";
import { botSlots, replacedTables, shownNumbers, type BotSlot } from "./config.js";
import { identityProblems, readerAt, readIdentity } from "./identity.js";
import { botKeyName, keyFile, LAUNCH_ROLES, loadLaunchKey, type KeyName, type LaunchRole } from "./keys.js";
import { deploymentOf, type LaunchRecord } from "./record.js";

export interface SeatStatus {
  seat: number;
  owner: Address;
  stack: bigint;
  leaving: boolean;
}

export interface TableStatus {
  id: number;
  seats: SeatStatus[];
  openHand: bigint;
  /** Null when no hand is open. */
  phase: number | null;
  committed: bigint;
  /** Hand fees the open hand holds until it is settled or voided. */
  heldFees: bigint;
  unswept: bigint;
  unclaimedFees: bigint;
}

export interface LaunchStatus {
  block: bigint;
  paused: boolean;
  balances: Record<LaunchRole, bigint>;
  ledgerBalance: bigint;
  vaultBalance: bigint;
  /** Every owner that ever deposited, with its lobby balance now. */
  lobbies: { owner: Address; lobby: bigint }[];
  tables: TableStatus[];
  /** Where the chain differs from the deployment record. */
  identity: string[];
  /** Absent when the helper wallets were not asked for. A null address: the key folder has no such key. */
  faucet?: { address: Address | null; balance: bigint };
  /** The vault's `sponsor()`; the zero address when none is set, null when this revision's vault has no sponsor. */
  sponsor?: Address | null;
  bots?: (BotSlot & { address: Address | null; balance: bigint; lobby: bigint })[];
}

/** The faucet's and the house bots' addresses: not in the record, because they hold no role in the contracts. */
export interface HelperWallets {
  faucet: Address | null;
  bots: (BotSlot & { address: Address | null })[];
}

/** The addresses of the helper keys in the key folder, for the bots of the record's tables. */
export function helperWallets(keyDir: string, record: Pick<LaunchRecord, "tables">): HelperWallets {
  const address = (name: KeyName): Address | null => (existsSync(keyFile(keyDir, name)) ? addressOf(loadLaunchKey(keyDir, name)) : null);
  return { faucet: address("faucet"), bots: botSlots(record.tables).map((slot) => ({ ...slot, address: address(botKeyName(slot.bot)) })) };
}

const NO_OWNER = /^0x0{40}$/i;
const LOG_CHUNK_BLOCKS = 2_000n;
const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);

/** Only a depositor can hold a lobby balance (a buy-in needs one first, and an exit goes back to its owner). */
async function depositors(client: PublicClient, record: LaunchRecord, toBlock: bigint): Promise<Address[]> {
  const abi = loadAllArtifacts().PlayerVault.abi as Abi;
  const owners = new Map<string, Address>();
  for (let fromBlock = record.deploymentBlock; fromBlock <= toBlock; fromBlock += LOG_CHUNK_BLOCKS) {
    const last = fromBlock + LOG_CHUNK_BLOCKS - 1n;
    const logs = (await client.getContractEvents({ address: record.contracts.vault, abi, eventName: "Deposited", fromBlock, toBlock: last < toBlock ? last : toBlock })) as unknown as { args: { owner: Address } }[];
    for (const { args } of logs) owners.set(args.owner.toLowerCase(), args.owner);
  }
  return [...owners.values()];
}

/** Reads everything at one block. Sends nothing and needs no key. */
export async function readStatus(client: PublicClient, record: LaunchRecord, atBlock?: bigint, wallets?: HelperWallets): Promise<LaunchStatus> {
  const block = atBlock ?? (await client.getBlockNumber({ cacheTime: 0 }));
  const read = readerAt(client, record.contracts, block);
  const owners = await depositors(client, record, block);
  const tables: TableStatus[] = [];
  let shared = { ledgerBalance: 0n, vaultBalance: 0n, lobby: [] as bigint[] };
  for (const { id } of record.tables) {
    const deployment = deploymentOf(record, id);
    // The lobby balances belong to the vault, not to a table: one read is enough.
    const snap = await takeSnapshot(client, deployment, tables.length === 0 ? owners : [], "status", block);
    if (tables.length === 0) shared = snap;
    const openHand = (await read("HandLedger", "openHandOf", [id])) as bigint;
    const view = openHand === 0n ? null : ((await read("HandLedger", "handView", [openHand])) as readonly unknown[]);
    const fee = openHand === 0n ? 0n : ((await read("HandLedger", "handFeeOf", [openHand])) as bigint);
    const seats = (await Promise.all(Array.from({ length: deployment.config.maxSeats }, (_, seat) => read("HandLedger", "seatOf", [id, seat])))) as (readonly [Address, bigint, boolean])[];
    tables.push({
      id, openHand, phase: view === null ? null : Number(view[0]), committed: snap.committed,
      heldFees: fee * BigInt((view?.[5] as readonly bigint[] | undefined)?.length ?? 0),
      unswept: snap.unswept, unclaimedFees: snap.unclaimedFees,
      seats: seats.map(([owner, stack, leaving], seat) => ({ seat, owner, stack, leaving })).filter((s) => !NO_OWNER.test(s.owner)),
    });
  }
  const balances = Object.fromEntries(await Promise.all(LAUNCH_ROLES.map(async (role) => [role, await client.getBalance({ address: record.roles[role], blockNumber: block })]))) as Record<LaunchRole, bigint>;
  const held = async (address: Address | null): Promise<bigint> => (address === null ? 0n : client.getBalance({ address, blockNumber: block }));
  const helpers = wallets === undefined ? {} : {
    faucet: { address: wallets.faucet, balance: await held(wallets.faucet) },
    bots: await Promise.all(wallets.bots.map(async (b) => ({
      ...b, balance: await held(b.address), lobby: b.address === null ? 0n : ((await read("PlayerVault", "lobbyBalance", [b.address])) as bigint),
    }))),
  };
  const sponsor = record.revision >= SPONSOR_REVISION ? ((await read("PlayerVault", "sponsor")) as Address) : null;
  return {
    ...helpers,
    sponsor,
    block, paused: (await read("PlayerVault", "paused")) as boolean, balances, ledgerBalance: shared.ledgerBalance, vaultBalance: shared.vaultBalance,
    lobbies: owners.map((owner, i) => ({ owner, lobby: shared.lobby[i] as bigint })), tables, identity: identityProblems(record, await readIdentity(client, record, block)),
  };
}

/** Pure: what HandLedger must hold: every stack, committed chip, unswept rake, held hand fee and unclaimed hand fee (PLAN 3.1). */
export const ledgerOwes = (s: Pick<LaunchStatus, "tables">): bigint =>
  sum(s.tables.map((t) => sum(t.seats.map((x) => x.stack)) + t.committed + t.unswept + t.heldFees + t.unclaimedFees));

/** Pure: the broken money invariants, and every difference from the deployment record. */
export function statusProblems(s: LaunchStatus): string[] {
  const problems = [...s.identity];
  const check = (name: string, held: bigint, owed: bigint, parts: string): void => {
    if (held !== owed) problems.push(`${name} holds ${held} wei, ${parts} are ${owed} wei (${held < owed ? `${owed - held} wei are MISSING` : `${held - owed} wei more than it owes; TEL can be forced into a contract, no player is short`})`);
  };
  check("HandLedger", s.ledgerBalance, ledgerOwes(s), "stacks, committed chips, unswept rake and hand fees");
  check("PlayerVault", s.vaultBalance, sum(s.lobbies.map((l) => l.lobby)), "the lobby balances");
  return problems;
}

/** Pure: the relayer needs TEL soon. */
export const relayerLow = (s: Pick<LaunchStatus, "balances">, lowWei: bigint): boolean => s.balances.relayer < lowWei;

const phaseName = (phase: number): string => Object.entries(Phase).find(([, value]) => Number(value) === phase)?.[0] ?? `phase ${phase}`;

function helperLines(s: Pick<LaunchStatus, "faucet" | "bots">, numbers: ReadonlyMap<number, number>): string[] {
  const at = (id: number): string => (numbers.has(id) ? `${numbers.get(id)}, id ${id}` : String(id));
  const faucet = s.faucet === undefined ? [] : [s.faucet.address === null ? "  faucet     has no key in the key folder (npm run launch:keygen adds it)" : `  faucet     ${s.faucet.address} holds ${formatEther(s.faucet.balance)} TEL`];
  const bots = (s.bots ?? []).map((b) => (b.address === null
    ? `  bot-${b.bot} (table ${at(b.tableId)}) has no key in the key folder (npm run launch:keygen adds it)`
    : `  bot-${b.bot} (table ${at(b.tableId)}) ${b.address} holds ${formatEther(b.balance)} TEL in its wallet and ${formatEther(b.lobby)} TEL in the lobby`));
  return [...faucet, ...bots];
}

/** Who may pay a claim into a lobby balance, and whether that is the faucet. */
function sponsorLines(s: Pick<LaunchStatus, "sponsor" | "faucet">): string[] {
  const { sponsor } = s;
  if (sponsor === undefined) return [];
  if (sponsor === null) return ["  sponsor    none: this contract revision has no sponsored claim (docs/LAUNCH.md section 9a)"];
  if (NO_OWNER.test(sponsor)) return ["  sponsor    not set, so a claim pays the wallet only: npm run launch:sponsor"];
  const faucet = s.faucet?.address ?? null;
  if (faucet === null) return [`  sponsor    ${sponsor} (the key folder has no faucet key to compare it with)`];
  if (faucet.toLowerCase() === sponsor.toLowerCase()) return [`  sponsor    ${sponsor} is the faucet's address`];
  return [`  sponsor    ${sponsor} is NOT the faucet's address ${faucet}: npm run launch:sponsor`];
}

/** Pure: the report of `launch:status`. */
export function statusLines(record: LaunchRecord, s: LaunchStatus, relayerLowWei: bigint, closed: ReadonlySet<number> = new Set()): string[] {
  const numbers = shownNumbers(record.tables);
  const replaced = replacedTables(record.tables);
  const name = (id: number): string => (numbers.has(id) ? `${numbers.get(id)} (id ${id})` : String(id));
  const words = (id: number, kind: string | undefined): string => `${closed.has(id) || replaced.has(id) ? "closed, " : ""}${kind === undefined ? "" : `${kind}, `}`;
  const problems = statusProblems(s);
  return [
    `Launch of ${record.deployedAt} (${record.mode}) at block ${s.block}: money-in is ${s.paused ? "PAUSED" : "open"}`,
    `  ComplianceRegistry ${record.contracts.registry}`,
    `  PlayerVault        ${record.contracts.vault} holds ${formatEther(s.vaultBalance)} TEL for ${s.lobbies.filter((l) => l.lobby > 0n).length} owner(s)`,
    `  HandLedger         ${record.contracts.ledger} holds ${formatEther(s.ledgerBalance)} TEL`,
    ...LAUNCH_ROLES.map((role) => `  ${role.padEnd(10)} ${record.roles[role]} holds ${formatEther(s.balances[role])} TEL${role === "relayer" && relayerLow(s, relayerLowWei) ? ` LOW (mark ${formatEther(relayerLowWei)}): npm run launch:fund-relayer` : ""}`),
    ...helperLines(s, numbers),
    ...sponsorLines(s),
    ...s.tables.flatMap((t) => {
      const c = record.tables.find((r) => r.id === t.id)?.config;
      return [
        ...(c === undefined ? [] : [`Table ${name(t.id)}: ${words(t.id, c.kind)}blinds ${formatEther(c.smallBlindWei)}/${formatEther(c.bigBlindWei)}, buy-in ${formatEther(c.minBuyInWei)} to ${formatEther(c.maxBuyInWei)}, ${c.maxSeats} seats, rake ${c.rakeBps} bps capped at ${formatEther(c.rakeCapWei)}, hand fee ${formatEther(c.handFeeWei)}, timeouts ${c.actTimeoutSeconds}/${c.seedTimeoutSeconds}/${c.settleTimeoutSeconds} s (act/seed/settle), ${c.houseBots ?? 0} house bot(s)`]),
        `  ${t.phase === null ? "no hand is open" : `hand ${t.openHand} is open, phase ${phaseName(t.phase)}, ${formatEther(t.committed)} TEL committed`}; unswept rake ${formatEther(t.unswept)}, unclaimed hand fees ${formatEther(t.unclaimedFees)}`,
        ...(t.seats.length === 0 ? ["  every seat is empty"] : t.seats.map((x) => `  seat ${x.seat}: ${x.owner} with ${formatEther(x.stack)} TEL${x.leaving ? ", leaving" : ""}`)),
      ];
    }),
    ...(problems.length === 0 ? ["Checks: roles and table parameters match the record; both contracts hold exactly what they owe"] : [`Checks: ${problems.length} PROBLEM(S)`, ...problems.map((p) => `  ${p}`)]),
  ];
}
