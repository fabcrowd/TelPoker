import { z } from "zod";

const reportSchema = z.object({
  numFailedTestSuites: z.number().optional(),
  testResults: z
    .array(
      z.object({
        name: z.string().optional(),
        status: z.string().optional(),
        assertionResults: z.array(z.object({ status: z.string() })),
      }),
    )
    .default([]),
});

export interface Judgement {
  ok: boolean;
  total: number;
  passed: number;
  failed: number;
  /** Skipped, pending, todo and disabled tests together: none are allowed. */
  skipped: number;
  reasons: string[];
}

/** Decides a vitest JSON report: fails on zero tests, any failed test, any skipped, pending or todo test. */
export function judgeReport(report: unknown): Judgement {
  const parsed = reportSchema.safeParse(report);
  if (!parsed.success) {
    return { ok: false, total: 0, passed: 0, failed: 0, skipped: 0, reasons: ["the vitest report could not be read"] };
  }
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const file of parsed.data.testResults) {
    for (const test of file.assertionResults) {
      if (test.status === "passed") passed += 1;
      else if (test.status === "failed") failed += 1;
      else skipped += 1;
    }
  }
  const total = passed + failed + skipped;
  const reasons: string[] = [];
  if (total === 0) reasons.push("no tests ran");
  if (failed > 0) reasons.push(`${failed} test(s) failed`);
  if (skipped > 0) reasons.push(`${skipped} test(s) skipped, pending or todo`);
  const failedSuites = parsed.data.numFailedTestSuites ?? 0;
  if (failedSuites > 0 && failed === 0) reasons.push(`${failedSuites} test file(s) failed to run`);
  return { ok: reasons.length === 0, total, passed, failed, skipped, reasons };
}
