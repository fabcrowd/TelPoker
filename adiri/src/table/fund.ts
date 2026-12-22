import { formatEther, type Address, type Hex } from "viem";
import type { Mode } from "../mode.js";
import { makeActor, send, sendBatch, forkTestClient, type Actor, type Call, type RunLog } from "./chain.js";
import { GAS, OPERATOR_RESERVE_WEI, PLAYER_FUNDING_WEI, RELAYER_FUNDING_WEI } from "./config.js";
import type { RunKeys } from "./keys.js";
import { addressOf } from "./keys.js";

/** What the test wallet holds on a fork, set with anvil_setBalance (fork only). */
export const FORK_TEST_BALANCE_WEI = 1_000n * 10n ** 18n;

export interface FundingPlan {
  playerCount: number;
  perPlayerWei: bigint;
  relayerWei: bigint;
  operatorReserveWei: bigint;
  totalWei: bigint;
}

/** Pure: the total test TEL the run needs, before anything is sent. */
export function planFunding(playerCount: number): FundingPlan {
  const totalWei = PLAYER_FUNDING_WEI * BigInt(playerCount) + RELAYER_FUNDING_WEI + OPERATOR_RESERVE_WEI;
  return { playerCount, perPlayerWei: PLAYER_FUNDING_WEI, relayerWei: RELAYER_FUNDING_WEI, operatorReserveWei: OPERATOR_RESERVE_WEI, totalWei };
}

export function describePlan(plan: FundingPlan, balanceWei: bigint): string {
  return [
    `Preflight: this run needs ${formatEther(plan.totalWei)} test TEL in total`,
    `(${plan.playerCount} players x ${formatEther(plan.perPlayerWei)}, relayer ${formatEther(plan.relayerWei)}, test wallet gas reserve ${formatEther(plan.operatorReserveWei)});`,
    `the test wallet holds ${formatEther(balanceWei)}. Leftovers are swept back to the test wallet at the end.`,
  ].join(" ");
}

/** Prints the need and stops (throws) before anything is sent when the test wallet holds less. */
export async function preflight(operator: Actor, mode: Mode, plan: FundingPlan, print: (line: string) => void): Promise<bigint> {
  if (mode === "fork") await forkTestClient().setBalance({ address: operator.signer.address, value: FORK_TEST_BALANCE_WEI });
  const balance = await operator.signer.guard(() => operator.signer.publicClient.getBalance({ address: operator.signer.address }));
  print(describePlan(plan, balance));
  if (balance < plan.totalWei) {
    throw new Error(`The test wallet ${operator.signer.address} holds ${formatEther(balance)} TEL and the run needs ${formatEther(plan.totalWei)}: it is short by ${formatEther(plan.totalWei - balance)}. Nothing was sent.`);
  }
  return balance;
}

/** The poll interval of `waitForTestWallet`. */
export const FUNDS_POLL_MS = 30_000;

/**
 * Real mode, open-table runs: when the test wallet is short, prints the amount needed and its address, then checks its
 * balance every 30 s for up to `maxMs` instead of failing. Returns as soon as the balance covers the plan; a wallet that
 * is still short at the end is left to `preflight`, which throws before anything is sent.
 */
export async function waitForTestWallet(operator: Actor, plan: FundingPlan, maxMs: number, print: (line: string) => void, pollMs: number = FUNDS_POLL_MS): Promise<void> {
  const balanceOf = (): Promise<bigint> => operator.signer.guard(() => operator.signer.publicClient.getBalance({ address: operator.signer.address }));
  let balance = await balanceOf();
  if (balance >= plan.totalWei) return;
  print(`The test wallet ${operator.signer.address} needs ${formatEther(plan.totalWei - balance)} more test TEL (holds ${formatEther(balance)}, the run needs ${formatEther(plan.totalWei)}). Send it from your wallet; checking every ${pollMs / 1000} s for up to ${Math.round(maxMs / 60_000)} minutes.`);
  const deadline = Date.now() + maxMs;
  while (balance < plan.totalWei && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    balance = await balanceOf();
  }
  if (balance >= plan.totalWei) print(`The test wallet now holds ${formatEther(balance)} test TEL.`);
}

/** Funds the relayer and every player from the test wallet: plain transfers, back to back from one key. */
export async function fundWallets(operator: Actor, log: RunLog, plan: FundingPlan, relayer: Address, players: readonly Address[]): Promise<void> {
  const transfers: Call[] = [
    { kind: "fund", to: relayer, abi: [], functionName: "", args: [], gas: GAS.transfer, value: plan.relayerWei },
    ...players.map((to) => ({ kind: "fund", to, abi: [], functionName: "", args: [], gas: GAS.transfer, value: plan.perPlayerWei })),
  ];
  await sendBatch(operator, log, transfers);
}

export interface SweepLine {
  name: string;
  address: Address;
  sweptWei: bigint;
  leftWei: bigint;
}

/**
 * Returns the leftovers of every generated key to the test wallet. A key whose balance cannot pay its own transfer fee at the
 * offered fee is left as dust. Errors are collected, not thrown, so one stuck key never strands the others.
 */
export async function sweepBack(mode: Mode, keys: RunKeys, to: Address, log: RunLog, print: (line: string) => void, skip: readonly string[] = []): Promise<SweepLine[]> {
  const targets: { name: string; key: Hex }[] = [
    ...keys.players.map((p, i) => ({ name: `player${i}`, key: p.wallet })),
    { name: "relayer", key: keys.relayer },
    { name: "treasury", key: keys.treasury },
  ];
  const lines: SweepLine[] = [];
  for (const target of targets) {
    if (skip.includes(target.name)) continue;
    try {
      const actor = await makeActor(target.name, target.key, mode);
      const balance = await actor.signer.guard(() => actor.signer.publicClient.getBalance({ address: actor.signer.address }));
      await actor.rig.refreshFees();
      const fee = GAS.transfer * actor.rig.feeFields().maxFeePerGas;
      if (balance <= fee) {
        lines.push({ name: target.name, address: actor.signer.address, sweptWei: 0n, leftWei: balance });
        continue;
      }
      const value = balance - fee;
      await send(actor, log, { kind: "sweepBack", to, abi: [], functionName: "", args: [], gas: GAS.transfer, value });
      lines.push({ name: target.name, address: actor.signer.address, sweptWei: value, leftWei: balance - value });
    } catch (error) {
      print(`sweep-back of ${target.name} (${addressOf(target.key)}) failed: ${error instanceof Error ? error.message.split("\n")[0] : "error"}`);
    }
  }
  return lines;
}
