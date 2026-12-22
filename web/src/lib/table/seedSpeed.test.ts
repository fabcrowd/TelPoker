import { handLedgerAbi } from "@telcoinpoker/shared";
import { encodeFunctionResult } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { chainOf, fakeProvider } from "./fixtures";
import { answerSeedRequest } from "./seedFlow";

const request = { table: 1, handId: "7", seat: 2 };

function run(provider: Parameters<typeof chainOf>[0], deadlineMs = 60_000) {
  let clock = 0;
  const sleeps: number[] = [];
  const sent: string[] = [];
  const outcome = answerSeedRequest({
    request,
    chain: chainOf(provider),
    sessionKey: generatePrivateKey(),
    socket: { send: (d) => void sent.push(d) },
    deadlineMs,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  return { outcome, sleeps, sent };
}

describe("how fast a seed request is answered", () => {
  it("reads the chain once when the hand is open", async () => {
    const provider = fakeProvider({ openHand: 7n, phase: 1 });
    const { outcome, sent } = run(provider);
    expect(await outcome).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(provider.calls).toEqual(["eth_call"]);
  });

  it("tries again every 250 ms for the first 3 s, then every second, and stops 2 s before the deadline", async () => {
    const { outcome, sleeps, sent } = run(fakeProvider({ openHand: 0n, phase: 0 }), 10_000);
    expect((await outcome).sent).toBe(false);
    expect(sleeps).toEqual([...Array<number>(12).fill(250), ...Array<number>(5).fill(1000)]);
    expect(sent).toEqual([]);
  });

  it("refuses at once, signing nothing, when the chain shows the hand at another table", async () => {
    const elsewhere = {
      request: async () => encodeFunctionResult({ abi: handLedgerAbi, functionName: "handView", result: [1, 2, 255, 0n, 0, [], [], 0, 0] }),
    };
    const { outcome, sleeps, sent } = run(elsewhere);
    expect(await outcome).toMatchObject({ sent: false, reason: expect.stringContaining("does not show this hand as open") });
    expect(sleeps).toEqual([]);
    expect(sent).toEqual([]);
  });
});
