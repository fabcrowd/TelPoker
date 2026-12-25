import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Abi, Hex } from "viem";

const OUT_DIR = fileURLToPath(new URL("../../../contracts/out/", import.meta.url));
/** The admin pass is built apart from the table contracts (contracts/foundry.toml, profile `pass`). */
export const PASS_OUT_DIR = fileURLToPath(new URL("../../../contracts/pass/out/", import.meta.url));

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
const artifactSchema = z.object({
  abi: z.array(z.record(z.string(), z.unknown())),
  bytecode: z.object({ object: hex }),
});

export interface ContractArtifact {
  abi: Abi;
  bytecode: Hex;
}

export const CONTRACT_NAMES = ["ComplianceRegistry", "PlayerVault", "HandLedger"] as const;
export type ContractName = (typeof CONTRACT_NAMES)[number];

/** Reads one forge artifact; run `forge build` in contracts/ first (the table scripts do). */
export function loadContractArtifact(name: ContractName, outDir: string = OUT_DIR): ContractArtifact {
  const parsed = artifactSchema.parse(JSON.parse(readFileSync(`${outDir}${name}.sol/${name}.json`, "utf8")));
  return { abi: parsed.abi as unknown as Abi, bytecode: parsed.bytecode.object as Hex };
}

export function loadAllArtifacts(outDir: string = OUT_DIR): Record<ContractName, ContractArtifact> {
  return {
    ComplianceRegistry: loadContractArtifact("ComplianceRegistry", outDir),
    PlayerVault: loadContractArtifact("PlayerVault", outDir),
    HandLedger: loadContractArtifact("HandLedger", outDir),
  };
}
