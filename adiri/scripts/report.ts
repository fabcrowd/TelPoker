import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReport } from "../src/report.js";
import { RESULTS_ROOT } from "../src/results.js";
import { isVerifiableResultsFile, verifiedSchema } from "../src/verify.js";

// Generates docs/benchmarks.md from verified real results. This is the one file the harness writes under docs/.
const OUTPUT = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), "docs", "benchmarks.md");

try {
  const dir = join(RESULTS_ROOT, "real");
  const verified = verifiedSchema.parse(JSON.parse(readFileSync(join(dir, "verified.json"), "utf8")));
  const names = readdirSync(dir).filter(isVerifiableResultsFile);
  const inputs = names.map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));
  const page = buildReport(inputs, verified, new Date().toISOString().slice(0, 10));
  writeFileSync(OUTPUT, page, "utf8");
  process.stdout.write(`ADIRI report: wrote ${OUTPUT} from ${names.length} files\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "report failed"}\n`);
  process.exitCode = 1;
}
