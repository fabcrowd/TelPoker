import { describe, expect, it } from "vitest";
import { diffFeatures } from "../../src/features.js";
import { bn254GeneratorDoubled, buildPrecompileProbes } from "../../src/probes.js";

describe("probes", () => {
  it("2G on BN254 matches the published value", () => {
    const g = bn254GeneratorDoubled();
    expect(g.x).toBe(1368015179489954701390400359078579693043519447331113978918064868415326638035n);
    expect(g.y).toBe(9918110051302171585080402603319702774565515993150576347155970296011118125764n);
  });

  it("builds every precompile probe with an expected answer", async () => {
    const probes = await buildPrecompileProbes();
    expect(probes.map((p) => p.feature)).toEqual([
      "precompile.ecrecover",
      "precompile.sha256",
      "precompile.modexp",
      "precompile.bn254Add",
      "precompile.bn254Mul",
      "precompile.bn254Pairing",
      "precompile.blake2f",
      "precompile.p256verify",
    ]);
    for (const p of probes) expect(p.expected.length).toBeGreaterThan(2);
  });
});

describe("diffFeatures", () => {
  it("reports changed, new and missing features", () => {
    expect(diffFeatures({ a: "present" }, { a: "present" })).toEqual([]);
    expect(diffFeatures({ a: "absent" }, { a: "present" })).toHaveLength(1);
    expect(diffFeatures({ a: "present", b: "present" }, { a: "present" })).toHaveLength(1);
    expect(diffFeatures({ a: "present" }, { a: "present", c: "present" })).toHaveLength(1);
  });
});
