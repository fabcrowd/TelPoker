import { formatEther, parseEther, type Abi, type Address } from "viem";
import type { Mode } from "../mode.js";
import { loadAllArtifacts } from "./artifacts.js";
import { forkTestClient, makeActor, send, RunLog, type Actor } from "./chain.js";
import { advanceChainTime, chainNowSeconds, type RpcRequester } from "./chainTime.js";
import { GAS } from "./config.js";
import type { Deployment } from "./deploy.js";
import { sweepBack, type SweepLine } from "./fund.js";
import type { RunKeys } from "./keys.js";
import { leftOver, nextStep, type RescueKey, type RescueState, type RescueStep } from "./rescue.js";
import { lobbyOf, openHandId, seatedAt, seatLeaving, timeoutState, type ChainReader } from "./browser/chainView.js";
import { outsideSeats } from "./browser/playClose.js";

/** An actor whose balance falls under this gets FEE_TOP from the test wallet before its first call. */
const FEE_FLOOR_WEI = parseEther("0.0005");
const FEE_TOP_WEI = parseEther("0.001");
const MAX_MS = 30 * 60_000;
const MAX_REFUSALS = 6;
const POLL_MS = 1_500;
/** A real-chain wait sleeps at most this long at a time, so the state is read again and the overall limit is checked. */
const MAX_SLEEP_SECONDS = 30;
export const GAS_VOID = 800_000n;

const artifacts = loadAllArtifacts();
const ledgerAbi: Abi = artifacts.HandLedger.abi;
const vaultAbi: Abi = artifacts.PlayerVault.abi;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface RescueContext {
  mode: Mode;
  keys: RunKeys;
  deployment: Deployment;
  operator: Actor;
  testWallet: Address;
  print: (line: string) => void;
}

export interface KeyOutcome {
  name: string;
  address: Address;
  withdrawnWei: bigint;
  sweptWei: bigint;
  left: string | null;
}

export interface RescueOutcome {
  complete: boolean;
  keys: KeyOutcome[];
  lines: string[];
}

/** Exported for launch:clear-seats, which reads with no run keys: every seat is then an outside one. */
export async function readState(r: ChainReader, labels: readonly { label: string; address: Address }[], mode: Mode): Promise<RescueState> {
  const { client, deployment } = r;
  const handId = await openHandId(r);
  const [cfg, unswept, unclaimedFees, nowSeconds] = await Promise.all([
    client.readContract({ address: deployment.ledger, abi: ledgerAbi, functionName: "tableConfig", args: [deployment.table] }) as Promise<{ actTimeout: number; seedTimeout: number; settleTimeout: number }>,
    client.readContract({ address: deployment.ledger, abi: ledgerAbi, functionName: "unsweptRake", args: [deployment.table] }) as Promise<bigint>,
    client.readContract({ address: deployment.ledger, abi: ledgerAbi, functionName: "unclaimedHandFees", args: [deployment.table] }) as Promise<bigint>,
    chainNowSeconds(mode, client),
  ]);
  const hand = handId === 0n ? null : await timeoutState(r, handId);
  const keys: RescueKey[] = [];
  for (const k of labels) {
    const seat = await seatedAt(r, k.address);
    keys.push({ label: k.label, address: k.address, seated: seat.seated, leaving: seat.seated ? await seatLeaving(r, seat.seat) : false, lobby: await lobbyOf(r, k.address) });
  }
  const outside = (await outsideSeats(r, labels.map((l) => l.address))).map((s) => ({ seat: s.seat, owner: s.owner, leaving: s.leaving }));
  return {
    nowSeconds,
    hand: hand === null ? null : { id: handId, phase: hand.phase, lastProgress: hand.lastProgress, actorLeaving: hand.actorLeaving },
    timeouts: { act: Number(cfg.actTimeout), seed: Number(cfg.seedTimeout), settle: Number(cfg.settleTimeout) },
    keys,
    unswept,
    unclaimedFees,
    outside,
  };
}

const firstLine = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? "error") : String(e)).slice(0, 200);

/**
 * Gets every TEL of a dead run out of the contracts and back to the test wallet. Each call is simulated with eth_call
 * first, from the account that will send it; a refused simulation is retried a few times and then reported, never forced.
 */
export async function runRescue(ctx: RescueContext): Promise<RescueOutcome> {
  const { mode, keys, deployment, operator, print } = ctx;
  const log = new RunLog();
  const reader: ChainReader = { client: operator.signer.publicClient, deployment };
  const players = await Promise.all(keys.players.map((p, i) => makeActor(`player${i}`, p.wallet, mode)));
  const relayer = await makeActor("relayer", keys.relayer, mode);
  const labels = players.map((a) => ({ label: a.name, address: a.signer.address }));
  const actorOf = (label: string): Actor => players.find((a) => a.name === label) ?? relayer;
  const withdrawn = new Map<string, bigint>(labels.map((l) => [l.label, 0n]));
  const started = Date.now();
  let refusals = 0;
  let lastWait = "";
  let state = await readState(reader, labels, mode);

  const fundFee = async (actor: Actor): Promise<void> => {
    const balance = await actor.signer.guard(() => actor.signer.publicClient.getBalance({ address: actor.signer.address }));
    if (balance >= FEE_FLOOR_WEI) return;
    await send(operator, log, { kind: "fund", to: actor.signer.address, abi: [], functionName: "", args: [], gas: GAS.transfer, value: FEE_TOP_WEI });
    print(`gas: ${actor.name} ${actor.signer.address} was given ${formatEther(FEE_TOP_WEI)} test TEL for fees`);
  };

  /**
   * Simulates the call from `actor`; sends it only when the simulation passes. Returns the refusal text, or null when sent.
   * A time-gated call (`timeout`, `voidHand`) is not simulated: an eth_call is stamped with the latest block, which on
   * Adiri is older than the block the call itself will make. It is sent once the wall clock says the deadline has passed,
   * and a revert is returned as a refusal.
   */
  const call = async (actor: Actor, to: Address, abi: Abi, functionName: string, args: unknown[], gas: bigint, kind: string, simulate = true): Promise<string | null> => {
    if (simulate) {
      try {
        await reader.client.simulateContract({ account: actor.signer.address, address: to, abi, functionName, args });
      } catch (error) {
        return firstLine(error);
      }
    }
    await fundFee(actor);
    try {
      await send(actor, log, { kind, to, abi, functionName, args, gas });
    } catch (error) {
      if (simulate) throw error;
      return firstLine(error);
    }
    return null;
  };

  const act = async (step: RescueStep): Promise<string | null> => {
    const handId = state.hand?.id ?? 0n;
    const anyKey = players[0] as Actor;
    switch (step.kind) {
      case "leave": {
        print(`${step.label}: requestLeaveDirect`);
        return call(actorOf(step.label), deployment.ledger, ledgerAbi, "requestLeaveDirect", [deployment.table], GAS.requestLeave, "requestLeaveDirect");
      }
      case "removeSeat":
        print(`seat ${step.seat} of outside owner ${step.owner}: removeSeat by the relayer (its stack goes to the owner's lobby balance, which only the owner can withdraw)`);
        return call(relayer, deployment.ledger, ledgerAbi, "removeSeat", [deployment.table, step.seat], GAS.requestLeave, "removeSeat");
      case "timeout":
        print(`hand ${handId}: timeout (the contract accepts it now)`);
        return call(anyKey, deployment.ledger, ledgerAbi, "timeout", [handId], GAS.timeout, "timeout", false);
      case "void":
        print(`hand ${handId}: voidHand (the contract accepts it now)`);
        return call(anyKey, deployment.ledger, ledgerAbi, "voidHand", [handId], GAS_VOID, "voidHand", false);
      case "withdraw": {
        print(`${step.label}: withdraw ${step.amount} wei from its lobby balance`);
        const refused = await call(actorOf(step.label), deployment.vault, vaultAbi, "withdraw", [step.amount], GAS.withdraw, "withdraw");
        if (refused === null) withdrawn.set(step.label, (withdrawn.get(step.label) ?? 0n) + step.amount);
        return refused;
      }
      case "sweepRake":
        print(`table ${deployment.table}: relayer sweeps ${state.unswept} wei of rake to the treasury`);
        return call(relayer, deployment.ledger, ledgerAbi, "sweepRake", [deployment.table], GAS.sweepRake, "sweepRake");
      case "claimFees":
        print(`table ${deployment.table}: relayer claims ${state.unclaimedFees} wei of hand fees`);
        return call(relayer, deployment.ledger, ledgerAbi, "claimHandFees", [deployment.table], GAS.claimHandFees, "claimHandFees");
      default:
        return null;
    }
  };

  /** No block is mined to pass the time. Real: sleep wall-clock seconds. Fork: move the chain's clock and mine one block. */
  const waitSeconds = async (seconds: number): Promise<void> => {
    if (mode === "fork") await advanceChainTime(forkTestClient() as unknown as RpcRequester, seconds);
    else await sleep(Math.min(seconds, MAX_SLEEP_SECONDS) * 1000);
  };

  let aborted: string | null = null;
  for (;;) {
    const step = nextStep(state);
    if (step.kind === "done") break;
    if (Date.now() - started > MAX_MS) {
      aborted = `stopped after ${MAX_MS / 60_000} min with the contracts still holding TEL`;
      break;
    }
    if (step.kind === "wait") {
      const text = `waiting: ${step.why}`;
      if (text !== lastWait) print(text);
      lastWait = text;
      await waitSeconds(step.seconds);
    } else {
      const refused = await act(step);
      if (refused !== null) {
        refusals += 1;
        print(`refused by eth_call (${step.kind}): ${refused}`);
        if (refusals >= MAX_REFUSALS) {
          aborted = `${MAX_REFUSALS} refusals in a row; last: ${refused}`;
          break;
        }
        await sleep(POLL_MS);
      } else {
        refusals = 0;
      }
    }
    state = await readState(reader, labels, mode);
  }

  const before = await readState(reader, labels, mode);
  // The relayer is the only key that can drop an outside owner's seat: while one is still held it keeps its gas.
  const held = (before.outside ?? []).length;
  if (held > 0) print(`${held} outside seat(s) are still held: the relayer is not swept back; run the rescue again later.`);
  const sweeps: SweepLine[] = await sweepBack(mode, keys, ctx.testWallet, log, print, held > 0 ? ["relayer"] : []);
  const final = await readState(reader, labels, mode);
  const lines: string[] = [];
  const outcomes: KeyOutcome[] = [];
  for (const k of labels) {
    const sweep = sweeps.find((s) => s.name === k.label);
    const left = leftOver(final, k.label);
    const outcome: KeyOutcome = { name: k.label, address: k.address, withdrawnWei: withdrawn.get(k.label) ?? 0n, sweptWei: sweep?.sweptWei ?? 0n, left };
    outcomes.push(outcome);
    lines.push(`${k.label} ${k.address}: recovered ${outcome.withdrawnWei} wei from the contracts, swept ${outcome.sweptWei} wei to the test wallet, left in the contracts: ${left ?? "nothing"}${sweep !== undefined && sweep.leftWei > 0n ? `; ${sweep.leftWei} wei of fee dust stays in the key` : ""}`);
  }
  for (const name of ["relayer", "treasury"]) {
    const sweep = sweeps.find((s) => s.name === name);
    lines.push(`${name}: swept ${sweep?.sweptWei ?? 0n} wei to the test wallet${final.unswept > 0n && name === "relayer" ? `; ${final.unswept} wei of rake is still unswept in the ledger` : ""}${final.unclaimedFees > 0n && name === "relayer" ? `; ${final.unclaimedFees} wei of hand fees are still unclaimed in the ledger` : ""}`);
  }
  const complete = aborted === null && final.hand === null && final.unswept === 0n && final.unclaimedFees === 0n && (final.outside ?? []).length === 0 && outcomes.every((o) => o.left === null);
  if (aborted !== null) lines.push(`not finished: ${aborted}`);
  return { complete, keys: outcomes, lines };
}
