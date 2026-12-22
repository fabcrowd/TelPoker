import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";
import type { ChainReader } from "../../src/table/browser/chainView.js";
import { Orchestrator } from "../../src/table/browser/orchestrator.js";
import { newStats, type RunEnv } from "../../src/table/browser/runTypes.js";

/** One player page that shows `shown.hand`, at a table whose chain has no hand open. */
function table() {
  const shown = { hand: "none" };
  const snap = { hand: "none", cards: [], seats: [], bar: {}, resultHand: null, bodyText: "" };
  const page = { evaluate: async (js: string) => (js.includes("[data-testid=hand-number]") ? shown.hand : snap) } as unknown as Page;
  const reader = { client: { readContract: async () => 0n }, deployment: { ledger: "0x", table: 1 } } as unknown as ChainReader;
  const stats = newStats();
  const orch = new Orchestrator({ players: [{ index: 0, label: "player0", page }], spectator: page, reader, print: () => undefined } as unknown as RunEnv, stats, "calm");
  orch.resitter.enabled = false;
  return { shown, stats, orch };
}
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("hands between two parts of a run", () => {
  it("counts a hand the server opens after the play loop ended, while the run still finishes a re-sit", async () => {
    const { shown, stats, orch } = table();
    await orch.run(() => true);
    shown.hand = "42";
    await wait(700);
    orch.stopWatching();
    expect([...stats.handsSeen]).toEqual(["42"]);
  });

  it("counts nothing once the run stopped watching", async () => {
    const { shown, stats, orch } = table();
    await orch.run(() => true);
    orch.stopWatching();
    shown.hand = "43";
    await wait(700);
    expect(stats.handsSeen.size).toBe(0);
  });
});
