import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { featureOutcome, type FeatureOutcome } from "./results.js";

export const FEATURES_PATH = fileURLToPath(new URL("../expected/features.json", import.meta.url));

const pinnedSchema = z.record(z.string(), featureOutcome);

export function readPinned(path: string = FEATURES_PATH): Record<string, FeatureOutcome> | undefined {
  if (!existsSync(path)) return undefined;
  return pinnedSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

/** `exclusive` fails if the file exists, so a pin that appeared during the run is never overwritten. */
export function writePinned(features: Readonly<Record<string, FeatureOutcome>>, path: string = FEATURES_PATH, exclusive = false): void {
  const sorted = Object.fromEntries(Object.entries(features).sort(([a], [b]) => a.localeCompare(b)));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`, { encoding: "utf8", flag: exclusive ? "wx" : "w" });
}

/** Every difference between observed and pinned features; an empty list means they are equal. */
export function diffFeatures(observed: Readonly<Record<string, FeatureOutcome>>, expected: Readonly<Record<string, FeatureOutcome>>): string[] {
  const problems: string[] = [];
  for (const [name, outcome] of Object.entries(observed)) {
    const pinned = expected[name];
    if (pinned === undefined) problems.push(`${name}: observed ${outcome}, not in the pinned list`);
    else if (pinned !== outcome) problems.push(`${name}: observed ${outcome}, pinned ${pinned}`);
  }
  for (const name of Object.keys(expected)) {
    if (!(name in observed)) problems.push(`${name}: pinned but not observed`);
  }
  return problems;
}
