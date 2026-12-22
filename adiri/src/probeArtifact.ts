import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Abi, Hex } from "viem";

export const PROBE_ARTIFACT_PATH = fileURLToPath(new URL("../../contracts/out/AdiriProbe.sol/AdiriProbe.json", import.meta.url));

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
const artifactSchema = z.object({
  abi: z.array(z.record(z.string(), z.unknown())),
  bytecode: z.object({ object: hex }),
  deployedBytecode: z.object({ object: hex }),
});

export interface ProbeArtifact {
  abi: Abi;
  bytecode: Hex;
  deployedBytecode: Hex;
}

/** Reads the forge artifact; run `forge build` in contracts/ first (scripts/run-live.ts does). */
export function loadProbeArtifact(path: string = PROBE_ARTIFACT_PATH): ProbeArtifact {
  const parsed = artifactSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  return {
    abi: parsed.abi as unknown as Abi,
    bytecode: parsed.bytecode.object as Hex,
    deployedBytecode: parsed.deployedBytecode.object as Hex,
  };
}
