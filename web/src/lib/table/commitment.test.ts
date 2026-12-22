import { holeCommitment, holeSalt } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { compareCommitment, commitmentOf } from "./commitment";

const SEED = "0x1111111111111111111111111111111111111111111111111111111111111111" as const;

describe("hole commitment check", () => {
  const salt = holeSalt(SEED, 5n, 3);
  const posted = holeCommitment(SEED, 5n, 3, 10, 40);

  it("matches the shared helper's commitment", () => {
    expect(commitmentOf(5n, 3, [10, 40], salt)).toBe(posted);
    expect(compareCommitment(5n, 3, [10, 40], salt, posted)).toBe("match");
  });

  it("flags changed cards, a changed salt and a changed seat", () => {
    expect(compareCommitment(5n, 3, [10, 41], salt, posted)).toBe("mismatch");
    expect(compareCommitment(5n, 3, [10, 40], holeSalt(SEED, 6n, 3), posted)).toBe("mismatch");
    expect(compareCommitment(5n, 4, [10, 40], salt, posted)).toBe("mismatch");
  });

  it("reports unavailable when nothing was posted", () => {
    expect(compareCommitment(5n, 3, [10, 40], salt, undefined)).toBe("unavailable");
  });
});
