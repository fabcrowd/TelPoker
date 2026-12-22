import { describe, expect, it } from "vitest";
import { judgeReport } from "../../src/judge.js";

const report = (statuses: string[], extra: Record<string, unknown> = {}): unknown => ({
  testResults: [{ assertionResults: statuses.map((status) => ({ status })) }],
  ...extra,
});

describe("judgeReport", () => {
  it("passes a clean report", () => {
    const j = judgeReport(report(["passed", "passed"]));
    expect(j).toMatchObject({ ok: true, passed: 2, skipped: 0, failed: 0 });
  });

  it("fails on zero tests", () => {
    expect(judgeReport(report([])).ok).toBe(false);
    expect(judgeReport({ testResults: [] }).ok).toBe(false);
  });

  it("fails on a failed test", () => {
    expect(judgeReport(report(["passed", "failed"])).ok).toBe(false);
  });

  it.each(["skipped", "pending", "todo", "disabled"])("fails on a %s test", (status) => {
    const j = judgeReport(report(["passed", status]));
    expect(j.ok).toBe(false);
    expect(j.skipped).toBe(1);
  });

  it("fails when a test file failed to run", () => {
    expect(judgeReport(report(["passed"], { numFailedTestSuites: 1 })).ok).toBe(false);
  });

  it("fails on an unreadable report", () => {
    expect(judgeReport(undefined).ok).toBe(false);
    expect(judgeReport("nope").ok).toBe(false);
  });
});
