import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { DEPLOYMENT_REVISION, loadCurrentDeploymentRecord, loadDeploymentRecord, loadRescueRecord, loadEarlierVault, revisionRefusal, writeDeploymentFile } from "../../src/table/deployFile.js";
import { parsePlayArgs } from "../../src/table/browser/playOptions.js";

const REGISTRY = "0x247bc9e37c50362a98918234961262ad990fe215";
const VAULT = "0x9cb9277f1360fe0f08ab749a47ec4551a068d62c";
const LEDGER = "0x31d5371ea9d60eed9d00858eedc6d38c66d18792";
const CHECKSUMMED_VAULT = getAddress(VAULT);
const dir = mkdtempSync(join(tmpdir(), "adiri-revision-"));
const resultsRoot = join(dir, "results");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const writeRaw = (runId: string, body: Record<string, unknown>): void => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${runId}.deployment.json`), JSON.stringify({ registry: REGISTRY, vault: VAULT, ledger: LEDGER, table: 1, ...body }));
};

describe("contract revision of a run's deployment record", () => {
  it("a record written now carries revision 4", () => {
    writeDeploymentFile("new-run", { registry: REGISTRY, vault: VAULT, ledger: LEDGER, table: 1, deploymentBlock: 5n }, dir);
    expect(DEPLOYMENT_REVISION).toBe(4);
    const record = loadDeploymentRecord("new-run", "fork", dir, resultsRoot);
    expect(record.revision).toBe(4);
    expect(revisionRefusal(record, "new-run")).toBeNull();
    expect(loadCurrentDeploymentRecord("new-run", "fork", dir, resultsRoot).ledger.toLowerCase()).toBe(LEDGER);
  });

  it("resume and rescue refuse a record without the revision, with the reason and what is still withdrawable", () => {
    writeRaw("old-run", { deploymentBlock: "5" });
    const message = revisionRefusal(loadDeploymentRecord("old-run", "fork", dir, resultsRoot), "old-run");
    expect(message).toContain("old-run");
    expect(message).toContain("earlier revision");
    expect(message).toContain("cannot drive");
    expect(message).toContain("withdrawable by their owners");
    expect(() => loadCurrentDeploymentRecord("old-run", "fork", dir, resultsRoot)).toThrow(/earlier revision/);
  });

  it("refuses a run record of revision 2, because a resume plays hands", () => {
    writeRaw("rev2", { revision: 2 });
    expect(revisionRefusal(loadDeploymentRecord("rev2", "fork", dir, resultsRoot), "rev2")).toContain("earlier revision");
    expect(() => loadCurrentDeploymentRecord("rev2", "fork", dir, resultsRoot)).toThrow(/earlier revision/);
  });

  it("resumes a run of revision 3, whose rules the server still plays", () => {
    writeRaw("rev3", { revision: 3 });
    expect(loadCurrentDeploymentRecord("rev3", "fork", dir, resultsRoot).revision).toBe(3);
  });

  it("lets the rescue work on a run of revision 2, 3 or 4, and on no other", () => {
    writeRaw("rescue2", { revision: 2 });
    writeRaw("rescue3", { revision: 3 });
    writeRaw("rescue4", { revision: 4 });
    expect(loadRescueRecord("rescue4", "fork", dir, resultsRoot).revision).toBe(4);
    writeRaw("rescue1", { revision: 1 });
    writeRaw("rescue0", {});
    expect(loadRescueRecord("rescue2", "fork", dir, resultsRoot).ledger.toLowerCase()).toBe(LEDGER);
    expect(loadRescueRecord("rescue3", "fork", dir, resultsRoot).ledger.toLowerCase()).toBe(LEDGER);
    expect(() => loadRescueRecord("rescue1", "fork", dir, resultsRoot)).toThrow(/earlier revision/);
    expect(() => loadRescueRecord("rescue0", "fork", dir, resultsRoot)).toThrow(/earlier revision/);
  });

  it("refuses a record of another revision number too", () => {
    writeRaw("rev1", { revision: 1 });
    expect(() => loadCurrentDeploymentRecord("rev1", "fork", dir, resultsRoot)).toThrow(/earlier revision/);
  });
});

describe("--earlier", () => {
  it("reads only the public deployment record and names its vault", () => {
    writeRaw("old-run", {});
    expect(loadEarlierVault("old-run", dir)).toBe(CHECKSUMMED_VAULT);
  });

  it("fails when the run has no deployment record", () => {
    expect(() => loadEarlierVault("never-ran", dir)).toThrow(/no public deployment record/);
  });

  it("parses with a fresh deployment and with --resume, and rejects a missing or malformed id", () => {
    const load = (id: string): `0x${string}` => loadEarlierVault(id, dir);
    expect(parsePlayArgs(["--earlier", "old-run"], load).earlier).toEqual({ runId: "old-run", vault: CHECKSUMMED_VAULT });
    expect(parsePlayArgs(["real", "--resume", "new-run", "--earlier", "old-run"], load)).toMatchObject({ mode: "real", resume: "new-run", earlier: { runId: "old-run" } });
    expect(parsePlayArgs([], load).earlier).toBeUndefined();
    expect(() => parsePlayArgs(["--earlier"], load)).toThrow(/--earlier needs/);
    expect(() => parsePlayArgs(["--earlier", "../x"], load)).toThrow(/--earlier needs/);
    expect(() => parsePlayArgs(["--earlier", "never-ran"], load)).toThrow(/no public deployment record/);
  });
});
