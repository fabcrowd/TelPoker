import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CLEAR_SEATS_HELP, clearSeatsOptions } from "../../src/launch/clearSeatsPlan.js";
import { newForkDir, REPO_ROOT } from "../../src/launch/paths.js";

const forkDir = newForkDir();
const flags = (over: Record<string, string | null> = {}): Map<string, string> => {
  const all: Record<string, string | null> = { "--server-stopped": "", "--fork": forkDir, ...over };
  return new Map(Object.entries(all).filter((e): e is [string, string] => e[1] !== null));
};

describe("the arguments of launch:clear-seats", () => {
  it("takes the current record and keys and waits 20 minutes by default", () => {
    const options = clearSeatsOptions(flags());
    expect(options).toMatchObject({ dryRun: false, maxWaitMinutes: 20 });
    expect(options.target).toMatchObject({ mode: "fork", keyDir: join(forkDir, "keys"), recordFile: join(forkDir, "deployment.adiri.json") });
  });

  it("takes an earlier record and its key folder", () => {
    const record = join(forkDir, "deployment.adiri.77.json");
    const dir = join(forkDir, "keys-first");
    const options = clearSeatsOptions(flags({ "--record": record, "--dir": dir, "--dry-run": "", "--max-wait-minutes": "3" }));
    expect(options).toMatchObject({ dryRun: true, maxWaitMinutes: 3 });
    expect(options.target).toMatchObject({ mode: "fork", keyDir: resolve(dir), recordFile: resolve(record) });
  });

  it("takes a key folder and a record on the real chain", () => {
    const dir = resolve(REPO_ROOT, "..", "keys-old");
    expect(clearSeatsOptions(flags({ "--fork": null, "--dir": dir })).target).toMatchObject({ mode: "real", keyDir: dir });
  });

  it.each<[string, Record<string, string | null>, RegExp, string]>([
    ["no word on the server", { "--server-stopped": null }, /--server-stopped/, "--server-stopped"],
    ["a wait of no minutes", { "--max-wait-minutes": "0" }, /--max-wait-minutes needs a whole number/, "--max-wait-minutes"],
    ["a wait that is not a number", { "--max-wait-minutes": "1.5" }, /--max-wait-minutes needs a whole number/, "--max-wait-minutes"],
    ["a fork run with keys from outside its folder", { "--dir": resolve(REPO_ROOT, "..", "keys-old") }, /--dir with --fork must be inside the fork folder/, "--dir"],
    ["a fork run whose --dir climbs out of its folder with ..", { "--dir": `${forkDir}/../keys-old` }, /--dir with --fork must be inside the fork folder/, "--dir"],
  ])("refuses %s, and the help text names the argument", (_label, over, message, named) => {
    expect(() => clearSeatsOptions(flags(over))).toThrow(message);
    expect(CLEAR_SEATS_HELP.join("\n")).toContain(named);
  });
});
