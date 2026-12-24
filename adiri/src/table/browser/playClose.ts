import { formatTel } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { loadAllArtifacts } from "../artifacts.js";
import { fetchRunLogs } from "../auditFetch.js";
import { send, type Actor, type RunLog } from "../chain.js";
import { GAS } from "../config.js";
import { together } from "../together.js";
import { lobbyOf, openHandId, seatedAt, type ChainReader } from "./chainView.js";
import { leaveTable, withdrawAll } from "./onboard.js";
import type { Orchestrator } from "./orchestrator.js";
import { sleep } from "./player.js";
import { HAND_END_WAIT_MS, reminderLine, type OutsideSeat } from "./playOptions.js";
import { milestone, type RunEnv, type RunStats } from "./runTypes.js";

const same = (a: Address, b: Address): boolean => a.toLowerCase() === b.toLowerCase();
const REMINDER_EVERY_MS = 60_000;
const POLL_MS = 1_000;
const ledgerAbi = loadAllArtifacts().HandLedger.abi;
const vaultAbi = loadAllArtifacts().PlayerVault.abi;

/** Each owner once, in order, without the addresses in `known`. */
function newOwners(owners: readonly Address[], known: readonly Address[]): Address[] {
  const seen: Address[] = [];
  for (const owner of owners) {
    if (known.some((a) => same(a, owner)) || seen.some((a) => same(a, owner))) continue;
    seen.push(owner);
  }
  return seen;
}

/** Every owner that deposited into the vault and is not one of the run's own wallets or keys: found from the chain's logs only. */
export async function discoverOutsiders(reader: ChainReader, own: readonly Address[]): Promise<Address[]> {
  const logs = await fetchRunLogs(reader.client, reader.deployment);
  return newOwners(logs.filter((l) => l.name === "Deposited").map((l) => l.args.owner as Address), own);
}

/** The owners that deposited in these blocks and are not in `known`. One request, where discoverOutsiders reads the table's whole history. */
export async function outsidersSince(reader: ChainReader, known: readonly Address[], fromBlock: bigint, toBlock: bigint): Promise<Address[]> {
  const logs = (await reader.client.getContractEvents({ address: reader.deployment.vault, abi: vaultAbi, eventName: "Deposited", fromBlock, toBlock })) as unknown as { args: { owner: Address } }[];
  return newOwners(logs.map((l) => l.args.owner), known);
}

/** The seats at the table held by anyone but the bots, with each owner's lobby balance. */
export async function outsideSeats(reader: ChainReader, bots: readonly Address[]): Promise<OutsideSeat[]> {
  const { client, deployment } = reader;
  const found: OutsideSeat[] = [];
  for (let seat = 0; seat < deployment.config.maxSeats; seat++) {
    const [owner, stack, leaving] = (await client.readContract({ address: deployment.ledger, abi: ledgerAbi, functionName: "seatOf", args: [deployment.table, seat] })) as readonly [Address, bigint, boolean];
    if (/^0x0{40}$/i.test(owner) || bots.some((b) => same(b, owner))) continue;
    found.push({ seat, owner, stack, leaving, lobby: await lobbyOf(reader, owner) });
  }
  return found;
}

/** Real and fork alike: the bots click Leave table and the pages play on until every bot seat is paid. */
export async function botsLeave(env: RunEnv, stats: RunStats, orch: Orchestrator): Promise<void> {
  orch.resitter.enabled = false;
  await orch.resitter.settled();
  for (const p of env.players) if ((await seatedAt(env.reader, p.address)).seated) await leaveTable(p);
  await orch.run(async () => {
    const seated = await Promise.all(env.players.map((p) => seatedAt(env.reader, p.address)));
    return seated.every((s) => !s.seated);
  });
  orch.stopWatching();
  await orch.finish();
  await milestone(env, stats, "bots-left");
  await together(env.players.map((p) => withdrawAll(p, env.reader)));
  await milestone(env, stats, "after-withdraw");
}

/** Gives outside seats `graceMinutes` to leave and withdraw, with one reminder line per minute. Returns the seats still held. */
export async function graceForOutsiders(reader: ChainReader, bots: readonly Address[], graceMinutes: number, print: (line: string) => void): Promise<OutsideSeat[]> {
  const deadline = Date.now() + graceMinutes * 60_000;
  let nextReminder = 0;
  for (;;) {
    const seats = await outsideSeats(reader, bots);
    if (seats.length === 0 || Date.now() >= deadline) return seats;
    if (Date.now() >= nextReminder) {
      const minutesLeft = Math.max(1, Math.ceil((deadline - Date.now()) / 60_000));
      for (const s of seats) print(reminderLine(s, minutesLeft, (wei) => formatTel(wei, 4)));
      nextReminder = Date.now() + REMINDER_EVERY_MS;
    }
    await sleep(POLL_MS);
  }
}

/** True once no hand is open; the relayer cannot remove a seat in the open hand, so the server stays up until the hand ends. */
export async function waitForNoHand(reader: ChainReader, maxMs: number = HAND_END_WAIT_MS): Promise<boolean> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if ((await openHandId(reader)) === 0n) return true;
    await sleep(POLL_MS);
  }
  return false;
}

/** The open hand (0 when none) and the seats dealt into it. */
async function openHandSeats(reader: ChainReader): Promise<{ open: bigint; dealtIn: number[] }> {
  const open = await openHandId(reader);
  const meta = open === 0n ? undefined : ((await reader.client.readContract({ address: reader.deployment.ledger, abi: ledgerAbi, functionName: "handMeta", args: [open] })) as readonly unknown[]);
  return { open, dealtIn: ((meta?.[7] as readonly number[] | undefined) ?? []).map(Number) };
}

/** The seats removeSeat accepts. A seat dealt into a hand that is still open is printed and left to the rescue tool. */
export async function seatsOutOfHand(reader: ChainReader, seats: readonly OutsideSeat[], runId: string, print: (line: string) => void): Promise<OutsideSeat[]> {
  const { dealtIn } = await openHandSeats(reader);
  return seats.filter((s) => {
    if (!dealtIn.includes(s.seat)) return true;
    print(`seat ${s.seat} of ${s.owner} is in a hand and is left for the rescue tool, npm run adiri:table:rescue -- ${runId}`);
    return false;
  });
}

/**
 * The server is stopped, so the relayer key has one sender on its nonce line: it removes every seat still held by an
 * outside owner. The stack goes to that owner's lobby balance, which only the owner can withdraw. Returns the owners paid.
 */
export async function removeOutsideSeats(relayer: Actor, log: RunLog, reader: ChainReader, seats: readonly OutsideSeat[], print: (line: string) => void): Promise<Address[]> {
  if (seats.length === 0) return [];
  await relayer.rig.resync();
  const paid: Address[] = [];
  for (const s of seats) {
    await send(relayer, log, { kind: "removeSeat", to: reader.deployment.ledger, abi: ledgerAbi, functionName: "removeSeat", args: [reader.deployment.table, s.seat], gas: GAS.requestLeave });
    paid.push(s.owner);
    print(`removeSeat: seat ${s.seat} of ${s.owner} removed, ${formatTel(s.stack, 4)} TEL went to its lobby balance`);
  }
  return paid;
}

export const FAILURE_CLOSE_WAIT_MS = 60_000;

/**
 * The failure path: with the server and pages stopped, the relayer (which still has gas) removes every seat, the bots' and
 * the outside owners'. Each seat is its own step and its failure is printed, not thrown. A seat dealt into an open hand is left
 * alone (removing it would take the player's time to act), so the seats are polled for `maxMs`. Returns the seats still occupied, or null when they cannot be read.
 */
export async function closeSeatsAfterFailure(
  relayer: Actor, log: RunLog, reader: ChainReader, print: (line: string) => void, redact: (text: string) => string, maxMs: number = FAILURE_CLOSE_WAIT_MS,
): Promise<number | null> {
  const failed = (what: string, error: unknown): void => print(`${what}: ${redact((error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "error")}`);
  try {
    const { open, dealtIn } = await openHandSeats(reader);
    if (dealtIn.length > 0) print(`seats ${dealtIn.join(", ")} are in open hand ${open} and are not removed; the rescue frees them when the hand is over`);
    for (const s of (await outsideSeats(reader, [])).filter((seat) => !seat.leaving && !dealtIn.includes(seat.seat))) {
      try {
        await removeOutsideSeats(relayer, log, reader, [s], print);
      } catch (error) {
        failed(`removeSeat of seat ${s.seat} failed`, error);
      }
    }
    const deadline = Date.now() + maxMs;
    for (;;) {
      const left = (await outsideSeats(reader, [])).length;
      if (left === 0 || Date.now() >= deadline) return left;
      await sleep(POLL_MS);
    }
  } catch (error) {
    failed("reading the seats failed", error);
    return null;
  }
}

/** What each outside owner still holds in the vault at the end. */
export async function remainingLobbies(reader: ChainReader, owners: readonly Address[], print: (line: string) => void): Promise<{ owner: Address; lobby: bigint }[]> {
  const rows: { owner: Address; lobby: bigint }[] = [];
  for (const owner of owners) {
    const lobby = await lobbyOf(reader, owner);
    rows.push({ owner, lobby });
    if (lobby > 0n) print(`Left in the vault for ${owner}: ${formatTel(lobby, 4)} TEL. Only ${owner} can take it out, with PlayerVault.withdraw.`);
  }
  return rows;
}
