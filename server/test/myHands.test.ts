import type { FastifyInstance } from "fastify";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { statsRepo } from "../src/repos/stats";
import { createRng, generateHand } from "../src/stats/synthetic";
import { addr, freshDb, TEST_ORIGIN, testConfig } from "./helpers";

interface Body {
  success: boolean;
  data?: any;
  meta?: any;
  error?: { code: string; message: string };
}

describe("GET /api/me/hands", () => {
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await freshDb();
  });
  beforeEach(async () => {
    await app?.close();
    app = await buildApp({ config: testConfig(), db });
  });
  afterAll(async () => {
    await app.close();
    await db.close();
  });

  async function signIn(): Promise<{ address: `0x${string}`; cookie: string }> {
    const account = privateKeyToAccount(generatePrivateKey());
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin: TEST_ORIGIN } });
    const message = (await post("/api/auth/challenge", { address: account.address })).json().data.message as string;
    const res = await post("/api/auth/verify", { message, signature: await account.signMessage({ message }) });
    const token = res.cookies.find((c) => c.name === "tp_session")?.value;
    return { address: account.address.toLowerCase() as `0x${string}`, cookie: `tp_session=${token}` };
  }

  const get = (query: string, cookie?: string) =>
    app.inject({ method: "GET", url: `/api/me/hands${query}`, headers: cookie === undefined ? {} : { cookie } });

  it("is for a signed-in player only", async () => {
    for (const cookie of [undefined, "tp_session=nothing"]) {
      const res = await get("", cookie);
      expect(res.statusCode).toBe(401);
      expect((res.json() as Body).error?.code).toBe("UNAUTHENTICATED");
    }
  });

  it("refuses a bad limit and a bad cursor", async () => {
    const { cookie } = await signIn();
    // Dates that survive a JavaScript round trip and that the database refuses.
    const dates = ["0000-01-01T00:00:00.000Z", "-000001-01-01T00:00:00.000Z", "+010000-01-01T00:00:00.000Z", "+275760-01-01T00:00:00.000Z"].map(
      (at) => `?before=${Buffer.from(`${at}|x`).toString("base64url")}`,
    );
    for (const query of ["?limit=0", "?limit=51", "?limit=1.5", "?limit=abc", "?before=", "?before=garbage", `?before=${"a".repeat(600)}`, "?before=a&before=b", ...dates]) {
      const res = await get(query, cookie);
      expect([query, res.statusCode]).toEqual([query, 400]);
      expect((res.json() as Body).error?.code).toBe("BAD_REQUEST");
    }
  });

  it("answers with the envelope, 20 hands by default, and a cursor to the rest", async () => {
    const { address, cookie } = await signIn();
    const empty = (await get("", cookie)).json() as Body;
    expect(empty).toEqual({ success: true, data: [], meta: { nextBefore: null } });

    const rng = createRng(7);
    const stats = statsRepo(db, new Set());
    for (let n = 1; n <= 23; n++) {
      const endedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, n));
      await stats.ingestHand(
        generateHand(rng, { handId: `2017:0xl:${n}`, tableId: "2017:0xl:1", endedAt, bigBlindWei: 10n ** 18n, players: [address, addr(900)] }),
        "chain",
      );
    }
    const first = (await get("", cookie)).json() as Body;
    expect(first.success).toBe(true);
    expect(first.data).toHaveLength(20);
    expect(Object.keys(first.data[0]).sort()).toEqual(
      ["bigBlindWei", "board", "endedAt", "handId", "handNumber", "holeCards", "netWei", "settleTxHash", "source", "tableId", "tableNumber"],
    );
    expect(first.data[0]).toMatchObject({ handNumber: "23", tableNumber: 1, bigBlindWei: "1000000000000000000", source: "chain" });
    expect(typeof first.data[0].netWei).toBe("string");
    expect(typeof first.meta.nextBefore).toBe("string");

    const rest = (await get(`?before=${encodeURIComponent(first.meta.nextBefore)}`, cookie)).json() as Body;
    expect(rest.data.map((h: { handNumber: string }) => h.handNumber)).toEqual(["3", "2", "1"]);
    expect(rest.meta.nextBefore).toBeNull();
    expect(((await get("?limit=50", cookie)).json() as Body).data).toHaveLength(23);
    expect(((await get("?limit=1", cookie)).json() as Body).data).toHaveLength(1);

    // The cursor of one player gives another nothing of theirs.
    const stranger = await signIn();
    expect(((await get(`?before=${first.meta.nextBefore}`, stranger.cookie)).json() as Body).data).toEqual([]);
  });

  it("gives each of two players in one hand their own row and cards only", async () => {
    const one = await signIn();
    const two = await signIn();
    const hand = generateHand(createRng(11), {
      handId: "2017:0xp:1",
      tableId: "2017:0xp:1",
      endedAt: new Date(Date.UTC(2026, 1, 1)),
      bigBlindWei: 10n ** 18n,
      players: [one.address, two.address],
    });
    const seatOf = (address: string): number => hand.seats.find((s) => s.player === address)!.seat;
    await statsRepo(db, new Set()).ingestHand(
      {
        ...hand,
        holes: new Map([
          [seatOf(one.address), [1, 2]],
          [seatOf(two.address), [3, 4]],
        ]),
      },
      "chain",
    );
    for (const [me, other, cards] of [
      [one, two, [1, 2]],
      [two, one, [3, 4]],
    ] as const) {
      const own = (await get("", me.cookie)).json() as Body;
      expect(own.data.map((h: { handId: string; holeCards: number[] }) => [h.handId, h.holeCards])).toEqual([["2017:0xp:1", cards]]);
      const asked = (await get(`?address=${other.address}`, me.cookie)).json() as Body;
      expect(asked).toEqual(own);
    }
  });

  it("allows 60 reads a minute per client", async () => {
    const { cookie } = await signIn();
    for (let n = 0; n < 60; n++) expect((await get("", cookie)).statusCode).toBe(200);
    const res = await get("", cookie);
    expect(res.statusCode).toBe(429);
    expect((res.json() as Body).error?.code).toBe("RATE_LIMITED");
  });
});
