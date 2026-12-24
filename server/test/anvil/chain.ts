// Starts a local anvil and deploys the three contracts from the forge artifacts. Test-only.
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { complianceRegistryAbi, handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseEther,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { mnemonicToAccount, privateKeyToAccount, generatePrivateKey, type PrivateKeyAccount } from "viem/accounts";

export const CHAIN_ID = 2017;
const OUT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..", "contracts", "out");
const FUNDING = parseEther("20");
const DEV_MNEMONIC = "test test test test test test test test test test test junk";

export interface Deployment {
  complianceRegistry: Address;
  playerVault: Address;
  handLedger: Address;
}

export interface Roles {
  operator: PrivateKeyAccount;
  signer: PrivateKeyAccount;
  treasury: PrivateKeyAccount;
  relayer: PrivateKeyAccount;
  relayerKey: Hex;
}

export interface Anvil {
  url: string;
  publicClient: PublicClient;
  chain: ReturnType<typeof defineChain>;
  wallet(account: PrivateKeyAccount): WalletClient;
  fund(to: Address, amount?: bigint): Promise<void>;
  stop(): void;
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (address !== null && typeof address === "object" ? resolve(address.port) : reject(new Error("no port"))));
    });
  });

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

export async function startAnvil(): Promise<Anvil> {
  const port = await freePort();
  const binary = join(homedir(), ".foundry", "bin", process.platform === "win32" ? "anvil.exe" : "anvil");
  const child: ChildProcess = spawn(binary, ["--port", String(port), "--chain-id", String(CHAIN_ID), "--block-time", "1", "--base-fee", "7", "--silent"], { stdio: "ignore" });
  const url = `http://127.0.0.1:${port}`;
  await ready(url);
  const chain = defineChain({ id: CHAIN_ID, name: "anvil", nativeCurrency: { name: "Telcoin", symbol: "TEL", decimals: 18 }, rpcUrls: { default: { http: [url] } } });
  const publicClient = createPublicClient({ chain, transport: http(url), pollingInterval: 200 });
  const funder = mnemonicToAccount(DEV_MNEMONIC);
  const wallet = (account: PrivateKeyAccount): WalletClient => createWalletClient({ account, chain, transport: http(url) });
  return {
    url,
    publicClient,
    chain,
    wallet,
    async fund(to, amount = FUNDING) {
      const hash = await createWalletClient({ account: funder, chain, transport: http(url) }).sendTransaction({ to, value: amount });
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 });
    },
    stop: () => void child.kill(),
  };
}

function artifact(name: string, out: string = OUT): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(readFileSync(join(out, `${name}.sol`, `${name}.json`), "utf8")) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: json.abi, bytecode: json.bytecode.object };
}

export async function newRoles(anvil: Anvil): Promise<Roles> {
  const relayerKey = generatePrivateKey();
  const roles: Roles = {
    operator: privateKeyToAccount(generatePrivateKey()),
    signer: privateKeyToAccount(generatePrivateKey()),
    treasury: privateKeyToAccount(generatePrivateKey()),
    relayer: privateKeyToAccount(relayerKey),
    relayerKey,
  };
  for (const account of [roles.operator, roles.signer, roles.relayer]) await anvil.fund(account.address);
  return roles;
}

/** The admin pass stands apart from the tables' contracts. `issuer` pays for it and holds pass number 1. */
export async function deployAdminPass(anvil: Anvil, issuer: PrivateKeyAccount): Promise<Address> {
  // Built apart from the table contracts: `FOUNDRY_PROFILE=pass forge build` in contracts/.
  const { abi, bytecode } = artifact("AdminPass", join(OUT, "..", "pass", "out"));
  const hash = await anvil.wallet(issuer).deployContract({ abi, bytecode, args: [issuer.address], account: issuer, chain: anvil.chain });
  const receipt = await anvil.publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 });
  if (receipt.contractAddress == null) throw new Error("AdminPass was not deployed");
  return receipt.contractAddress;
}

export async function deploy(anvil: Anvil, roles: Roles): Promise<Deployment> {
  const { publicClient } = anvil;
  const operator = anvil.wallet(roles.operator);
  const create = async (name: string, args: unknown[]): Promise<Address> => {
    const { abi, bytecode } = artifact(name);
    const hash = await operator.deployContract({ abi, bytecode, args, account: roles.operator, chain: anvil.chain });
    const receipt = await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 });
    if (receipt.contractAddress == null) throw new Error(`${name} was not deployed`);
    return receipt.contractAddress;
  };
  const complianceRegistry = await create("ComplianceRegistry", [roles.signer.address]);
  const playerVault = await create("PlayerVault", [roles.operator.address, complianceRegistry]);
  const handLedger = await create("HandLedger", [roles.operator.address, playerVault, roles.treasury.address]);
  const send = async (hash: Promise<Hex>): Promise<void> => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash: await hash, pollingInterval: 200 });
    if (receipt.status !== "success") throw new Error("setup transaction reverted");
  };
  await send(operator.writeContract({ address: playerVault, abi: playerVaultAbi, functionName: "setTableVault", args: [handLedger], account: roles.operator, chain: anvil.chain }));
  const signer = anvil.wallet(roles.signer);
  const STAFF = 4;
  for (const who of [roles.operator.address, roles.treasury.address, roles.relayer.address]) {
    await send(signer.writeContract({ address: complianceRegistry, abi: complianceRegistryAbi, functionName: "setFlags", args: [who, STAFF], account: roles.signer, chain: anvil.chain }));
  }
  await send(
    operator.writeContract({
      address: handLedger,
      abi: handLedgerAbi,
      functionName: "createTable",
      account: roles.operator,
      chain: anvil.chain,
      args: [
        {
          smallBlind: parseEther("0.01"),
          bigBlind: parseEther("0.02"),
          minBuyIn: parseEther("0.8"),
          maxBuyIn: parseEther("4"),
          maxSeats: 6,
          rakeBps: 500,
          rakeCap: parseEther("0.02"),
          // Seconds of block.timestamp. The service refuses actTimeout under 15 and seedTimeout under its seed wait plus 10.
          actTimeout: 15,
          seedTimeout: 40,
          settleTimeout: 30,
          relayer: roles.relayer.address,
          handFee: parseEther("0.001"),
        },
      ],
    }),
  );
  return { complianceRegistry, playerVault, handLedger };
}
