// A seat carries its player's chosen portrait, and a change reaches the table without a restart (PLAN 3.11).
import type { FastifyInstance } from "fastify";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { authRepo } from "../../src/repos/auth";
import { playersRepo } from "../../src/repos/players";
import { TableHub } from "../../src/table/hub";
import { identityFrom } from "../../src/table/service";
import type { TableLoop } from "../../src/table/tableLoop";
import type { Identity } from "../../src/table/types";
import { LEDGER } from "./fakeLedger";
import { setup, until, type Scenario } from "./harness";

const WEB_ORIGIN = "http://localhost:3000";

describe("a player's portrait at the table", () => {
  let scenario: Scenario | null = null;
  let app: FastifyInstance | null = null;
  afterEach(async () => {
    await scenario?.loop.stop(0);
    await app?.close();
    app = null;
    scenario = null;
  });

  /** One seated player, so no hand opens. `profiles` is what the resolver reads, keyed by lower-case address. */
  async function start() {
    const profiles = new Map<string, Identity>();
    const reads: string[] = [];
    let failures = 0;
    // The idle loop re-publishes on every poll, so it is put to sleep: each publish counted below is the refresh's own.
    const s = setup([{ seat: 2, stack: 1_000n }], {
      idlePollMs: 60_000,
      identity: async (owner) => {
        reads.push(owner.toLowerCase());
        if (failures > 0) {
          failures -= 1;
          throw new Error("database is down");
        }
        return profiles.get(owner.toLowerCase()) ?? null;
      },
    });
    scenario = s;
    const owner = s.players[0]!.address;
    profiles.set(owner.toLowerCase(), { username: "alice", country: "US", portrait: null });
    await s.loop.start();
    await new Promise((r) => setTimeout(r, 50));
    return {
      s,
      owner,
      profiles,
      reads,
      failNextReads: (count: number) => {
        failures = count;
      },
    };
  }

  it("shows the portrait on the seat, and null when none was chosen", async () => {
    const { s } = await start();
    expect(s.loop.state().seats[0]).toMatchObject({ username: "alice", portrait: null });
  });

  it("publishes a changed portrait without a restart", async () => {
    const { s, owner, profiles } = await start();
    profiles.set(owner.toLowerCase(), { username: "alice", country: "US", portrait: "3.0.5.2.9.1" });
    const before = s.sink.publicLog.length;
    await s.loop.refreshIdentity(owner);
    expect(s.sink.publicLog.length).toBe(before + 1);
    expect(s.sink.lastState().seats[0]?.portrait).toBe("3.0.5.2.9.1");
  });

  it("publishes nothing when nothing changed or the owner has no profile", async () => {
    const { s, owner, profiles } = await start();
    const before = s.sink.publicLog.length;
    await s.loop.refreshIdentity(owner);
    profiles.delete(owner.toLowerCase());
    await s.loop.refreshIdentity(owner);
    expect(s.sink.publicLog.length).toBe(before);
    expect(s.loop.state().seats[0]?.username).toBe("alice");
  });

  it("publishes nothing for an owner who is not seated", async () => {
    const { s, profiles } = await start();
    const stranger = privateKeyToAccount(generatePrivateKey()).address;
    profiles.set(stranger.toLowerCase(), { username: "zed", country: "US", portrait: "1.1.1.1.1.1" });
    const before = s.sink.publicLog.length;
    await s.loop.refreshIdentity(stranger);
    expect(s.sink.publicLog.length).toBe(before);
  });

  it("publishes a changed country", async () => {
    const { s, owner, profiles } = await start();
    profiles.set(owner.toLowerCase(), { username: "alice", country: "NL", portrait: null });
    const before = s.sink.publicLog.length;
    await s.loop.refreshIdentity(owner);
    expect(s.sink.publicLog.length).toBe(before + 1);
    expect(s.sink.lastState().seats[0]?.country).toBe("NL");
  });

  /** A resolver whose reads stay open until the test answers them, in the order they were requested. */
  function heldReads() {
    const open: ((identity: Identity) => void)[] = [];
    const identity = () => new Promise<Identity | null>((resolve) => open.push(resolve));
    return { open, identity };
  }

  const withPortrait = (portrait: string | null): Identity => ({ username: "alice", country: "US", portrait });

  it("keeps the newer value when two refreshes overlap", async () => {
    const { open, identity } = heldReads();
    const s = setup([{ seat: 2, stack: 1_000n }], { idlePollMs: 60_000, identity });
    scenario = s;
    const owner = s.players[0]!.address;
    const started = s.loop.start();
    await until(() => open.length === 1, "the read of the seat load");
    open[0]!(withPortrait(null));
    await started;

    const first = s.loop.refreshIdentity(owner);
    const second = s.loop.refreshIdentity(owner);
    await until(() => open.length >= 2, "the first refresh's read");
    // Answer the later read first wherever both are open at once, so an unordered pair would end on the older value.
    await new Promise((r) => setTimeout(r, 20));
    if (open.length === 3) {
      open[2]!(withPortrait("2.2.2.2.2.1"));
      await second;
      open[1]!(withPortrait("1.1.1.1.1.1"));
    } else {
      open[1]!(withPortrait("1.1.1.1.1.1"));
      await until(() => open.length === 3, "the second refresh's read");
      open[2]!(withPortrait("2.2.2.2.2.1"));
    }
    await Promise.all([first, second]);
    expect(s.sink.lastState().seats[0]?.portrait).toBe("2.2.2.2.2.1");
  });

  it("does not let an older read of the loop's own overwrite a refreshed value", async () => {
    const { open, identity } = heldReads();
    const s = setup([{ seat: 2, stack: 1_000n }], { idlePollMs: 60_000, identity });
    scenario = s;
    const owner = s.players[0]!.address;
    // The seat load's read stays open while a refresh completes.
    const started = s.loop.start();
    await until(() => open.length === 1, "the read of the seat load");
    const refreshed = s.loop.refreshIdentity(owner);
    await until(() => open.length === 2, "the refresh's read");
    open[1]!(withPortrait("2.2.2.2.2.1"));
    await refreshed;
    open[0]!(withPortrait("1.1.1.1.1.1"));
    await started;
    expect(s.loop.state().seats[0]?.portrait).toBe("2.2.2.2.2.1");
    expect(s.sink.lastState().seats[0]?.portrait).toBe("2.2.2.2.2.1");
  });

  async function appFor(s: Scenario, db: ReturnType<typeof createDb>): Promise<FastifyInstance> {
    const loops = new Map<number, TableLoop>([[1, s.loop]]);
    const built = await buildApp({
      config: loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN, TELCOIN_NETWORK: "adiri" }),
      db,
      tables: {
        hub: new TableHub({ chain: s.ledger, loops, identity: async () => null }),
        loops,
        webOrigin: WEB_ORIGIN,
        info: { chainId: 2017, contracts: { complianceRegistry: LEDGER, playerVault: LEDGER, handLedger: LEDGER }, explorerUrl: null, publicWsUrl: null },
      },
    });
    app = built;
    return built;
  }

  const patch = async (built: FastifyInstance, db: ReturnType<typeof createDb>, owner: `0x${string}`, payload: object = { portrait: "3.0.5.2.9.1" }) =>
    built.inject({
      method: "PATCH",
      url: "/api/me/profile",
      payload,
      headers: { origin: WEB_ORIGIN, cookie: `tp_session=${await authRepo(db).createSession(owner.toLowerCase() as `0x${string}`)}` },
    });

  it("is refreshed at the table by a profile patch", async () => {
    const db = createDb("pglite:memory");
    await migrate(db);
    // The real resolver, so the seat's portrait can only come from the stored row.
    const s = setup([{ seat: 2, stack: 1_000n }], { idlePollMs: 60_000, identity: identityFrom(playersRepo(db)) });
    scenario = s;
    const owner = s.players[0]!.address;
    await playersRepo(db).createProfile(owner, "alice", "US");
    await s.loop.start();
    await new Promise((r) => setTimeout(r, 50));
    expect(s.loop.state().seats[0]).toMatchObject({ username: "alice", portrait: null });
    const built = await appFor(s, db);
    expect((await patch(built, db, owner)).statusCode).toBe(200);
    expect(s.sink.lastState().seats[0]?.portrait).toBe("3.0.5.2.9.1");
  });

  it("reads the identity again only for a patch a table can show", async () => {
    const { s, owner, reads } = await start();
    const db = createDb("pglite:memory");
    await migrate(db);
    await playersRepo(db).createProfile(owner, "alice", "US");
    const built = await appFor(s, db);
    const readsFor = async (payload: object) => {
      const before = reads.length;
      expect((await patch(built, db, owner, payload)).statusCode).toBe(200);
      return reads.length - before;
    };
    expect(await readsFor({ showOnLeaderboards: false })).toBe(0);
    expect(await readsFor({ portrait: "3.0.5.2.9.1" })).toBe(1);
    expect(await readsFor({ portrait: null })).toBe(1);
    expect(await readsFor({ country: "DE" })).toBe(1);
  });

  it("reads once more when the read after a change fails", async () => {
    const { s, owner, profiles, reads, failNextReads } = await start();
    profiles.set(owner.toLowerCase(), { username: "alice", country: "US", portrait: "3.0.5.2.9.1" });
    failNextReads(1);
    const before = reads.length;
    await s.loop.refreshIdentity(owner);
    expect(reads.length - before).toBe(2);
    expect(s.sink.lastState().seats[0]?.portrait).toBe("3.0.5.2.9.1");
  });

  it("does not fail the profile patch when the table cannot refresh, and keeps the old portrait", async () => {
    const { s, owner, profiles, reads, failNextReads } = await start();
    const db = createDb("pglite:memory");
    await migrate(db);
    await playersRepo(db).createProfile(owner, "alice", "US");
    const built = await appFor(s, db);
    profiles.set(owner.toLowerCase(), { username: "alice", country: "US", portrait: "3.0.5.2.9.1" });
    failNextReads(2);
    const before = reads.length;
    expect((await patch(built, db, owner)).statusCode).toBe(200);
    expect(reads.length - before).toBe(2);
    expect(s.loop.state().seats[0]).toMatchObject({ username: "alice", portrait: null });
    // The failure must not stop later refreshes.
    await s.loop.refreshIdentity(owner);
    expect(s.sink.lastState().seats[0]?.portrait).toBe("3.0.5.2.9.1");
  });
});
