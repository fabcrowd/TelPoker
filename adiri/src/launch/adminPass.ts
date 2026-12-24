import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { encodeDeployData, getAddress, isAddress, zeroAddress, type Address, type Hex } from "viem";
import { z } from "zod";
import { createReadClient } from "../client.js";
import { ADIRI } from "../network.js";
import { loadContractArtifact, PASS_OUT_DIR, type ContractArtifact, type ContractName } from "../table/artifacts.js";
import { makeActor, transportFor } from "../table/chain.js";
import { addressOf } from "../table/keys.js";
import type { Print } from "./deploy.js";
import { loadLaunchKey, type KeyName } from "./keys.js";
import type { LaunchTarget } from "./paths.js";

// The admin pass (contracts/pass/src/AdminPass.sol). Its record stands apart from the tables' deployment record, so that a
// move to new table contracts keeps the passes.

/** An explicit limit, as for the table contracts (GAS in table/config.ts): it bounds the spend. */
const DEPLOY_GAS = 1_500_000n;

const address = z.string().refine((v) => isAddress(v), "not an address").transform((v) => getAddress(v));

const adminPassSchema = z.strictObject({
  network: z.literal("adiri"),
  mode: z.enum(["real", "fork"]),
  chainId: z.number().int().positive(),
  address,
  issuer: address,
  deployedAt: z.string().min(1),
  deploymentBlock: z.string().regex(/^[0-9]+$/).transform((v) => BigInt(v)),
  transactionHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((v) => v as Hex),
});
export type AdminPassRecord = z.output<typeof adminPassSchema>;

/** Beside the deployment record of the same mode, so a fork never touches the real one. */
export const adminPassFile = (target: Pick<LaunchTarget, "recordFile">): string => join(dirname(target.recordFile), "admin-pass.adiri.json");

/** Pure: a record this code can work with. Refuses another chain. */
export function parseAdminPass(text: string): AdminPassRecord {
  const record = adminPassSchema.parse(JSON.parse(text));
  if (record.chainId !== ADIRI.chainId) throw new Error(`the admin pass record is for chain ${record.chainId}, the Adiri preset is ${ADIRI.chainId}`);
  return record;
}

/** Null when no admin pass is recorded for this launch. */
export function loadAdminPass(target: Pick<LaunchTarget, "mode" | "recordFile">): AdminPassRecord | null {
  const file = adminPassFile(target);
  if (!existsSync(file)) return null;
  const record = parseAdminPass(readFileSync(file, "utf8"));
  if (record.mode !== target.mode) throw new Error(`${file} records a ${record.mode} admin pass, not a ${target.mode} one`);
  return record;
}

function writeAdminPass(target: LaunchTarget, record: AdminPassRecord): string {
  const file = adminPassFile(target);
  const text = `${JSON.stringify({ ...record, deploymentBlock: record.deploymentBlock.toString() }, null, 2)}\n`;
  parseAdminPass(text);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
  return file;
}

/** What the tool does on the chain. */
export interface AdminPassChain {
  deploy(operatorKey: Hex, issuer: Address): Promise<{ address: Address; blockNumber: bigint; hash: Hex }>;
  readDeployed(address: Address, issuer: Address, blockNumber: bigint): Promise<{ issuer: Address; passOfIssuer: bigint }>;
  readHolders(address: Address): Promise<{ issuer: Address; holders: readonly Address[] }>;
}

// loadContractArtifact names the table contracts only; it reads any forge artifact by its name.
const artifact = (): ContractArtifact => {
  if (!existsSync(`${PASS_OUT_DIR}AdminPass.sol/AdminPass.json`)) throw new Error("the admin pass is not built: run `FOUNDRY_PROFILE=pass forge build` in contracts/ first");
  return loadContractArtifact("AdminPass" as ContractName, PASS_OUT_DIR);
};

export function adminPassChain(target: Pick<LaunchTarget, "mode">, gasLimit: bigint = DEPLOY_GAS): AdminPassChain {
  const reader = () => createReadClient(target.mode, transportFor(target.mode));
  return {
    async deploy(operatorKey, issuer) {
      const { abi, bytecode } = artifact();
      // makeActor reads eth_chainId and refuses to sign for any chain but the Adiri preset's.
      const operator = await makeActor("operator", operatorKey, target.mode);
      await operator.rig.refreshFees();
      const confirmed = await operator.rig.confirm(await operator.rig.send({ data: encodeDeployData({ abi, bytecode, args: [issuer] }), gas: gasLimit }));
      const deployed = confirmed.receipt.contractAddress;
      if (confirmed.receipt.status !== "success" || deployed === null || deployed === undefined) throw new Error(`deployment of AdminPass failed: ${confirmed.hash}`);
      return { address: getAddress(deployed), blockNumber: confirmed.receipt.blockNumber, hash: confirmed.hash };
    },
    async readDeployed(at, issuer, blockNumber) {
      const client = reader();
      const { abi } = artifact();
      return {
        issuer: (await client.readContract({ address: at, abi, functionName: "issuer", blockNumber })) as Address,
        passOfIssuer: (await client.readContract({ address: at, abi, functionName: "passOf", args: [issuer], blockNumber })) as bigint,
      };
    },
    async readHolders(at) {
      const client = reader();
      const { abi } = artifact();
      return {
        issuer: (await client.readContract({ address: at, abi, functionName: "issuer" })) as Address,
        holders: (await client.readContract({ address: at, abi, functionName: "holders" })) as readonly Address[],
      };
    },
  };
}

const LAUNCH_KEY_FILE = /^(operator|compliance|relayer|treasury|faucet|gifts|bot-\d+)\.key$/;

/** The deployment record and the earlier ones kept beside it (record.ts, writeRecord). */
const DEPLOYMENT_RECORD = /^deployment\.adiri(\.\d+)?\.json$/;
// The roles only, so that a kept record of an earlier contract revision is read too.
const rolesSchema = z.object({ roles: z.record(z.string(), z.string()) });

/** The server's addresses as the deployment records name them, which holds when a key file has been moved away. */
function recordedRoles(recordFile: string): [string, string][] {
  const dir = dirname(recordFile);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => DEPLOYMENT_RECORD.test(file))
    .flatMap((file) => Object.entries(rolesSchema.parse(JSON.parse(readFileSync(join(dir, file), "utf8"))).roles));
}

const serverKeyRefusal = (issuer: Address, what: string): Error => new Error(`the issuer ${issuer} is the address of the ${what}. The issuer must be a wallet you hold, not a key on the server.`);

/** The issuer as a checksummed address. Refuses every launch key in the key folder and every role of the deployment records. */
function checkedIssuer({ keyDir, recordFile }: Pick<LaunchTarget, "keyDir" | "recordFile">, text: string): Address {
  if (!isAddress(text)) throw new Error(`the issuer ${text} is not an address (or its checksum is wrong)`);
  const issuer = getAddress(text);
  if (issuer === zeroAddress) throw new Error("the issuer cannot be the zero address: nobody could issue or revoke a pass");
  for (const file of existsSync(keyDir) ? readdirSync(keyDir) : []) {
    const name = LAUNCH_KEY_FILE.exec(file)?.[1] as KeyName | undefined;
    if (name !== undefined && addressOf(loadLaunchKey(keyDir, name)) === issuer) {
      throw serverKeyRefusal(issuer, `${name} key`);
    }
  }
  for (const [role, recorded] of recordedRoles(recordFile)) {
    if (recorded.toLowerCase() === issuer.toLowerCase()) throw serverKeyRefusal(issuer, `${role} that the deployment record names`);
  }
  return issuer;
}

export interface AdminPassOptions {
  issuer: string;
  dryRun: boolean;
  replace: boolean;
}

const OLD_PASSES = "passes of the old contract stop working once the dashboard is given the new address";

/** From the operator: deploys AdminPass, reads it back and writes the record. Null on a dry run, which sends and writes nothing. */
export async function deployAdminPass(target: LaunchTarget, options: AdminPassOptions, print: Print, chain: AdminPassChain = adminPassChain(target)): Promise<AdminPassRecord | null> {
  const issuer = checkedIssuer(target, options.issuer);
  const file = adminPassFile(target);
  const exists = existsSync(file);
  if (exists && !options.replace) throw new Error(`an admin pass is already recorded (${file}); use --replace for a new contract: ${OLD_PASSES}`);
  const operatorKey = loadLaunchKey(target.keyDir, "operator");
  print(`${options.dryRun ? "Would deploy" : "Deploying"} AdminPass on chain ${ADIRI.chainId} (${target.mode}) from the operator ${addressOf(operatorKey)}, with the issuer ${issuer}, who gets pass 1`);
  if (exists) print(`This replaces the recorded admin pass: ${OLD_PASSES}.`);
  if (options.dryRun) {
    print("Dry run: nothing was sent and nothing was written.");
    return null;
  }

  const sent = await chain.deploy(operatorKey, issuer);
  print(`AdminPass ${sent.address} (block ${sent.blockNumber}, ${sent.hash})`);
  const read = await chain.readDeployed(sent.address, issuer, sent.blockNumber);
  if (getAddress(read.issuer) !== issuer || read.passOfIssuer !== 1n) {
    throw new Error(`read back from ${sent.address} (${sent.hash}): issuer ${read.issuer} and pass ${read.passOfIssuer} for ${issuer}, expected that issuer with pass 1; no record was written`);
  }
  const record: AdminPassRecord = {
    network: "adiri", mode: target.mode, chainId: ADIRI.chainId, address: sent.address, issuer, deployedAt: new Date().toISOString(),
    deploymentBlock: sent.blockNumber, transactionHash: sent.hash,
  };
  print(`Record written: ${writeAdminPass(target, record)}`);
  print("The dashboard gets the address from ADMIN_PASS_ADDRESS (npm run launch:env writes it into the server's env file).");
  return record;
}

/** Prints the recorded contract with the issuer and the holders the chain reports now. */
export async function adminPassStatus(target: LaunchTarget, print: Print, chain: AdminPassChain = adminPassChain(target)): Promise<void> {
  const record = loadAdminPass(target);
  if (record === null) throw new Error(`no admin pass is recorded for this launch: ${adminPassFile(target)} does not exist`);
  const { issuer, holders } = await chain.readHolders(record.address);
  print(`AdminPass ${record.address} (chain ${record.chainId}, ${record.mode})`);
  print(`Issuer: ${issuer}`);
  print(`Holders (${holders.length}):`);
  for (const holder of holders) print(`  ${holder}`);
}
