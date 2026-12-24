import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { adminPassAbi, complianceRegistryAbi, handLedgerAbi, playerVaultAbi } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const contractsDir = join(here, "..", "..", "..", "contracts");
const outDir = join(contractsDir, "out");
// The admin pass is built apart from the table contracts: `FOUNDRY_PROFILE=pass forge build` in contracts/.
const passOutDir = join(contractsDir, "pass", "out");
const srcDir = join(here, "..", "src", "contracts");
const haveArtifacts = existsSync(join(outDir, "HandLedger.sol", "HandLedger.json")) && existsSync(join(passOutDir, "AdminPass.sol", "AdminPass.json"));

const CASES = [
  { name: "ComplianceRegistry", file: "complianceRegistry.ts", abi: complianceRegistryAbi },
  { name: "PlayerVault", file: "playerVault.ts", abi: playerVaultAbi },
  { name: "HandLedger", file: "handLedger.ts", abi: handLedgerAbi },
  { name: "AdminPass", file: "adminPass.ts", abi: adminPassAbi, out: passOutDir },
];

describe("committed contract ABIs", () => {
  if (!haveArtifacts) {
    it.skip("contracts/out or contracts/pass/out is absent: run `forge build` and `FOUNDRY_PROFILE=pass forge build` in contracts/ to check the committed ABIs", () => {});
    return;
  }
  for (const { name, file, abi, out = outDir } of CASES) {
    it(`${name} equals the forge artifact`, () => {
      const artifact = JSON.parse(readFileSync(join(out, `${name}.sol`, `${name}.json`), "utf8")) as { abi: unknown };
      expect(abi, `run npm run gen-abi -w @telcoinpoker/shared to refresh ${file}`).toEqual(artifact.abi);
    });
    it(`${name} file text equals what the generator writes`, () => {
      const artifact = JSON.parse(readFileSync(join(out, `${name}.sol`, `${name}.json`), "utf8")) as { abi: unknown };
      const text = readFileSync(join(srcDir, file), "utf8");
      expect(text).toContain(JSON.stringify(artifact.abi, null, 2));
    });
  }
});
