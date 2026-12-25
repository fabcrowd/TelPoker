// The bot process plays the cards the server sent it: everything outside the bot is replaced, the strategy is real.
import { mulberry, type ServerMessage } from "@telcoinpoker/shared";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelConfig } from "../../src/bot/channel";
import { createHouseBot } from "../../src/bot/bot";
import { parseBotEnv, type BotSpec } from "../../src/bot/env";
import { createLogger } from "../../src/bot/log";
import { PERSONAS, personaFor } from "../../src/bot/persona";
import { chooseTurn } from "../../src/bot/strategy";
import { thinkTime } from "../../src/bot/timing";
import { Table } from "./handTable";

const wire = vi.hoisted(() => ({ receive: null as null | ((m: unknown) => void), sent: [] as { type: string; action?: number }[], end: () => undefined as void }));

/** The bot's wallet, and the order of what it does with it and with the channel. */
const purse = vi.hoisted(() => {
  const fresh = () => ({
    lobby: 100_000n,
    balance: 0n,
    key: null as string | null,
    expiry: 0n,
    calls: [] as string[],
    deposit: async (): Promise<void> => undefined,
  });
  return { ...fresh(), session: "", reset() { Object.assign(this, fresh()); } };
});

vi.mock("../../src/bot/channel", () => ({
  openChannel: (config: ChannelConfig) => {
    wire.receive = config.onMessage as (m: unknown) => void;
    purse.calls.push("open");
    const send = (m: { type: string }): void => {
      purse.calls.push(m.type);
      wire.sent.push(m);
    };
    return { send, close: () => wire.end(), closed: new Promise<void>((resolve) => (wire.end = resolve)) };
  },
}));
vi.mock("../../src/bot/signer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/bot/signer")>();
  return {
    ...real,
    newSessionKey: () => {
      const account = real.newSessionKey();
      purse.session = account.address;
      return account;
    },
  };
});
vi.mock("../../src/bot/api", () => ({
  BotApi: class {
    ensureProfile = async () => "p0";
    table = async () => ({ minBuyIn: "2000", maxBuyIn: "10000" });
  },
}));
vi.mock("../../src/bot/wallet", () => {
  /** A deposit reaches the balances only once it has resolved. */
  const move = async (amount: bigint): Promise<void> => {
    await purse.deposit();
    purse.lobby += amount;
    purse.balance -= amount;
  };
  const allow = (key: string, expiry: bigint): void => {
    purse.key = key;
    purse.expiry = expiry;
  };
  return {
    createBotWallet: () => ({
      lobbyBalance: async () => purse.lobby, balance: async () => purse.balance, gasReserve: async () => 0n,
      sessionKey: async () => ({ key: purse.key, expiry: purse.expiry }),
      authorize: async (key: string, expiry: bigint) => {
        purse.calls.push("authorize");
        allow(key, expiry);
      },
      deposit: (amount: bigint) => {
        purse.calls.push("deposit");
        return move(amount);
      },
      depositAndAuthorize: async (key: string, expiry: bigint, amount: bigint) => {
        purse.calls.push("depositAndAuthorize");
        await move(amount);
        allow(key, expiry);
      },
    }),
  };
});

const deliver = (message: ServerMessage): void => wire.receive?.(message);
let stop: () => Promise<void> = async () => undefined;
beforeEach(() => purse.reset());
afterEach(() => stop());

/** The bot's answer heads-up before the flop, given the messages that came before its turn. */
async function answer(...before: ServerMessage[]): Promise<{ action?: number; logs: string }> {
  wire.receive = null;
  wire.sent.length = 0;
  const logs: string[] = [];
  const key = generatePrivateKey();
  const env = parseBotEnv({
    HOUSE_BOT_KEYS: `1:${key}`, TELCOIN_NETWORK: "adiri", BOT_API_ORIGIN: "http://127.0.0.1:1", BOT_WEB_ORIGIN: "http://127.0.0.1:2",
    HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1", PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
  });
  const bot = createHouseBot({ env, spec: env.bots[0] as BotSpec, index: 0, botNames: new Set(), log: createLogger((l) => logs.push(l)), options: { thinkMs: () => 0, tickMs: 60_000, roll: () => 0.5 } });
  bot.start();
  await vi.waitFor(() => expect(wire.receive).not.toBeNull());
  for (const m of before) deliver(m);
  const state = new Table([6_000n, 6_000n], [0, 1, 2, 3, 4]).view();
  deliver({ type: "state", state });
  await vi.waitFor(() => expect(wire.sent.some((m) => m.type === "action")).toBe(true), 3_000);
  // Gone from the table, so the stop is immediate.
  deliver({ type: "state", state: { ...state, hand: null, seats: [] } });
  stop = () => bot.stop();
  return { action: wire.sent.find((m) => m.type === "action")?.action, logs: logs.join("") };
}

const ACES: [number, number] = [12, 25];
const hole = (handId: string, table = 1): ServerMessage => ({ type: "hole", table, handId, seat: 0, cards: ACES, salt: "0x00" });

const RETRY_MS = 20;
/** Long enough for a retry that should not happen to have happened. */
const QUIET_MS = 200;
const quiet = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, QUIET_MS));
const actions = () => wire.sent.filter((m) => m.type === "action") as { type: string; handId?: string; seq?: number; action?: number }[];
const refusal = (code: "REJECTED" | "STALE" = "REJECTED"): ServerMessage => ({ type: "error", code, message: "The chain did not answer. Try again." });
const sent = (count: number) => vi.waitFor(() => expect(actions()).toHaveLength(count));

/** A bot that has sent its first action of a turn that is still its own. */
async function acted() {
  wire.receive = null;
  wire.sent.length = 0;
  const env = parseBotEnv({
    HOUSE_BOT_KEYS: `1:${generatePrivateKey()}`, TELCOIN_NETWORK: "adiri", BOT_API_ORIGIN: "http://127.0.0.1:1", BOT_WEB_ORIGIN: "http://127.0.0.1:2",
    HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1", PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
  });
  const options = { thinkMs: () => 0, retryMs: RETRY_MS, tickMs: 60_000, roll: () => 0.5 };
  const bot = createHouseBot({ env, spec: env.bots[0] as BotSpec, index: 0, botNames: new Set(), log: createLogger(() => undefined), options });
  bot.start();
  await vi.waitFor(() => expect(wire.receive).not.toBeNull());
  deliver(hole("1"));
  const state = new Table([6_000n, 6_000n], [0, 1, 2, 3, 4]).view();
  deliver({ type: "state", state });
  await sent(1);
  stop = async () => {
    deliver({ type: "state", state: { ...state, hand: null, seats: [] } });
    await bot.stop();
  };
  return state;
}

describe("a refused action of the bot process", () => {
  it("is sent again for the same turn", async () => {
    await acted();
    deliver(refusal());
    await sent(2);
    expect(actions()[1]).toMatchObject({ handId: actions()[0]?.handId, seq: actions()[0]?.seq });
  });

  it("is sent twice more at most, the last time as a fold where it cannot check", async () => {
    await acted();
    deliver(refusal());
    await sent(2);
    deliver(refusal());
    await sent(3);
    deliver(refusal());
    await quiet();
    expect(actions().map((a) => a.action)).toEqual([3, 3, 0]);
  });

  it("is not sent again after a STALE answer", async () => {
    await acted();
    deliver(refusal());
    await sent(2);
    deliver(refusal("STALE"));
    await quiet();
    expect(actions()).toHaveLength(2);
  });

  it("is not sent again when a STALE answer comes before the retry", async () => {
    await acted();
    deliver(refusal());
    deliver(refusal("STALE"));
    await quiet();
    expect(actions()).toHaveLength(1);
  });

  it("is not sent again once it is no longer the bot's turn", async () => {
    const state = await acted();
    deliver({ type: "state", state: { ...state, hand: null } });
    deliver(refusal());
    await quiet();
    expect(actions()).toHaveLength(1);
  });

  it("is in flight once however many refusals arrive before the retry", async () => {
    await acted();
    deliver(refusal());
    deliver(refusal());
    await quiet();
    expect(actions()).toHaveLength(2);
  });
});

describe("a bot whose stack can no longer pay the hand fee", () => {
  it("asks to leave its seat, once", async () => {
    wire.receive = null;
    wire.sent.length = 0;
    const env = parseBotEnv({
      HOUSE_BOT_KEYS: `1:${generatePrivateKey()}`, TELCOIN_NETWORK: "adiri", BOT_API_ORIGIN: "http://127.0.0.1:1", BOT_WEB_ORIGIN: "http://127.0.0.1:2",
      HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1", PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
    });
    const bot = createHouseBot({ env, spec: env.bots[0] as BotSpec, index: 0, botNames: new Set(), log: createLogger(() => undefined), options: { tickMs: 60_000 } });
    bot.start();
    await vi.waitFor(() => expect(wire.receive).not.toBeNull());
    const base = new Table([6_000n, 6_000n], [0, 1, 2, 3, 4]).view();
    const [visitor, mine] = base.seats;
    const state = {
      ...base,
      hand: null,
      rules: { ...base.rules, handFee: "5" },
      seats: [
        { ...visitor!, username: "alice", bot: false, inHand: false },
        { ...mine!, username: "p0", bot: true, inHand: false, stack: "5" },
      ],
    };
    stop = async () => {
      deliver({ type: "state", state: { ...state, seats: [] }  });
      await bot.stop();
    };
    deliver({ type: "state", state });
    deliver({ type: "state", state });
    await vi.waitFor(() => expect(wire.sent.filter((m) => m.type === "leave")).toHaveLength(1));
    await quiet();
    expect(wire.sent.map((m) => m.type)).toEqual(["leave"]);
  });
});

describe("a bot that connects with a low lobby balance", () => {
  /** Starts a bot whose wallet has TEL to spare and whose lobby balance is under one buy-in. */
  function connect(set: () => void = () => undefined): { logs: string[] } {
    wire.receive = null;
    wire.sent.length = 0;
    purse.lobby = 3_000n;
    purse.balance = 50_000n;
    const env = parseBotEnv({
      HOUSE_BOT_KEYS: `1:${generatePrivateKey()}`, TELCOIN_NETWORK: "adiri", BOT_API_ORIGIN: "http://127.0.0.1:1", BOT_WEB_ORIGIN: "http://127.0.0.1:2",
      HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1", PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
    });
    const logs: string[] = [];
    const bot = createHouseBot({ env, spec: env.bots[0] as BotSpec, index: 0, botNames: new Set(), log: createLogger((l) => logs.push(l)), options: { tickMs: 60_000 } });
    set();
    bot.start();
    stop = () => bot.stop();
    return { logs };
  }
  const usableKey = (): void => {
    purse.key = purse.session;
    purse.expiry = BigInt(Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60);
  };
  const connected = () => vi.waitFor(() => expect(purse.calls).toContain("open"));
  /** A state with a visitor and no bot at the table, so the bot should sit. */
  const visit = (): void => {
    const base = new Table([6_000n, 6_000n], [0, 1, 2, 3, 4]).view();
    const visitor = { ...base.seats[0]!, username: "alice", bot: false, inHand: false };
    deliver({ type: "state", state: { ...base, hand: null, seats: [visitor] } });
  };
  const hang = (): Promise<void> => new Promise<void>(() => undefined);
  const fail = async (): Promise<void> => {
    throw new Error("the node did not answer");
  };
  const count = (call: string): number => purse.calls.filter((c) => c === call).length;

  it("opens the channel first and tops up without being waited for", async () => {
    connect(() => {
      usableKey();
      purse.deposit = hang;
    });
    await connected();
    await quiet();
    expect(purse.calls).toEqual(["open", "deposit"]);
  });

  it("stays connected when the top-up fails, and tops up again when it sits", async () => {
    const { logs } = connect(() => {
      usableKey();
      purse.deposit = fail;
    });
    await vi.waitFor(() => expect(logs.join("")).toContain("could not top up"));
    const line = logs.find((l) => l.includes("could not top up"));
    expect(line).toContain('"level":"warn"');
    expect(line).toContain("the node did not answer");
    expect(line).toContain('"address":"0x');
    expect(purse.calls).toEqual(["open", "deposit"]);
    purse.deposit = async () => undefined;
    visit();
    await vi.waitFor(() => expect(purse.calls).toContain("buyIn"));
    expect(purse.calls).toEqual(["open", "deposit", "deposit", "buyIn"]);
  });

  it("does not fund to sit while the top-up is in flight, and deposits once in all", async () => {
    let mined: () => void = () => undefined;
    connect(() => {
      usableKey();
      purse.deposit = () => new Promise<void>((resolve) => (mined = resolve));
    });
    await connected();
    await quiet();
    expect(purse.calls).toEqual(["open", "deposit"]);
    visit();
    await quiet();
    expect(purse.calls).toEqual(["open", "deposit"]);
    mined();
    await vi.waitFor(() => expect(purse.calls).toContain("buyIn"));
    expect(purse.calls).toEqual(["open", "deposit", "buyIn"]);
  });

  it("does not start a top-up on a new connection while it is still funding to sit", async () => {
    connect(() => {
      usableKey();
      purse.deposit = fail;
    });
    await vi.waitFor(() => expect(count("deposit")).toBe(1));
    purse.deposit = hang;
    visit();
    await vi.waitFor(() => expect(count("deposit")).toBe(2));
    wire.end();
    await vi.waitFor(() => expect(count("open")).toBe(2), 3_000);
    await quiet();
    expect(count("deposit")).toBe(2);
  });

  it("deposits with the authorization of a key that is not usable, once, and then connects", async () => {
    connect();
    await connected();
    await quiet();
    expect(purse.calls).toEqual(["depositAndAuthorize", "open"]);
  });

  it("only authorizes a key that is not usable when there is nothing to deposit", async () => {
    connect(() => {
      purse.lobby = 100_000n;
    });
    await connected();
    await quiet();
    expect(purse.calls).toEqual(["authorize", "open"]);
  });

  it("says once at connection that its wallet cannot cover a top-up", async () => {
    const { logs } = connect(() => {
      usableKey();
      purse.balance = 0n;
    });
    await connected();
    await quiet();
    expect(logs.filter((l) => l.includes("cannot cover a full top-up"))).toHaveLength(1);
    expect(purse.calls).toEqual(["open"]);
  });
});

describe("the cards of the bot process", () => {
  it("raises the aces the server sent it, and logs no card", async () => {
    const { action, logs } = await answer(hole("1"));
    expect(action).toBe(3);
    expect(logs).not.toContain("cards\":");
  });

  it("does not play the cards of another hand or table, and says that its own are missing", async () => {
    for (const other of [hole("0"), hole("1", 2)]) {
      const { action, logs } = await answer(other);
      expect(action).toBe(0);
      expect(logs).toContain("has not received its cards");
      await stop();
    }
  });
});

// The statistics of botStats.test.ts hold for the running bots only if a bot made as the process makes it uses both.
describe("a house bot's own personality and pace", () => {
  it("plays through its address's strategy and waits its thinking time, with no option set", async () => {
    // The first fixed key whose bot is not the default tight-aggressive type, so that a bot playing the default shows.
    let key = "0x" as `0x${string}`;
    for (let i = 1; key === "0x"; i++) {
      const candidate = `0x${i.toString(16).padStart(64, "0")}` as const;
      if (personaFor(privateKeyToAccount(candidate).address).name === "station") key = candidate;
    }
    const persona = personaFor(privateKeyToAccount(key).address);
    const state = new Table([6_000n, 6_000n], [0, 1, 2, 3, 4]).view();
    const turn = state.hand!.turn!;
    const SEED = 5;
    const rng = mulberry(SEED);
    const expected = chooseTurn(state, turn.seat, ACES, rng, undefined, persona);
    const waitMs = thinkTime(expected.turn, rng, persona.tempo);
    expect(expected.move).not.toEqual(chooseTurn(state, turn.seat, ACES, mulberry(SEED), undefined, PERSONAS.tag).move);

    wire.receive = null;
    wire.sent.length = 0;
    const env = parseBotEnv({
      HOUSE_BOT_KEYS: `1:${key}`, TELCOIN_NETWORK: "adiri", BOT_API_ORIGIN: "http://127.0.0.1:1", BOT_WEB_ORIGIN: "http://127.0.0.1:2",
      HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1", PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
    });
    const bot = createHouseBot({ env, spec: env.bots[0] as BotSpec, index: 0, botNames: new Set(), log: createLogger(() => undefined), options: { tickMs: 60_000 } });
    const random = vi.spyOn(Math, "random").mockImplementation(mulberry(SEED));
    const timers = vi.spyOn(globalThis, "setTimeout");
    try {
      bot.start();
      await vi.waitFor(() => expect(wire.receive).not.toBeNull());
      deliver(hole("1"));
      const from = Date.now();
      deliver({ type: "state", state });
      stop = async () => {
        deliver({ type: "state", state: { ...state, hand: null, seats: [] } });
        await bot.stop();
      };
      await vi.waitFor(() => expect(actions()).toHaveLength(1), 15_000);
      expect(actions()[0]).toMatchObject({ action: expected.move.action, amount: String(expected.move.amount) });
      expect(timers.mock.calls.map((call) => call[1])).toContain(waitMs);
      // A timer may fire a few milliseconds early.
      expect(Date.now() - from).toBeGreaterThanOrEqual(waitMs - 50);
    } finally {
      random.mockRestore();
      timers.mockRestore();
    }
  });
});
