import { entrySchema, resultsFileSchema, type Entry, type ResultsFile } from "./results.js";
import { isVerifiableResultsFile, sha256Hex, type Verified } from "./verify.js";

export interface ReportInput {
  /** File name, such as read.json. */
  name: string;
  /** Raw file text: the hash is taken over exactly these bytes. */
  text: string;
}

function cell(text: string): string {
  return text.replace(/\|/g, "/").replace(/\r?\n/g, " ");
}

function groupOf(entry: Entry): string {
  return entry.id.split(".")[0] ?? entry.id;
}

function txCount(file: ResultsFile): number {
  return file.entries.reduce((total, e) => total + (e.txs?.length ?? 0), 0);
}

/**
 * Says what adiri:verify re-read. Only transactions are re-read from the chain; a file without any is covered by its hash.
 * The counts come from the same files the report loads, so they match what verify checked.
 */
function verificationLine(files: readonly ResultsFile[]): string {
  const total = files.reduce((n, file) => n + txCount(file), 0);
  const withTxs = files.filter((file) => txCount(file) > 0).length;
  const scope = total > 0 ? `(${total}, in ${withTxs} ${withTxs === 1 ? "file" : "files"}) ` : "";
  return `- Every transaction in the results files on this page ${scope}was re-read from the chain by adiri:verify; a results file with no transactions is recorded by its hash only; fork runs never reach this page.`;
}

function entryTable(entries: readonly Entry[]): string[] {
  const rows = [
    "| Measurement | Value | Unit | Sample size | Method | Conditions | Date |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const e of entries) {
    rows.push(`| ${cell(e.label)} | ${cell(e.value)} | ${cell(e.unit)} | ${e.sampleSize} | ${cell(e.method)} | ${cell(e.conditions)} | ${cell(e.date)} |`);
  }
  return rows;
}

function featureTable(features: ResultsFile["features"]): string[] {
  const rows = ["| Feature | Outcome |", "|---|---|"];
  for (const [name, outcome] of Object.entries(features).sort(([a], [b]) => a.localeCompare(b))) rows.push(`| ${cell(name)} | ${outcome} |`);
  return rows;
}

/**
 * Builds docs/benchmarks.md from real, verified results files. Throws on a file whose mode is not real, a file
 * whose sha256 is not in verified.json, or an entry without date, sampleSize or conditions.
 */
export function buildReport(inputs: readonly ReportInput[], verified: Verified, today: string): string {
  if (inputs.length === 0) throw new Error("No results files to report");
  const files: { name: string; file: ResultsFile }[] = [];
  for (const input of inputs) {
    if (!isVerifiableResultsFile(input.name)) throw new Error(`${input.name}: not a results file the report may read (a failed run or verified.json)`);
    const raw: unknown = JSON.parse(input.text);
    const mode = (raw as { mode?: unknown } | null)?.mode;
    if (mode !== "real") throw new Error(`${input.name}: mode is ${String(mode)}, only real results reach the report`);
    if (verified.files[input.name] !== sha256Hex(input.text)) throw new Error(`${input.name}: not verified (its sha256 is not in verified.json); run adiri:verify`);
    const entries = (raw as { entries?: unknown[] }).entries ?? [];
    for (const e of entries) {
      const o = e as Record<string, unknown>;
      for (const field of ["date", "sampleSize", "conditions"]) {
        if (o[field] === undefined || o[field] === null || o[field] === "") throw new Error(`${input.name}: entry ${String(o.id)} has no ${field}`);
      }
      entrySchema.parse(e);
    }
    files.push({ name: input.name, file: resultsFileSchema.parse(raw) });
  }

  const first = files[0]!.file;
  const lines: string[] = [
    "# Adiri benchmarks",
    "",
    `Generated ${today} from verified real runs of the Adiri live suites. Every number below carries its own date, sample size and conditions.`,
    "",
    `- These numbers were measured through the public RPC ${first.rpcUrl}, not through our own observer node. Public RPC load and rate limits affect them.`,
    "- Contract measurements use the bench probe contract, not the production contracts.",
    `- The harness sent at most ${first.rateLimitPerSecond} requests per second.`,
    `- Chain ID ${first.chainId}. Client version reported by the RPC: ${first.clientVersion}.`,
    verificationLine(files.map(({ file }) => file)),
    "",
  ];
  for (const { name, file } of files) {
    lines.push(`## Source ${name}`, "", `Suite ${file.suite}, run from ${file.startedAt} to ${file.finishedAt}.`, "");
    const groups = new Map<string, Entry[]>();
    for (const e of file.entries) groups.set(groupOf(e), [...(groups.get(groupOf(e)) ?? []), e]);
    for (const [group, entries] of groups) lines.push(`### ${group}`, "", ...entryTable(entries), "");
    if (Object.keys(file.features).length > 0) lines.push("### Feature probes", "", ...featureTable(file.features), "");
  }
  return `${lines.join("\n")}\n`;
}
