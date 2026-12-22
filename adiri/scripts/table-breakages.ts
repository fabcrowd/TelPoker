import type { ChildProcess } from "node:child_process";
import { actionTypedData } from "@telcoinpoker/shared";
import { encodeFunctionData } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { auditRun } from "../src/table/audit.js";
import { loadAllArtifacts } from "../src/table/artifacts.js";
import { forgeBuild, startFork } from "../src/table/anvil.js";
import type { AuditInput } from "../src/table/auditTypes.js";
import { DATA_BREAKAGES, type DataBreakage } from "../src/table/breakages.js";
import { PLAYER_COUNT } from "../src/table/config.js";
import { chainDeadline, domainOf } from "../src/table/driverMoney.js";
import type { ActProbe } from "../src/table/driver.js";
import { auditContext, finishRun, NAMED_MIX, playMix, setupRun, type RunContext } from "../src/table/session.js";

// Runs every deliberate breakage on an anvil fork of Adiri and exits 0 only if the audit (or the contract) catches each one:
// fourteen in all, the seven data and chain breakages (a, b, c, d, d1, e, f), the five fee and timestamp ones (g, h, i, j, k)
// and the two of an operator acting against a player (l, m).
const results: { id: string; title: string; caught: boolean; detail: string }[] = [];

function report(id: string, title: string, caught: boolean, detail: string): void {
  results.push({ id, title, caught, detail });
  process.stdout.write(`breakage ${id} (${title}): ${caught ? "CAUGHT" : "MISSED"}: ${detail}\n`);
}

const quiet = (line: string): void => {
  if (line.startsWith("Preflight")) process.stdout.write(`${line}\n`);
};

/** (d) A fold signed by a seat that is not to act must revert in eth_call; the same call signed by the right seat must not. */
async function wrongSeatProbe(ctx: RunContext, probe: ActProbe): Promise<void> {
  const { env } = ctx;
  const abi = loadAllArtifacts().HandLedger.abi;
  const deadline = await chainDeadline(env.client);
  const wrongPos = probe.sessions.findIndex((_, i) => i !== probe.toActPos);
  const callWith = async (pos: number): Promise<string> => {
    const signature = await (probe.sessions[pos] as PrivateKeyAccount).signTypedData(
      actionTypedData(domainOf(env), { table: ctx.deployment.table, handId: probe.handId, seq: probe.seq, action: 0, amount: 0n, deadline }),
    );
    const data = encodeFunctionData({ abi, functionName: "act", args: [probe.handId, probe.seq, 0, 0n, deadline, signature] });
    try {
      await env.client.call({ account: env.relayer.signer.address, to: ctx.deployment.ledger, data });
      return "succeeded";
    } catch (error) {
      return `reverted (${error instanceof Error ? error.message.split("\n")[0] : "error"})`;
    }
  };
  const wrong = await callWith(wrongPos);
  const right = await callWith(probe.toActPos);
  report("d1", "an action by the wrong seat, eth_call", wrong.startsWith("reverted") && right === "succeeded", `wrong seat ${wrong}; the seat to act ${right}`);
}

async function main(): Promise<number> {
  let anvil: ChildProcess | undefined;
  try {
    await forgeBuild();
    anvil = await startFork();
    const started = anvil;
    process.once("exit", () => started.kill());

    // Clean run first: every data breakage starts from a run the audit passes.
    const clean = await setupRun("fork", PLAYER_COUNT, quiet);
    await playMix(clean, [...NAMED_MIX, "random", "random"]);
    const balances = await finishRun(clean);
    const { report: baseline, input } = await auditContext(clean, balances);
    if (baseline.problems.length > 0) {
      process.stdout.write(`The clean run has ${baseline.problems.length} audit problem(s), so no breakage can be judged:\n${baseline.problems.join("\n")}\n`);
      return 1;
    }
    process.stdout.write(`Clean run: ${baseline.summary.hands} hands, ${baseline.summary.transactions} transactions, 0 audit problems.\n`);
    const breakData = (on: DataBreakage["on"], base: AuditInput): void => {
      const already = auditRun(base).problems;
      for (const b of DATA_BREAKAGES.filter((x) => x.on === on)) {
        if (already.some((p) => b.expect.test(p))) throw new Error(`breakage ${b.id}: the unbroken data already shows the problem it looks for`);
        const problems = auditRun(b.mutate(base)).problems;
        const hit = problems.find((p) => b.expect.test(p));
        report(b.id, b.title, hit !== undefined, hit ?? `no problem matched ${String(b.expect)}; got ${problems.length} other problem(s)`);
      }
    };
    breakData(undefined, input);

    // (b) and (d): on chain, in a second deployment.
    const dirty = await setupRun("fork", PLAYER_COUNT, quiet);
    await playMix(dirty, ["showdown"], { corruptFlop: true, beforeFirstAct: (probe) => wrongSeatProbe(dirty, probe) });
    const dirtyBalances = await finishRun(dirty);
    const { report: voided, input: voidedInput } = await auditContext(dirty, dirtyBalances);
    const hit = voided.problems.find((p) => /hand 1: hand voided \(reason 2\)/.test(p));
    report("b", "a board card that is not the deck's", hit !== undefined, hit ?? `the audit did not report the void; problems: ${voided.problems.join(" | ")}`);
    // The refund breakage needs a voided hand, which only this second run has.
    breakData("voided", voidedInput);
  } finally {
    anvil?.kill();
  }
  const missed = results.filter((r) => !r.caught);
  const expected = DATA_BREAKAGES.length + 2;
  const ok = missed.length === 0 && results.length === expected;
  process.stdout.write(`ADIRI table-breakages: ${results.length - missed.length} of ${expected} caught${ok ? "" : " (FAIL)"}\n`);
  return ok ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "table-breakages failed"}\n`);
    process.exitCode = 1;
  },
);
