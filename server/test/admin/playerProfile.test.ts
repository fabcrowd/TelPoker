// The player profile page and the readers of chain state it shows.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AdminActions } from "../../src/admin/actions";
import { buildAdminApp, type AdminAppDeps } from "../../src/admin/app";
import type { ProfilePlayer, ProfileSection } from "../../src/admin/context";
import { Gifts } from "../../src/admin/gifts";
import { html } from "../../src/admin/html";
import { when } from "../../src/admin/layout";
import { createPlayerChain, createSystemChips, type PlayerChainReads } from "../../src/admin/players/chainState";
import { profilePage } from "../../src/admin/players/profile";
import type { LiveTable, ServerStatus } from "../../src/admin/serverStatus";
import type { Db } from "../../src/db/types";
import { statsRepo } from "../../src/repos/stats";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
const ALICE = addr(1);
const BOB = addr(2);
const CAROL = addr(4);
const BOT = addr(0xb07);
const CHIP = 10n ** 11n;

const table: LiveTable = {
  id: 1, name: "Table 1", smallBlind: "500000000000000", bigBlind: "1000000000000000", maxSeats: 6, status: "running", handInPlay: false, pot: null,
  seats: [{ seat: 3, username: "Alice", stack: (500n * CHIP).toString(), bot: false }],
  stats: { handsSettled: 1, handsPerHour: null },
};
const up: ServerStatus = { ready: null, tables: [table], claimWei: null };

async function seed(db: Db): Promise<void> {
  const player = (address: string, name: string, excluded: string | null, shown: boolean): Promise<unknown> =>
    db.query(
      "insert into players (address, username, username_key, country, excluded_reason, show_on_leaderboards, created_at) values ($1, $2, lower($2), 'CA', $3, $4, '2026-01-02T03:04:00Z')",
      [address, name, excluded, shown],
    );
  await player(ALICE, "Alice", null, true);
  await player(BOB, "Bob", "compliance", false);
  await player(CAROL, "Carol", null, true);
  await player(BOT, "Robo", null, true);

  const hand = async (id: string, source: string, ageDays: number, address: string, flags: boolean[], agg: number, calls: number, net: bigint, centiBb: number): Promise<void> => {
    await db.query("insert into hands values ($1, 'table-7', now() - $2::int * interval '1 day', $3::numeric, $4)", [id, ageDays, (10_000n * CHIP).toString(), source]);
    const [vpip, pfr, threeBetOpp, threeBet, cbetOpp, cbet, sawFlop, wtsd, wonSd, wonFlop] = flags;
    await db.query(
      `insert into player_hand_facts (hand_id, address, ended_at, vpip, pfr, three_bet_opp, three_bet, cbet_opp, cbet, agg_postflop, calls_postflop,
         saw_flop, went_to_showdown, won_at_showdown, won_when_saw_flop, net_wei, net_centi_bb)
       values ($1, $2, now() - $3::int * interval '1 day', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::numeric, $17::numeric)`,
      [id, address, ageDays, vpip, pfr, threeBetOpp, threeBet, cbetOpp, cbet, agg, calls, sawFlop, wtsd, wonSd, wonFlop, net.toString(), centiBb],
    );
  };
  const all = Array<boolean>(10).fill(true);
  const none = Array<boolean>(10).fill(false);
  await hand("a1", "chain", 1, ALICE, all, 3, 1, 700n * CHIP, 700);
  await hand("a2", "chain", 10, ALICE, none, 0, 2, -100n * CHIP, -100);
  await hand("a3", "chain", 40, ALICE, [true, false, true, false, true, false, true, false, false, false], 1, 1, -250n * CHIP, -250);
  await hand("s1", "seed", 1, CAROL, all, 9, 1, 424242n * CHIP, 9999);

  await db.query(
    `insert into sessions values ('token-hash-live', $1, now(), now() + interval '1 hour'), ('token-hash-live-2', $1, now(), now() + interval '1 hour'),
       ('token-hash-old', $1, now(), now() - interval '1 hour')`,
    [ALICE],
  );
  await db.query(
    `insert into faucet_claims_settled (address, amount_wei, nonce, tx_hash, client_key, created_at, confirmed_at) values ($1, $2::numeric, 0, '0xsettled', 'secret-client-ip', now() - interval '2 days', now())`,
    [ALICE, (1000n * CHIP).toString()],
  );
  await db.query(
    `insert into faucet_claims (address, amount_wei, nonce, tx_hash, raw_tx, broadcast_at, client_key, created_at, confirmed_at, failed_at) values
     ($1, $3::numeric, 1, '0xfailed', '0x', now(), 'secret-client-ip', now(), null, now()),
     ($2, $3::numeric, 2, '0xpending', '0x', now(), 'secret-client-ip', now(), null, null)`,
    [ALICE, BOB, (2000n * CHIP).toString()],
  );
  await db.query("insert into chat_mutes values ($1, '2999-05-06T07:08:00Z', 'mod')", [BOB]);
  await db.query(
    `insert into chat_messages (address, body, created_at, removed_at, removed_by) values
     ($1, 'hello <script>x</script>', now() - interval '2 minutes', null, null),
     ($1, 'rude words', now() - interval '1 minute', now(), 'mod')`,
    [BOB],
  );
}

let db: Db;
let log: AdminActions;
beforeAll(async () => {
  db = await freshDb();
  await seed(db);
  log = new AdminActions(db);
});
afterAll(() => db.close());

const app = (extra: Partial<AdminAppDeps> = {}, sections: ProfileSection[] = []) =>
  buildAdminApp({ db, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set([BOT]), serverStatus: async () => up, modules: [profilePage(sections)], ...extra });
const get = (path: string, extra?: Partial<AdminAppDeps>, sections?: ProfileSection[]) => app(extra, sections).inject({ url: path, headers: { authorization } });
const profile = async (address: string, extra?: Partial<AdminAppDeps>, sections?: ProfileSection[], query = ""): Promise<string> => {
  const res = await get(`/admin/players/${address}${query}`, extra, sections);
  expect(res.statusCode).toBe(200);
  return res.body;
};
/** The part of the page under one heading. */
const part = (body: string, heading: string): string => {
  const at = body.indexOf(`<h2>${heading}</h2>`);
  return at < 0 ? "" : body.slice(at, body.indexOf("</section>", at));
};
const fact = (body: string, name: string): string | undefined => new RegExp(`<dt>${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}</dt><dd[^>]*>(.*?)</dd>`, "s").exec(body)?.[1];

describe("profile page", () => {
  it("answers 404 in the shell for a bad or unknown address", async () => {
    for (const bad of ["x", "0x123", `${ALICE}0`, addr(99)]) {
      const res = await get(`/admin/players/${bad}`);
      expect([bad, res.statusCode]).toEqual([bad, 404]);
      expect(res.body).toContain("No registered player has this wallet address.");
      expect(res.body).toContain('<a href="/admin/players">');
      expect(res.body).toContain('<a href="/admin/players" aria-current="page">');
    }
  });

  it("takes the address in any case", async () => {
    const body = await profile(`0x${BOT.slice(2).toUpperCase()}`);
    expect(body).toContain(BOT);
    expect(fact(part(body, "Identity"), "Kind")).toBe("house bot");
  });

  it("shows who the player is", async () => {
    const identity = part(await profile(BOB), "Identity");
    expect(fact(identity, "Username")).toBe("Bob");
    expect(fact(identity, "Wallet address")).toContain(BOB);
    expect(fact(identity, "Country")).toBe("CA");
    expect(fact(identity, "Joined (UTC)")).toBe("2026-01-02 03:04");
    expect(fact(identity, "On leaderboards")).toBe("no");
    expect(fact(identity, "Excluded")).toBe("compliance");
    expect(fact(identity, "Kind")).toBe("player");
    expect(identity).toContain('href="/players/Bob"');
    expect(identity).toContain(`href="https://adiri.telscan.io/address/${BOB}"`);
    expect(fact(part(await profile(ALICE), "Identity"), "Excluded")).toBe("no");
  });

  it("shows the chips in the wallet, in the lobby and at the table", async () => {
    const balances = async () => new Map([[ALICE, { wallet: 10_000n * CHIP, lobby: 20_000n * CHIP }]]);
    const chips = part(await profile(ALICE, { balances }), "Chips");
    expect(fact(chips, "In wallet")).toBe("10,000");
    expect(fact(chips, "In lobby")).toBe("20,000");
    expect(fact(chips, "Seat now")).toContain("Table 1, seat 3, stack 500");
    expect(fact(part(await profile(BOB, { balances }), "Chips"), "Seat now")).toBe("not seated");
  });

  it("still opens without balances, chain or actions, and without the game server", async () => {
    const body = await profile(ALICE, { serverStatus: async () => ({ ready: null, tables: null, claimWei: null }) });
    expect(fact(part(body, "Chips"), "In wallet")).toBe("–");
    expect(fact(part(body, "Chips"), "Seat now")).toContain("could not be read");
    expect(body).not.toContain("<h2>On the chain</h2>");
    expect(body).not.toContain("<h2>Operator actions</h2>");
  });

  it("shows the session key, the flags and the pause", async () => {
    const key = addr(0x5e55);
    const chain = async (state: Parameters<NonNullable<AdminAppDeps["playerChain"]>>[0] extends string ? Awaited<ReturnType<NonNullable<AdminAppDeps["playerChain"]>>> : never) =>
      part(await profile(ALICE, { playerChain: async () => state, now: () => 1_000_000 }), "On the chain");
    const live = await chain({ sessionKey: key, sessionKeyExpiry: 2000, flags: 3, paused: true });
    expect(fact(live, "Session key")).toContain(key);
    expect(fact(live, "Session key")).toContain("expires 1970-01-01 00:33");
    expect(fact(live, "Compliance flags")).toBe("sanctioned, blocked region");
    expect(fact(live, "Money in")).toBe("paused");
    const old = await chain({ sessionKey: key, sessionKeyExpiry: 999, flags: 4, paused: false });
    expect(fact(old, "Session key")).toContain("expired 1970-01-01 00:16");
    expect(fact(old, "Compliance flags")).toBe("staff");
    expect(fact(old, "Money in")).toBe("open");
    const zero = await chain({ sessionKey: addr(0), sessionKeyExpiry: 0, flags: 0, paused: null });
    expect(fact(zero, "Session key")).toBe("none");
    expect(fact(zero, "Compliance flags")).toBe("none");
    expect(fact(zero, "Money in")).toBe("could not be read");
    const gaps = await chain({ sessionKey: null, sessionKeyExpiry: null, flags: null, paused: false });
    expect(fact(gaps, "Session key")).toBe("could not be read");
    expect(fact(gaps, "Compliance flags")).toBe("could not be read");
    expect(await chain(null)).toContain("could not be read");
  });

  it("opens when the session key's expiry is beyond any date", async () => {
    const key = addr(0x5e55);
    const playerChain = async () => ({ sessionKey: key, sessionKeyExpiry: Number(2n ** 64n - 1n), flags: 0, paused: false });
    const chain = part(await profile(ALICE, { playerChain }), "On the chain");
    expect(fact(chain, "Session key")).toContain(key);
    expect(fact(chain, "Session key")).toContain("never expires");
    expect(fact(chain, "Money in")).toBe("open");
  });

  it("shows an invalid time as unknown", () => {
    expect(when(new Date(NaN))).toBe("unknown");
  });

  it("calls the sections in order with the player and the query, and survives one that throws", async () => {
    const seen: [ProfilePlayer, Readonly<Record<string, string>>][] = [];
    const good = (name: string): ProfileSection => async (_ctx, player, query) => {
      seen.push([player, { ...query }]);
      return html`<section><h2>${name}</h2></section>`;
    };
    const broken: ProfileSection = async () => Promise.reject(new Error("secret reason"));
    const body = await profile(BOB, {}, [good("First added"), broken, good("Second added")], "?done=ok&period=7d");
    expect(body.indexOf("First added")).toBeGreaterThan(body.indexOf("<h2>Chips</h2>"));
    expect(body.indexOf("this part could not be shown")).toBeGreaterThan(body.indexOf("First added"));
    expect(body.indexOf("Second added")).toBeGreaterThan(body.indexOf("this part could not be shown"));
    expect(body.indexOf("<h2>Statistics</h2>")).toBeGreaterThan(body.indexOf("Second added"));
    expect(body).not.toContain("secret reason");
    expect(seen[0]).toEqual([{ address: BOB, username: "Bob", excludedReason: "compliance" }, { done: "ok", period: "7d" }]);
  });

  it("gives the statistics of playerStats for each period", async () => {
    const percent = (v: number | null): string => (v === null ? "–" : `${(v * 100).toFixed(1)}%`);
    const number = (v: number | null): string => (v === null ? "–" : String(v));
    const hands: number[] = [];
    for (const period of ["7d", "30d", "all"] as const) {
      const expected = await statsRepo(db, new Set()).playerStats(ALICE, period);
      const stats = part(await profile(ALICE, {}, [], `?period=${period}`), "Statistics");
      const shown = ["Hands", "Net result (chips)", "BB/100", "VPIP", "PFR", "3-bet", "C-bet", "WTSD", "W$SD", "WWSF", "AF"].map((name) => fact(stats, name));
      expect(shown).toEqual([
        String(expected.hands), (BigInt(expected.netWei) / CHIP).toLocaleString("en-US"), number(expected.bb100), percent(expected.vpip), percent(expected.pfr),
        percent(expected.threeBet), percent(expected.cbet), percent(expected.wtsd), percent(expected.wsd), percent(expected.wwsf), number(expected.af),
      ]);
      expect(stats).toContain(`href="/admin/players/${ALICE}?period=${period}" aria-current="page"`);
      hands.push(expected.hands);
    }
    expect(hands).toEqual([1, 2, 3]);
    expect(part(await profile(ALICE, {}, [], "?period=nonsense"), "Statistics")).toContain(`?period=all" aria-current="page"`);
  });

  it("lists the last hands, and never a sample hand", async () => {
    const hands = part(await profile(ALICE), "Last hands");
    expect(hands.match(/<td>table-7<\/td>/g)).toHaveLength(3);
    expect(hands).toContain('<td class="num">10,000</td><td class="num">700</td><td>yes</td><td>yes</td>');
    expect(hands).toContain('<td class="num">10,000</td><td class="num">-100</td><td>no</td><td>no</td>');
    const carol = await profile(CAROL);
    expect(fact(part(carol, "Statistics"), "Hands")).toBe("0");
    expect(part(carol, "Last hands")).toContain("No hands yet.");
    expect(carol).not.toContain("424,242");
  });

  it("shows only the last 25 hands", async () => {
    const own = await freshDb();
    await seed(own);
    await own.exec(`insert into hands select 'm' || n, 'many', now() - n * interval '1 minute', 1000, 'chain' from generate_series(1, 30) n;
      insert into player_hand_facts select 'm' || n, '${CAROL}', now() - n * interval '1 minute', false, false, false, false, false, false, 0, 0, false, false, false, false, 0, 0 from generate_series(1, 30) n`);
    expect(part(await profile(CAROL, { db: own }), "Last hands").match(/<td>many<\/td>/g)).toHaveLength(25);
    await own.close();
  });

  it("shows the claims in their three states", async () => {
    const claims = part(await profile(ALICE), "Test-TEL claims");
    expect(claims).toMatch(/<td class="num">2,000<\/td><td class="bad">failed<\/td><td class="mono"><a href="https:\/\/adiri\.telscan\.io\/tx\/0xfailed">/);
    expect(claims).toMatch(/<td class="num">1,000<\/td><td class="good">confirmed<\/td><td class="mono"><a href="https:\/\/adiri\.telscan\.io\/tx\/0xsettled">/);
    expect(claims.indexOf("0xfailed")).toBeLessThan(claims.indexOf("0xsettled"));
    expect(claims).not.toContain("0xpending");
    expect(part(await profile(BOB), "Test-TEL claims")).toContain("not confirmed yet");
    expect(part(await profile(CAROL), "Test-TEL claims")).toContain("none");
  });

  it("shows gifts, also before the table of gifts exists", async () => {
    expect(part(await profile(ALICE), "Gifts of chips")).toContain("none");
    const own = await freshDb();
    await seed(own);
    await new Gifts({ db: own, wallet: {} as never, busyAccounts: async () => null, log: () => undefined }).list(null);
    await own.query("insert into admin_gifts (id, address, amount_wei, state) values ($1, $2, $3::numeric, 'cancelled')", [randomUUID(), ALICE, (77n * CHIP).toString()]);
    const gifts = part(await profile(ALICE, { db: own }), "Gifts of chips");
    expect(gifts).toContain('<td class="num">77</td>');
    expect(gifts).toContain("not sent");
    expect(part(await profile(BOB, { db: own }), "Gifts of chips")).toContain("none");
    await own.close();
  });

  it("shows the mute and the chat messages, escaped, with what was removed", async () => {
    const chat = part(await profile(BOB), "Chat");
    expect(chat).toContain("Muted until 2999-05-06 07:08 UTC.");
    expect(chat).toContain("hello &lt;script&gt;x&lt;/script&gt;");
    expect(chat).not.toContain("<script>");
    expect(chat).toMatch(/rude words<\/td><td class="warn">removed/);
    expect(chat.indexOf("rude words")).toBeLessThan(chat.indexOf("hello"));
    expect(part(await profile(ALICE), "Chat")).toContain("Not muted.");
  });

  it("counts the live sessions and shows no token or client key", async () => {
    const body = await profile(ALICE);
    expect(fact(part(body, "Sign-ins"), "Sessions not expired")).toBe("2");
    for (const secret of ["token-hash", "secret-client-ip"]) expect(body).not.toContain(secret);
  });

  it("lists the operator's actions on this player alone, when actions are on", async () => {
    await log.run({ id: randomUUID(), operator: "owner", kind: "mute", target: ALICE, detail: "for Alice" }, async () => undefined);
    await log.run({ id: randomUUID(), operator: "owner", kind: "mute", target: BOB, detail: "for Bob" }, async () => undefined);
    const body = await profile(ALICE, { actions: { log, webOrigin: "https://site.example" } });
    expect(part(body, "Operator actions")).toContain("for Alice");
    expect(body).not.toContain("for Bob");
  });

  it("gives the commands that need a key, with this address", async () => {
    const steps = part(await profile(ALICE), "Steps that need a key");
    expect(steps).toContain(`npm run launch:flag -- --address ${ALICE} --flags blocked-region`);
    expect(steps).toContain(`npm run launch:flag -- --address ${ALICE} --flags none`);
    expect(steps).toContain("npm run launch:pause");
    expect(steps).toContain("npm run launch:status");
    expect(steps).toContain('class="mono"');
  });
});

describe("player chain state", () => {
  const KEY = addr(0x5e55);
  const reads = (change: Partial<PlayerChainReads> = {}): PlayerChainReads => ({
    sessionKeyOf: async () => [KEY, 2000n],
    paused: async () => false,
    registry: async () => addr(0x4e9),
    flagsOf: async () => 2,
    ...change,
  });
  const fail = async (): Promise<never> => Promise.reject(new Error("no answer"));

  it("reads everything, and the registry only once", async () => {
    let asked = 0;
    const flagged: string[] = [];
    const read = createPlayerChain(reads({
      registry: async () => (asked++, addr(0x4e9)),
      flagsOf: async (registry, owner) => (flagged.push(`${registry} ${owner}`), 2),
    }));
    expect(await read(ALICE)).toEqual({ sessionKey: KEY, sessionKeyExpiry: 2000, flags: 2, paused: false });
    await read(BOB);
    expect(asked).toBe(1);
    expect(flagged).toEqual([`${addr(0x4e9)} ${ALICE}`, `${addr(0x4e9)} ${BOB}`]);
  });

  it("passes the zero address on", async () => {
    expect(await createPlayerChain(reads({ sessionKeyOf: async () => [addr(0), 0n] }))(ALICE)).toMatchObject({ sessionKey: addr(0), sessionKeyExpiry: 0 });
  });

  it("leaves only the failed field empty", async () => {
    expect(await createPlayerChain(reads({ sessionKeyOf: fail }))(ALICE)).toEqual({ sessionKey: null, sessionKeyExpiry: null, flags: 2, paused: false });
    expect(await createPlayerChain(reads({ paused: fail }))(ALICE)).toEqual({ sessionKey: KEY, sessionKeyExpiry: 2000, flags: 2, paused: null });
    expect(await createPlayerChain(reads({ registry: fail }))(ALICE)).toEqual({ sessionKey: KEY, sessionKeyExpiry: 2000, flags: null, paused: false });
  });

  it("asks for the registry again after a failure", async () => {
    let tries = 0;
    const read = createPlayerChain(reads({ registry: async () => (++tries === 1 ? fail() : addr(0x4e9)) }));
    expect((await read(ALICE))?.flags).toBeNull();
    expect((await read(ALICE))?.flags).toBe(2);
  });

  it("is null when every read fails", async () => {
    expect(await createPlayerChain({ sessionKeyOf: fail, paused: fail, registry: fail, flagsOf: fail })(ALICE)).toBeNull();
  });
});

describe("system chips", () => {
  const VAULT = addr(0xface);
  const LEDGER = addr(0x1ed);

  it("reads both balances and remembers them for 20 seconds, and the ledger's address for good", async () => {
    let time = 0;
    let balance = 5n;
    const asked: string[] = [];
    const read = createSystemChips(
      { tableVault: async () => (asked.push("address"), LEDGER), balance: async (of) => (asked.push(of), of === VAULT ? balance : balance * 2n) },
      VAULT,
      () => time,
    );
    expect(await read()).toEqual({ vault: 5n, ledger: 10n });
    balance = 7n;
    time = 19_999;
    expect(await read()).toEqual({ vault: 5n, ledger: 10n });
    time = 20_000;
    expect(await read()).toEqual({ vault: 7n, ledger: 14n });
    // The reads run side by side, so only the counts are fixed.
    expect([...asked].sort()).toEqual([VAULT, VAULT, LEDGER, LEDGER, "address"].sort());
  });

  it("is null when a read fails, and does not remember that", async () => {
    let down = true;
    const read = createSystemChips(
      { tableVault: async () => LEDGER, balance: async (of) => (down && of === LEDGER ? Promise.reject(new Error("no answer")) : 1n) },
      VAULT,
      () => 0,
    );
    expect(await read()).toBeNull();
    down = false;
    expect(await read()).toEqual({ vault: 1n, ledger: 1n });
  });

  it("is null when the ledger's address cannot be read or is not set", async () => {
    const balance = async () => 1n;
    expect(await createSystemChips({ tableVault: async () => Promise.reject(new Error("no answer")), balance }, VAULT)()).toBeNull();
    expect(await createSystemChips({ tableVault: async () => addr(0), balance }, VAULT)()).toBeNull();
  });
});
