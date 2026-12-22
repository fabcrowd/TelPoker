import { pokerDomain, seedTypes } from "@telcoinpoker/shared";
import { recoverTypedDataAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { CONFIG, LEDGER, chainOf, fakeProvider } from "./fixtures";
import { answerSeedRequest, createSeedGate } from "./seedFlow";

const request = { table: 1, handId: "7", seat: 2 };

function fakeSocket() {
  const sent: string[] = [];
  return { sent, send: (d: string) => void sent.push(d) };
}

describe("answerSeedRequest", () => {
  it("signs and sends a seed when the chain shows the hand open for the table", async () => {
    const key = generatePrivateKey();
    const socket = fakeSocket();
    const outcome = await answerSeedRequest({ request, chain: chainOf(fakeProvider({ openHand: 7n, phase: 1 })), sessionKey: key, socket });
    expect(outcome).toEqual({ sent: true });
    const msg = JSON.parse(socket.sent[0] ?? "{}") as { type: string; playerSeed: `0x${string}`; signature: `0x${string}`; seat: number };
    expect(msg.type).toBe("seed");
    expect(msg.seat).toBe(2);
    const signer = await recoverTypedDataAddress({
      domain: pokerDomain(CONFIG.chainId, LEDGER),
      types: seedTypes,
      primaryType: "Seed",
      message: { table: 1, handId: 7n, seat: 2, playerSeed: msg.playerSeed },
      signature: msg.signature,
    });
    expect(signer).toBe(privateKeyToAccount(key).address);
  });

  it("sends nothing when the chain shows a different open hand", async () => {
    const socket = fakeSocket();
    const outcome = await answerSeedRequest({ request, chain: chainOf(fakeProvider({ openHand: 6n, phase: 1 })), sessionKey: generatePrivateKey(), socket });
    expect(outcome.sent).toBe(false);
    expect(socket.sent).toEqual([]);
  });

  it("sends nothing when no hand is open or the hand is past the seed round", async () => {
    for (const chain of [{ openHand: 0n, phase: 0 }, { openHand: 7n, phase: 4 }]) {
      const socket = fakeSocket();
      const outcome = await answerSeedRequest({ request, chain: chainOf(fakeProvider(chain)), sessionKey: generatePrivateKey(), socket });
      expect(outcome.sent).toBe(false);
      expect(socket.sent).toEqual([]);
    }
  });

  it("sends nothing when the wallet cannot read the chain", async () => {
    const socket = fakeSocket();
    const provider = { request: async () => Promise.reject(new Error("offline")) };
    const outcome = await answerSeedRequest({ request, chain: chainOf(provider), sessionKey: generatePrivateKey(), socket });
    expect(outcome.sent).toBe(false);
    expect(socket.sent).toEqual([]);
  });
});

describe("answerSeedRequest polls a lagging node", () => {
  const FAR = 10 * 60 * 1000;

  it("sends one seed after two 'not open' answers are followed by 'open'", async () => {
    const chainState = { openHand: 0n, phase: 0 };
    const socket = fakeSocket();
    let sleeps = 0;
    const outcome = await answerSeedRequest({
      request,
      chain: chainOf(fakeProvider(chainState)),
      sessionKey: generatePrivateKey(),
      socket,
      deadlineMs: FAR,
      now: () => 0,
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 2) Object.assign(chainState, { openHand: 7n, phase: 1 });
      },
    });
    expect(outcome).toEqual({ sent: true });
    expect(sleeps).toBe(2);
    expect(socket.sent).toHaveLength(1);
  });

  it("sends nothing and gives the notice when the hand never opens before the deadline", async () => {
    const socket = fakeSocket();
    let clock = 0;
    const outcome = await answerSeedRequest({
      request,
      chain: chainOf(fakeProvider({ openHand: 6n, phase: 1 })),
      sessionKey: generatePrivateKey(),
      socket,
      deadlineMs: 20_000,
      now: () => clock,
      sleep: async (ms) => void (clock += ms),
    });
    expect(outcome.sent).toBe(false);
    expect(outcome).toMatchObject({ reason: expect.stringContaining("does not show this hand as open") });
    expect(socket.sent).toEqual([]);
    expect(clock).toBeLessThan(20_000);
  });

  it("does not poll when the hand is open but already past the seed round", async () => {
    let sleeps = 0;
    const outcome = await answerSeedRequest({
      request,
      chain: chainOf(fakeProvider({ openHand: 7n, phase: 4 })),
      sessionKey: generatePrivateKey(),
      socket: fakeSocket(),
      deadlineMs: FAR,
      now: () => 0,
      sleep: async () => void (sleeps += 1),
    });
    expect(outcome.sent).toBe(false);
    expect(sleeps).toBe(0);
  });
});

describe("createSeedGate", () => {
  it("answers a replayed request once, and sends the seed on the newest connection", async () => {
    const gate = createSeedGate();
    const first = fakeSocket();
    const second = fakeSocket();
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((r) => (release = r));
    let answers = 0;
    const answer = async (current: { send(d: string): void }) => {
      answers += 1;
      await waiting;
      current.send("seed");
      return { sent: true } as const;
    };
    const run1 = gate.run(request, first, answer);
    const replay = await gate.run(request, second, answer);
    expect(replay).toBeNull();
    release();
    expect(await run1).toEqual({ sent: true });
    expect(answers).toBe(1);
    expect(first.sent).toEqual([]);
    expect(second.sent).toEqual(["seed"]);
    expect(await gate.run(request, second, answer)).toBeNull();
  });

  it("lets a failed answer be retried when the server asks again", async () => {
    const gate = createSeedGate();
    const failing = async () => ({ sent: false, reason: "no" }) as const;
    expect(await gate.run(request, fakeSocket(), failing)).toEqual({ sent: false, reason: "no" });
    expect(await gate.run(request, fakeSocket(), async () => ({ sent: true }) as const)).toEqual({ sent: true });
  });
});


describe("seed answer on a dead connection", () => {
  it("does not report a seed as sent when the socket is not open, so the next request on the new connection answers it", async () => {
    const { createSeedGate } = await import("./seedFlow");
    const gate = createSeedGate();
    const request = { table: 1, handId: "5", seat: 0 };
    const dead = { send: vi.fn(), readyState: 3 };
    const outcome = await gate.run(request, dead, async (current) => {
      expect(current.readyState).toBe(3);
      return { sent: false, reason: "The connection to the table dropped before the seed could be sent. It is asked for again when you reconnect." };
    });
    expect(outcome?.sent).toBe(false);
    // The gate forgot the failed attempt: a fresh request is answered, not swallowed.
    const again = await gate.run(request, { send: vi.fn(), readyState: 1 }, async () => ({ sent: true }));
    expect(again).toEqual({ sent: true });
  });
});

describe("answerSeedRequest on a closed socket", () => {
  it("sends nothing and says so when the socket is not open", async () => {
    const socket = { sent: [] as string[], send: (d: string) => void socket.sent.push(d), readyState: 3 };
    const outcome = await answerSeedRequest({ request, chain: chainOf(fakeProvider({ openHand: 7n, phase: 1 })), sessionKey: generatePrivateKey(), socket });
    expect(outcome.sent).toBe(false);
    expect(socket.sent).toEqual([]);
  });
});
