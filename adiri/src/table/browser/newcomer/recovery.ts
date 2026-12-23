// Gets a run's TEL back: leave every seat, withdraw the lobby balance, send the wallet's rest away. It signs straight
// against the contracts with the run's own keys, so it needs neither the page nor the server's game channel.
import type { Abi, Address } from "viem";
import type { Mode } from "../../../mode.js";
import { loadAllArtifacts } from "../../artifacts.js";
import { makeActor, send, type Actor, type RunLog } from "../../chain.js";
import { GAS } from "../../config.js";
import { sweepBack } from "../../fund.js";
import type { RunKeys } from "../../keys.js";
import { lobbyOf, seatedAt, seatLeaving } from "../chainView.js";
import { waitUntil } from "../player.js";
import type { TableInfo } from "./context.js";

export type RecoveryStep =
  | { kind: "leave"; wallet: number; table: number }
  | { kind: "withdraw"; wallet: number }
  | { kind: "send"; wallet: number };

/** Each step's own limit. A seat is paid only when the open hand ends, so leaving waits the longest. */
export const STEP_LIMIT_MS: Record<RecoveryStep["kind"], number> = { leave: 180_000, withdraw: 120_000, send: 120_000 };
const PENDING_MS = 60_000;
/** The seat wait ends this long before its step's limit, so the failure reported is the one that names the seat. */
const SEAT_WAIT_MARGIN_MS = 5_000;

/** `wallets` are indexes into the run's player keys. All seats are left first, so the withdrawal takes their stacks too. */
export function recoveryPlan(wallets: readonly number[], tables: readonly number[]): RecoveryStep[] {
  return [
    ...wallets.flatMap((wallet) => tables.map((table) => ({ kind: "leave" as const, wallet, table }))),
    ...wallets.map((wallet) => ({ kind: "withdraw" as const, wallet })),
    ...wallets.map((wallet) => ({ kind: "send" as const, wallet })),
  ];
}

const describe = (s: RecoveryStep): string => (s.kind === "leave" ? `leave table ${s.table} (wallet ${s.wallet})` : `${s.kind} (wallet ${s.wallet})`);
const firstLine = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? "error") : String(e));

async function within(run: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no result within ${ms / 1000} s`)), ms);
  });
  try {
    await Promise.race([run, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs every step in order; one that fails or hangs is reported and the next still runs. Returns the failures. */
export async function runPlan(
  plan: readonly RecoveryStep[],
  execute: (step: RecoveryStep) => Promise<void>,
  limits: Record<RecoveryStep["kind"], number> = STEP_LIMIT_MS,
): Promise<string[]> {
  const failures: string[] = [];
  for (const step of plan) {
    try {
      await within(execute(step), limits[step.kind]);
    } catch (error) {
      failures.push(`${describe(step)}: ${firstLine(error)}`);
    }
  }
  return failures;
}

export interface RecoveryInput {
  mode: Mode;
  keys: RunKeys;
  wallets: readonly number[];
  tables: readonly TableInfo[];
  returnTo: Address;
  log: RunLog;
  print: (line: string) => void;
}

/** The most a plain transfer could cost now: what may stay behind in a wallet. */
export async function transferCost(actor: Actor): Promise<bigint> {
  await actor.rig.refreshFees();
  return GAS.transfer * actor.rig.feeFields().maxFeePerGas;
}

const balanceOf = (actor: Actor): Promise<bigint> => actor.signer.guard(() => actor.signer.publicClient.getBalance({ address: actor.signer.address }));

/** A transaction the failed run still had in flight would take the next nonce, or move money after it was counted. */
async function settlePending(actor: Actor): Promise<void> {
  const client = actor.signer.publicClient;
  const address = actor.signer.address;
  await waitUntil("the wallet's pending transactions", PENDING_MS, async () => {
    const [mined, pending] = await Promise.all([client.getTransactionCount({ address }), client.getTransactionCount({ address, blockTag: "pending" })]);
    return pending <= mined ? true : undefined;
  }, 500).catch(() => undefined);
}

function executor(input: RecoveryInput, actors: ReadonlyMap<number, Actor>): (step: RecoveryStep) => Promise<void> {
  const { log, print, tables } = input;
  const artifacts = loadAllArtifacts();
  return async (step) => {
    const actor = actors.get(step.wallet) as Actor;
    const owner = actor.signer.address;
    if (step.kind === "leave") {
      const { reader } = tables.find((t) => t.id === step.table) as TableInfo;
      const deadline = Date.now() + STEP_LIMIT_MS.leave - SEAT_WAIT_MARGIN_MS;
      const seat = await seatedAt(reader, owner);
      if (!seat.seated) return;
      print(`recovery: wallet ${step.wallet} leaves table ${step.table}`);
      if (!(await seatLeaving(reader, seat.seat))) {
        await send(actor, log, { kind: "requestLeaveDirect", to: reader.deployment.ledger, abi: artifacts.HandLedger.abi as Abi, functionName: "requestLeaveDirect", args: [step.table], gas: GAS.requestLeave });
      }
      // The outer limit cannot stop a running step: a wait with no end would keep the command alive after its report.
      await waitUntil(`seat ${seat.seat} of table ${step.table} to be freed`, Math.max(0, deadline - Date.now()), async () => ((await seatedAt(reader, owner)).seated ? undefined : true), 1_000);
    } else if (step.kind === "withdraw") {
      const reader = (tables[0] as TableInfo).reader;
      const amount = await lobbyOf(reader, owner);
      if (amount === 0n) return;
      print(`recovery: wallet ${step.wallet} withdraws ${amount} wei from its lobby balance`);
      await send(actor, log, { kind: "withdraw", to: reader.deployment.vault, abi: artifacts.PlayerVault.abi as Abi, functionName: "withdraw", args: [amount], gas: GAS.withdraw });
    } else {
      const others = [...input.keys.players.keys()].filter((i) => i !== step.wallet).map((i) => `player${i}`);
      const [line] = await sweepBack(input.mode, input.keys, input.returnTo, log, print, [...others, "relayer", "treasury"]);
      if (line === undefined) throw new Error("the wallet's balance was not sent");
      if (line.sweptWei > 0n) print(`recovery: wallet ${step.wallet} sent ${line.sweptWei} wei to ${input.returnTo}`);
    }
  };
}

/** What the wallet still has anywhere, or null. */
async function leftBy(actor: Actor, tables: readonly TableInfo[]): Promise<string | null> {
  const owner = actor.signer.address;
  const parts: string[] = [];
  for (const t of tables) if ((await seatedAt(t.reader, owner)).seated) parts.push(`seated at table ${t.id}`);
  const lobby = await lobbyOf((tables[0] as TableInfo).reader, owner);
  if (lobby > 0n) parts.push(`${lobby} wei in the lobby balance`);
  const balance = await balanceOf(actor);
  if (balance > (await transferCost(actor))) parts.push(`${balance} wei in the wallet`);
  return parts.length === 0 ? null : parts.join(", ");
}

/** True when nothing is left at a seat, in the lobby or in a wallet (but dust below one transfer). Never throws. */
export async function recover(input: RecoveryInput): Promise<boolean> {
  try {
    const actors = new Map<number, Actor>();
    for (const i of input.wallets) actors.set(i, await makeActor(`recovery${i}`, input.keys.players[i]!.wallet, input.mode));
    for (const actor of actors.values()) await settlePending(actor);
    const failures = await runPlan(recoveryPlan(input.wallets, input.tables.map((t) => t.id)), executor(input, actors));
    for (const failure of failures) input.print(`recovery step failed: ${failure}`);
    let clean = true;
    for (const [i, actor] of actors) {
      const left = await leftBy(actor, input.tables);
      if (left !== null) input.print(`recovery: wallet ${i} still has ${left}`);
      clean &&= left === null;
    }
    return clean;
  } catch (error) {
    input.print(`recovery could not run: ${firstLine(error)}`);
    return false;
  }
}
