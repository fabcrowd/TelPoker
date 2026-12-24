// The real chain adapter of the admin pass tool against a local anvil. Runs only with ANVIL=1.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createTestClient, http, parseEther, type Abi, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { LaunchTarget } from "../../src/launch/paths.js";

/** mode.ts: the fork listens on this port plus TP_PORT_OFFSET (0 to 999). */
const FORK_BASE_PORT = 8547;

const isFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });

async function freeOffset(): Promise<number> {
  for (let offset = 500; offset < 1000; offset++) if (await isFree(FORK_BASE_PORT + offset)) return offset;
  throw new Error("no free port for anvil");
}

async function ready(url: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("anvil did not start");
}

describe.skipIf(process.env.ANVIL !== "1")("the admin pass deployment on a local chain", () => {
  const dir = mkdtempSync(join(tmpdir(), "adiri-admin-pass-anvil-"));
  const issuer = privateKeyToAccount(generatePrivateKey()).address;
  const offsetBefore = process.env.TP_PORT_OFFSET;
  let anvil: ChildProcess | undefined;
  let url = "";
  let operator: Address;
  let tool: typeof import("../../src/launch/adminPass.js");

  const targetIn = (name: string): LaunchTarget => {
    mkdirSync(join(dir, name), { recursive: true });
    return { mode: "fork", keyDir: join(dir, "keys"), recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") };
  };
  const client = () => createPublicClient({ transport: http(url) });
  const nonce = (): Promise<number> => client().getTransactionCount({ address: operator });
  const options = { issuer: issuer as string, dryRun: false, replace: false };
  const print = (): void => {};

  beforeAll(async () => {
    // The adapter's fork mode takes its port from the environment when its modules load, so they are imported after this.
    const offset = await freeOffset();
    process.env.TP_PORT_OFFSET = String(offset);
    vi.resetModules();
    tool = await import("../../src/launch/adminPass.js");
    const { createLaunchKeys } = await import("../../src/launch/keys.js");
    const { FORK_RPC_URL } = await import("../../src/mode.js");
    const { ADIRI } = await import("../../src/network.js");
    url = FORK_RPC_URL;
    expect(url).toBe(`http://127.0.0.1:${FORK_BASE_PORT + offset}`);
    const binary = join(homedir(), ".foundry", "bin", process.platform === "win32" ? "anvil.exe" : "anvil");
    anvil = spawn(binary, ["--port", String(FORK_BASE_PORT + offset), "--chain-id", String(ADIRI.chainId), "--base-fee", "7", "--silent"], { stdio: "ignore" });
    await ready(url);
    operator = createLaunchKeys(join(dir, "keys")).addresses.operator;
    await createTestClient({ mode: "anvil", transport: http(url) }).setBalance({ address: operator, value: parseEther("10") });
  }, 30_000);

  afterAll(() => {
    anvil?.kill();
    if (offsetBefore === undefined) delete process.env.TP_PORT_OFFSET;
    else process.env.TP_PORT_OFFSET = offsetBefore;
    rmSync(dir, { recursive: true, force: true });
  });

  it("deploys with one transaction of the operator, reads back the issuer and records the contract", async () => {
    const target = targetIn("good");
    const before = await nonce();
    const record = await tool.deployAdminPass(target, options, print);
    expect(await nonce()).toBe(before + 1);
    const receipt = await client().getTransactionReceipt({ hash: record!.transactionHash });
    expect(record!.address.toLowerCase()).toBe(receipt.contractAddress);
    expect(record!.deploymentBlock).toBe(receipt.blockNumber);
    expect(tool.loadAdminPass(target)).toEqual(record);
    const { loadContractArtifact, PASS_OUT_DIR } = await import("../../src/table/artifacts.js");
    const abi: Abi = loadContractArtifact("AdminPass" as Parameters<typeof loadContractArtifact>[0], PASS_OUT_DIR).abi;
    expect(await client().readContract({ address: record!.address, abi, functionName: "issuer" })).toBe(issuer);
    expect(await client().readContract({ address: record!.address, abi, functionName: "passOf", args: [issuer] })).toBe(1n);
    expect(await tool.adminPassChain(target).readHolders(record!.address)).toEqual({ issuer, holders: [issuer] });
    process.stdout.write(`AdminPass deployment on anvil: ${receipt.gasUsed} gas\n`);
  }, 30_000);

  it("throws and writes no record when the gas limit is too low", async () => {
    const target = targetIn("low-gas");
    await expect(tool.deployAdminPass(target, options, print, tool.adminPassChain(target, 200_000n))).rejects.toThrow(/AdminPass/);
    expect(existsSync(tool.adminPassFile(target))).toBe(false);
  }, 30_000);
});
