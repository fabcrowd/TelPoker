import { describe, expect, it } from "vitest";
import { HandWatcher } from "../../src/table/browser/handWatch.js";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("the hand watcher", () => {
  it("counts every hand a page shows while a slow re-sit blocks the run's tick", async () => {
    const pages = { a: null as string | null, b: null as string | null };
    const seen = new Set<string>();
    const watcher = new HandWatcher(async () => [pages.a, pages.b], seen, 5);
    watcher.start();
    // The "tick" is stuck in a re-sit for 150 ms; meanwhile the page moves through three hands, each shown for 30 ms.
    const slowResit = sleep(150);
    for (const id of ["7", "8", "9"]) {
      pages.a = id;
      pages.b = id;
      await sleep(30);
    }
    await slowResit;
    watcher.stop();
    expect([...seen].sort()).toEqual(["7", "8", "9"]);
  });

  it("ignores pages that show no hand, and survives a failed read", async () => {
    let calls = 0;
    const seen = new Set<string>();
    const watcher = new HandWatcher(async () => {
      calls += 1;
      if (calls === 1) throw new Error("page is navigating");
      return [null, "12"];
    }, seen, 5);
    watcher.start();
    await sleep(60);
    watcher.stop();
    expect([...seen]).toEqual(["12"]);
  });

  it("does not add hands after it is stopped", async () => {
    const page = { id: "1" };
    const seen = new Set<string>();
    const watcher = new HandWatcher(async () => [page.id], seen, 5);
    watcher.start();
    await sleep(30);
    watcher.stop();
    page.id = "2";
    await sleep(30);
    expect([...seen]).toEqual(["1"]);
  });
});
