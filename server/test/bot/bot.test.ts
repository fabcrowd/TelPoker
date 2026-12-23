// The bot process plays the cards the server sent it: everything outside the bot is replaced, the strategy is real.
import type { ServerMessage } from "@telcoinpoker/shared";
import { generatePrivateKey } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelConfig } from "../../src/bot/channel";
import { createHouseBot } from "../../src/bot/bot";
import { parseBotEnv, type BotSpec } from "../../src/bot/env";
import { createLogger } from "../../src/bot/log";
import { Table } from "./handTable";

const wire = vi.hoisted(() => ({ receive: null as null | ((m: unknown) => void), sent: [] as { type: string; action?: number }[], end: () => undefined as void }));

vi.mock("../../src/bot/channel", () => ({
  openChannel: (config: ChannelConfig) => {
    wire.receive = config.onMessage as (m: unknown) => void;
    return { send: (m: { type: string }) => wire.sent.push(m), close: () => wire.end(), closed: new Promise<void>((resolve) => (wire.end = resolve)) };
  },
}));
vi.mock("../../src/bot/api", () => ({
  BotApi: class {
    ensureProfile = async () => "p0";
    table = async () => ({ minBuyIn: "2000", maxBuyIn: "10000" });
  },
}));
vi.mock("../../src/bot/wallet", () => ({
  createBotWallet: () => ({
    lobbyBalance: async () => 100_000n, balance: async () => 0n, gasReserve: async () => 0n,
    sessionKey: async () => ({ key: null, expiry: 0n }), authorize: async () => undefined,
  }),
}));

const deliver = (message: ServerMessage): void => wire.receive?.(message);
let stop: () => Promise<void> = async () => undefined;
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
