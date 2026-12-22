import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { chainOf, fakeProvider } from "./fixtures";
import { answerSeedRequest, createSeedGate, type SeedOutcome } from "./seedFlow";

const request = { table: 1, handId: "7", seat: 2 };
const live = () => ({ send: vi.fn(), readyState: 1 });
const sent: SeedOutcome = { sent: true };

describe("seed gate", () => {
  it("clears its entry when an answer throws, so the next request for the hand is answered", async () => {
    const gate = createSeedGate();
    const first = await gate.run(request, live(), async () => { throw new Error("sign failed"); });
    expect(first?.sent).toBe(false);
    const second = await gate.run(request, live(), async () => sent);
    expect(second).toEqual(sent);
  });

  it("answers the same request again on a new connection, but not twice on the same connection", async () => {
    const gate = createSeedGate();
    const conn1 = live();
    const conn2 = live();
    expect(await gate.run(request, conn1, async () => sent)).toEqual(sent);
    expect(await gate.run(request, conn1, async () => sent)).toBeNull();
    expect(await gate.run(request, conn2, async () => sent)).toEqual(sent);
    expect(await gate.run(request, conn2, async () => sent)).toBeNull();
  });

  it("while the first answer is still polling, a request on a new connection takes over the socket and is not answered twice", async () => {
    const gate = createSeedGate();
    const conn1 = live();
    const conn2 = live();
    let release: () => void = () => undefined;
    const first = gate.run(request, conn1, (current) => new Promise<SeedOutcome>((resolve) => { release = () => { current.send("seed"); resolve(sent); }; }));
    expect(await gate.run(request, conn2, async () => sent)).toBeNull();
    release();
    await first;
    expect(conn2.send).toHaveBeenCalledWith("seed");
    expect(conn1.send).not.toHaveBeenCalled();
  });
});

describe("answerSeedRequest never throws", () => {
  it("returns sent false for a hand id that is not a number", async () => {
    const socket = live();
    const outcome = await answerSeedRequest({ request: { ...request, handId: "abc" }, chain: chainOf(fakeProvider({ openHand: 7n, phase: 1 })), sessionKey: generatePrivateKey(), socket });
    expect(outcome.sent).toBe(false);
    expect(socket.send).not.toHaveBeenCalled();
  });

  it("returns sent false when signing throws (an invalid session key)", async () => {
    const outcome = await answerSeedRequest({ request, chain: chainOf(fakeProvider({ openHand: 7n, phase: 1 })), sessionKey: `0x${"00".repeat(32)}`, socket: live() });
    expect(outcome.sent).toBe(false);
  });

  it("the real path: a dead connection answers nothing, then the same request on a live one is sent", async () => {
    const gate = createSeedGate();
    const chain = chainOf(fakeProvider({ openHand: 7n, phase: 1 }));
    const key = generatePrivateKey();
    const dead = { send: vi.fn(), readyState: 3 };
    const first = await gate.run(request, dead, (current) => answerSeedRequest({ request, chain, sessionKey: key, socket: current }));
    expect(first?.sent).toBe(false);
    expect(dead.send).not.toHaveBeenCalled();
    const open = live();
    const second = await gate.run(request, open, (current) => answerSeedRequest({ request, chain, sessionKey: key, socket: current }));
    expect(second).toEqual(sent);
    expect(open.send).toHaveBeenCalledTimes(1);
  });
});
