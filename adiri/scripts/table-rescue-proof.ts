import { spawn } from "node:child_process";
import { formatEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { loadTestKey } from "../src/key.js";
import { makeActor, send } from "../src/table/chain.js";
import { GAS, REBUY_WEI } from "../src/table/config.js";
import { buyIn, deposit, type PlayerCtx } from "../src/table/driverMoney.js";
import { forgeBuild, startFork } from "../src/table/anvil.js";
import { playHand } from "../src/table/driver.js";
import { FORK_TEST_BALANCE_WEI } from "../src/table/fund.js";
import { addressOf } from "../src/table/keys.js";
import { setupRun } from "../src/table/session.js";
import { seatedAt, lobbyOf, openHandId } from "../src/table/browser/chainView.js";

// Fork proof of the rescue: a hand is left open in Betting, the run "dies", and table-rescue.ts (a separate process) empties the contracts.
// Usage: table-rescue-proof.ts. Fork only; nothing here touches the real chain.

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

class RunDied extends Error {}

/** Wallet TEL the outside owner keeps for its own two transactions. */
const OUTSIDER_FEES_WEI = 10n ** 16n;

function runRescueProcess(runId: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/table-rescue.ts", runId], { cwd: new URL("..", import.meta.url), stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function main(): Promise<number> {
  await forgeBuild();
  const anvil = await startFork();
  try {
    const ctx = await setupRun("fork", 3, print);
    const { env, deployment } = ctx;
    const client = ctx.operator.signer.publicClient;
    const testWallet = addressOf(loadTestKey());
    const testBefore = await client.getBalance({ address: testWallet });
    const players = ctx.env.players.map((p) => p.wallet.signer.address);
    print(`Test wallet before the dead run: ${testBefore} wei (after funding and deployment).`);
    await playHand(env, "showdown", {
      beforeFirstAct: async () => {
        throw new RunDied("the run dies with the hand open and waiting on a seat");
      },
    }).catch((error: unknown) => {
      if (!(error instanceof RunDied)) throw error;
    });
    const reader = { client, deployment };
    print(`Dead state: open hand ${await openHandId(reader)}, ledger holds ${await client.getBalance({ address: deployment.ledger })} wei, vault holds ${await client.getBalance({ address: deployment.vault })} wei.`);
    if ((await openHandId(reader)) === 0n) throw new Error("no hand is open: the proof has nothing to rescue");

    // An outside owner (not a key of the run) sits down while the hand is open: it is not in the hand. The rescue must drop its seat
    // through the relayer and must leave its lobby balance alone (only the owner can withdraw it).
    const outsiderWallet = await makeActor("outsider", generatePrivateKey(), "fork");
    const outsider: PlayerCtx = { index: players.length, wallet: outsiderWallet, session: privateKeyToAccount(generatePrivateKey()), nextNonce: 0n };
    const outsiderFunding = REBUY_WEI + OUTSIDER_FEES_WEI;
    await send(ctx.operator, env.log, { kind: "fund", to: outsiderWallet.signer.address, abi: [], functionName: "", args: [], gas: GAS.transfer, value: outsiderFunding });
    await deposit(env, outsider, REBUY_WEI, true);
    await buyIn(env, outsider, outsider.index, REBUY_WEI);
    if (!(await seatedAt(reader, outsiderWallet.signer.address)).seated) throw new Error("the outside owner did not get a seat: the proof has nothing to rescue for it");
    print(`Outside owner ${outsiderWallet.signer.address} holds seat ${outsider.index} with ${REBUY_WEI} wei.`);

    const code = await runRescueProcess(ctx.keys.runId);

    const problems: string[] = [];
    if (code !== 0) problems.push(`the rescue exited with code ${code}`);
    if ((await openHandId(reader)) !== 0n) problems.push("a hand is still open");
    if ((await seatedAt(reader, outsiderWallet.signer.address)).seated) problems.push("the outside owner is still seated");
    const outsiderLobby = await lobbyOf(reader, outsiderWallet.signer.address);
    if (outsiderLobby !== REBUY_WEI) problems.push(`the outside owner's lobby balance is ${outsiderLobby} wei, expected its stack ${REBUY_WEI} wei untouched`);
    for (const [i, p] of players.entries()) {
      if ((await seatedAt(reader, p)).seated) problems.push(`player${i} is still seated`);
      const lobby = await lobbyOf(reader, p);
      if (lobby !== 0n) problems.push(`player${i} still has ${lobby} wei in its lobby balance`);
    }
    const ledger = await client.getBalance({ address: deployment.ledger });
    const vault = await client.getBalance({ address: deployment.vault });
    if (ledger !== 0n) problems.push(`the ledger still holds ${ledger} wei`);
    // The vault keeps exactly the outside owner's lobby balance: the rescue never withdraws it.
    if (vault !== outsiderLobby) problems.push(`the vault holds ${vault} wei, expected only the outside owner's ${outsiderLobby} wei`);
    const testAfter = await client.getBalance({ address: testWallet });
    // The funding of the outside owner is not a rescue cost.
    const spent = FORK_TEST_BALANCE_WEI - testAfter - outsiderFunding;
    print(`Test wallet after the rescue: ${testAfter} wei, started the proof at ${FORK_TEST_BALANCE_WEI}: it is ${spent} wei (${formatEther(spent)} TEL) short, which is the fees of deployment, funding and rescue (no rake: the hand was voided).`);
    print(`Contracts after the rescue: ledger ${ledger} wei, vault ${vault} wei.`);
    if (spent > 10n ** 14n || spent < 0n) problems.push(`the test wallet lost ${spent} wei, more than fees explain`);
    if (problems.length > 0) {
      print(problems.join("\n"));
      print("ADIRI table rescue proof: FAIL");
      return 1;
    }
    print("ADIRI table rescue proof: PASS");
    return 0;
  } finally {
    anvil.kill();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
