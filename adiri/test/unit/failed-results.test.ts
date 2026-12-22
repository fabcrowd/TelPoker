import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { FALLBACK_FAILURE, IN_PROGRESS, finishRun, runComplete, worthWriting, writeInProgress, type RunWriter } from "../../src/finish.js";
import { readPinned, writePinned } from "../../src/features.js";
import { buildReport } from "../../src/report.js";
import { createRecorder, resultsFileSchema, type TxRecord } from "../../src/results.js";
import { isVerifiableResultsFile, sha256Hex, type Verified } from "../../src/verify.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "adiri-failed-"));
  dirs.push(d);
  return d;
};

const hash = `0x${"ab".repeat(32)}`;
const tx: TxRecord = {
  hash,
  from: "0x1111111111111111111111111111111111111111",
  to: "0x2222222222222222222222222222222222222222",
  nonce: 0,
  gasUsed: "21000",
  effectiveGasPrice: "7",
  blockNumber: "5",
  transactionIndex: 0,
  status: "success",
};

function recorderIn(dir: string, key?: string) {
  return createRecorder({ mode: "real", suite: "funded", chainId: 1, rpcUrl: "http://x", testAddress: tx.from, dir, ...(key !== undefined ? { key } : {}) });
}

describe("failed runs", () => {
  it("an incomplete run writes only funded.failed.json and leaves a pre-existing funded.json byte-identical", () => {
    const dir = tmp();
    mkdirSync(join(dir, "real"), { recursive: true });
    const good = `${JSON.stringify({ keep: "this exact text" })}\n`;
    writeFileSync(join(dir, "real", "funded.json"), good, "utf8");
    const recorder = recorderIn(dir);
    recorder.record({ id: "a.b", label: "L", value: 1, unit: "x", sampleSize: 1, method: "m", conditions: "c", txs: [tx] });
    const path = recorder.flush({ failed: { failure: "boom", sentButUnconfirmed: [{ hash, nonce: 3 }], confirmed: [tx] } });
    expect(path).toBe(recorder.failedPath());
    expect(path).toMatch(/funded\.[0-9TZ-]+\.failed\.json$/);
    expect(readFileSync(join(dir, "real", "funded.json"), "utf8")).toBe(good);
    const written = resultsFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    expect(written.failure).toBe("boom");
    expect(written.sentButUnconfirmed).toEqual([{ hash, nonce: 3 }]);
    expect(written.entries[0]?.txs?.[0]?.hash).toBe(hash);
  });

  it("a completed run writes funded.json and no failed file", () => {
    const dir = tmp();
    const recorder = recorderIn(dir);
    recorder.record({ id: "a.b", label: "L", value: 1, unit: "x", sampleSize: 1, method: "m", conditions: "c" });
    expect(recorder.flush()).toBe(join(dir, "real", "funded.json"));
    expect(existsSync(recorder.failedPath())).toBe(false);
  });

  it("an empty recorder never produces funded.json", () => {
    const dir = tmp();
    expect(() => recorderIn(dir).flush()).toThrow(/no entries/);
    expect(existsSync(join(dir, "real", "funded.json"))).toBe(false);
  });

  it("the key check applies to the failed file too", () => {
    const dir = tmp();
    const key = generatePrivateKey();
    const recorder = recorderIn(dir, key);
    expect(() => recorder.flush({ failed: { failure: `leaked ${key}`, sentButUnconfirmed: [], confirmed: [] } })).toThrow(/test key/);
    expect(existsSync(recorder.failedPath())).toBe(false);
  });
});

describe("verify and report ignore failed files", () => {
  it("only real result files are verifiable", () => {
    expect(isVerifiableResultsFile("funded.json")).toBe(true);
    expect(isVerifiableResultsFile("read.json")).toBe(true);
    expect(isVerifiableResultsFile("funded.failed.json")).toBe(false);
    expect(isVerifiableResultsFile("funded.2026-12-20T22-59-47-123Z.failed.json")).toBe(false);
    expect(isVerifiableResultsFile("verified.json")).toBe(false);
    expect(isVerifiableResultsFile("notes.txt")).toBe(false);
    expect(isVerifiableResultsFile("play.resume.2026-12-22T01-59-20-043Z.json")).toBe(false);
    expect(isVerifiableResultsFile("play.json")).toBe(false);
    expect(isVerifiableResultsFile("table.2026-12-21T21-05-59-232Z.json")).toBe(false);
    expect(isVerifiableResultsFile("table.json")).toBe(false);
  });

  it("buildReport refuses a failed file even when its hash is listed", () => {
    const text = JSON.stringify({ mode: "real", entries: [] });
    const verified: Verified = { verifiedAt: "x", rpcUrl: "x", chainId: 1, transactionsChecked: 0, files: { "funded.failed.json": sha256Hex(text) } };
    expect(() => buildReport([{ name: "funded.failed.json", text }], verified, "2026-12-20")).toThrow(/not a results file/);
  });
});

const state = { confirmed: [tx], sentButUnconfirmed: [{ hash, nonce: 1 }] };

describe("in-progress file and run end", () => {
  it("an in-progress file exists after a partial run, with this run's transactions", () => {
    const dir = tmp();
    const recorder = recorderIn(dir);
    expect(writeInProgress(recorder, { confirmed: [], sentButUnconfirmed: [] })).toBeUndefined();
    expect(existsSync(recorder.failedPath())).toBe(false);
    writeInProgress(recorder, state);
    const written = resultsFileSchema.parse(JSON.parse(readFileSync(recorder.failedPath(), "utf8")));
    expect(written.failure).toBe(IN_PROGRESS);
    expect(written.confirmedTransactions?.[0]?.hash).toBe(hash);
    expect(written.sentButUnconfirmed).toEqual([{ hash, nonce: 1 }]);
  });

  it("the in-progress file is gone after a completed run, which writes funded.json", () => {
    const dir = tmp();
    const recorder = recorderIn(dir);
    recorder.record({ id: "a.b", label: "L", value: 1, unit: "x", sampleSize: 1, method: "m", conditions: "c" });
    writeInProgress(recorder, state);
    const path = finishRun(recorder, { ...state, completed: true, failure: "" });
    expect(path).toBe(join(dir, "real", "funded.json"));
    expect(existsSync(recorder.failedPath())).toBe(false);
  });

  it("an older run's failed file is never touched by a later run", () => {
    const dir = tmp();
    const older = recorderIn(dir);
    older.record({ id: "a.b", label: "L", value: 1, unit: "x", sampleSize: 1, method: "m", conditions: "c" });
    older.flush({ failed: { failure: "older failure", ...state } });
    const before = readFileSync(older.failedPath(), "utf8");
    for (const t = Date.now(); Date.now() === t; ) { /* the run start has millisecond resolution: let the clock move on */ }
    const later = createRecorder({ mode: "real", suite: "funded", chainId: 1, rpcUrl: "http://x", testAddress: tx.from, dir });
    later.record({ id: "a.b", label: "L", value: 1, unit: "x", sampleSize: 1, method: "m", conditions: "c" });
    const laterPath = later.failedPath();
    writeInProgress(later, state);
    finishRun(later, { ...state, completed: true, failure: "" });
    expect(laterPath === older.failedPath() ? "same" : "different").toBe("different");
    expect(readFileSync(older.failedPath(), "utf8")).toBe(before);
  });

  it("a run that sent nothing and recorded nothing writes nothing", () => {
    const dir = tmp();
    const recorder = recorderIn(dir);
    expect(worthWriting({ confirmed: [], sentButUnconfirmed: [] }, 0)).toBe(false);
    expect(finishRun(recorder, { completed: false, failure: "x", confirmed: [], sentButUnconfirmed: [] })).toBeUndefined();
    expect(existsSync(join(dir, "real"))).toBe(false);
    expect(worthWriting({ confirmed: [], sentButUnconfirmed: [] }, 1)).toBe(true);
  });
});

function throwingWriter(failures: number): { writer: RunWriter; calls: { failed: string | undefined }[] } {
  const calls: { failed: string | undefined }[] = [];
  let remaining = failures;
  const writer: RunWriter = {
    entryCount: () => 1,
    flush: (options) => {
      calls.push({ failed: options?.failed?.failure });
      if (remaining > 0) {
        remaining -= 1;
        throw new Error("disk full");
      }
      return "written";
    },
  };
  return { writer, calls };
}

describe("a failed flush loses nothing", () => {
  it("when the completed flush throws, this run's failed file is written and the error is rethrown", () => {
    const { writer, calls } = throwingWriter(1);
    expect(() => finishRun(writer, { ...state, completed: true, failure: "" })).toThrow(/disk full/);
    expect(calls).toEqual([{ failed: undefined }, { failed: FALLBACK_FAILURE }]);
  });
  it("when the failed flush throws, it retries once with the fixed failure text", () => {
    const { writer, calls } = throwingWriter(1);
    expect(finishRun(writer, { ...state, completed: false, failure: "some test failed with secret text" })).toBe("written");
    expect(calls).toEqual([{ failed: "some test failed with secret text" }, { failed: FALLBACK_FAILURE }]);
    expect(FALLBACK_FAILURE).not.toMatch(/secret|disk full/);
  });
  it("when the retry also throws, the error surfaces", () => {
    const { writer } = throwingWriter(2);
    expect(() => finishRun(writer, { ...state, completed: false, failure: "x" })).toThrow(/disk full/);
  });
});

describe("the completed gate", () => {
  it("needs every test to have passed", () => {
    expect(runComplete(14, 14, false)).toBe(true);
    expect(runComplete(13, 14, false)).toBe(false);
    expect(runComplete(14, 14, true)).toBe(false);
    expect(runComplete(0, 0, false)).toBe(false);
  });
});

describe("the funded pin file is created exclusively", () => {
  it("never overwrites a file that appeared during the run", () => {
    const dir = tmp();
    const path = join(dir, "features.funded.json");
    writePinned({ a: "present" }, path, true);
    expect(() => writePinned({ a: "absent" }, path, true)).toThrow(/EEXIST/);
    expect(readPinned(path)).toEqual({ a: "present" });
    writePinned({ a: "absent" }, path);
    expect(readPinned(path)).toEqual({ a: "absent" });
  });
});
