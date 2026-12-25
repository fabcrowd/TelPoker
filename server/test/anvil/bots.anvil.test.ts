// A real house bot, started through its own module, against the real server on a local anvil. Skipped unless ANVIL=1.
import { handLedgerAbi, playerVaultAbi, type HandActionKind } from "@telcoinpoker/shared";
import { parseEther, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, describe, expect, it } from "vitest";
import { createHouseBot, type HouseBot } from "../../src/bot/bot";
import { parseBotEnv } from "../../src/bot/env";
import { createLogger } from "../../src/bot/log";
import { loadConfig } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { playersRepo } from "../../src/repos/players";
import { startTableService, type TableService } from "../../src/table/service";
import { until } from "../table/harness";
import { CHAIN_ID, deploy, newRoles, startAnvil, type Anvil } from "./chain";
import { WsClient } from "./wsClient";

const RUN = process.env.ANVIL === "1";
const ORIGIN = "http://localhost:3000";
const TABLE = 1;
const DEPOSIT = parseEther("5");
const BUY_IN = parseEther("2");
/** The middle of the table's 0.8 to 4 TEL, and three of them in the lobby balance. */
const BOT_BUY_IN = parseEther("2.4");
const BOT_DEPOSIT = BOT_BUY_IN * 3n;
const IDLE_MS = 3_000;
const LONG = 4 * 60_000;
const BLINDS: readonly HandActionKind[] = ["smallBlind", "bigBlind"];
const quiet = { warn: () => undefined, error: () => undefined };

const cleanup: { anvil?: Anvil; app?: Awaited<ReturnType<typeof buildApp>>; service?: TableService; bot?: HouseBot; client?: WsClient } = {};
afterAll(async () => {
  cleanup.client?.close();
  await cleanup.bot?.stop();
  await cleanup.service?.stop();
  await cleanup.app?.close();
  cleanup.anvil?.stop();
}, 90_000);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!RUN)("a house bot on a local anvil", () => {
  it(
    "sits only for a visitor, plays, leaves when the visitor has gone, and the money adds up",
    async () => {
      const anvil = (cleanup.anvil = await startAnvil());
      const { publicClient } = anvil;
      const roles = await newRoles(anvil);
      const deployed = await deploy(anvil, roles);
      const botKey = generatePrivateKey();
      const botAddress = privateKeyToAccount(botKey).address;
      await anvil.fund(botAddress, parseEther("10"));

      const db = createDb("pglite:memory");
      await migrate(db);
      const config = loadConfig({
        DATABASE_URL: "pglite:memory",
        WEB_ORIGIN: ORIGIN,
        TELCOIN_NETWORK: "adiri",
        TABLE_RPC_URL: anvil.url,
        TABLE_IDS: String(TABLE),
        HOUSE_BOTS: `${TABLE}:${botAddress}`,
        HAND_LEDGER_ADDRESS: deployed.handLedger,
        PLAYER_VAULT_ADDRESS: deployed.playerVault,
        COMPLIANCE_REGISTRY_ADDRESS: deployed.complianceRegistry,
        RELAYER_PRIVATE_KEY: roles.relayerKey,
        TABLE_SEED_WAIT_SECONDS: "20",
        TABLE_HAND_GAP_SECONDS: "0.5",
        TABLE_IDLE_POLL_SECONDS: "0.3",
      });
      const service = await startTableService(config, db, quiet);
      if (service === null) throw new Error("the table service is off");
      cleanup.service = service;
      const app = (cleanup.app = await buildApp({ config, db, tables: service.routes, health: service.health }));
      await app.listen({ host: "127.0.0.1", port: 0 });
      const at = app.server.address();
      if (at === null || typeof at === "string") throw new Error("no port");

      const logs: string[] = [];
      const env = parseBotEnv({
        HOUSE_BOT_KEYS: `${TABLE}:${botKey}`,
        TELCOIN_NETWORK: "adiri",
        TABLE_RPC_URL: anvil.url,
        HAND_LEDGER_ADDRESS: deployed.handLedger,
        PLAYER_VAULT_ADDRESS: deployed.playerVault,
        BOT_API_ORIGIN: `http://127.0.0.1:${at.port}`,
        BOT_WEB_ORIGIN: ORIGIN,
      });
      const bot = createHouseBot({
        env,
        spec: env.bots[0] as { table: number; key: `0x${string}` },
        index: 0,
        botNames: new Set<string>(),
        log: createLogger((line) => logs.push(line)),
        options: { thinkMs: () => 100, idleLeaveMs: IDLE_MS, tickMs: 200 },
      });
      cleanup.bot = bot;
      const botSeat = () => service.loops.get(TABLE)?.state().seats.find((s) => s.username === "bot_ada");
      const table = () => service.loops.get(TABLE)!.state();
      const lobby = (who: Address) => publicClient.readContract({ address: deployed.playerVault, abi: playerVaultAbi, functionName: "lobbyBalance", args: [who] });

      // No visitor: the bot signs in, funds its lobby balance, watches, and stays out.
      bot.start();
      await until(() => bot.ready, "the bot to be watching its table", 30_000);
      await sleep(3_000);
      expect([table().seats.length, table().pending.length]).toEqual([0, 0]);
      expect(await lobby(botAddress)).toBe(BOT_DEPOSIT);
      expect((await playersRepo(db).findByAddress(botAddress))?.showOnLeaderboards).toBe(false);

      // A visitor sits, and the bot follows with the middle of the buy-in range.
      const owner = privateKeyToAccount(generatePrivateKey());
      const session = privateKeyToAccount(generatePrivateKey());
      await anvil.fund(owner.address, parseEther("10"));
      await playersRepo(db).createProfile(owner.address, "alice", "US");
      const expiry = BigInt(Math.floor(Date.now() / 1000) + 86_400);
      const deposited = await anvil.wallet(owner).writeContract({
        address: deployed.playerVault, abi: playerVaultAbi, functionName: "depositAndAuthorize",
        args: [session.address, expiry], value: DEPOSIT, account: owner, chain: anvil.chain,
      });
      await publicClient.waitForTransactionReceipt({ hash: deposited, pollingInterval: 200 });
      const client = (cleanup.client = new WsClient("alice", owner, session, `ws://127.0.0.1:${at.port}/ws`, ORIGIN, CHAIN_ID, deployed.handLedger));
      client.open();
      await until(() => client.authed, "the visitor to prove its session key", 30_000);
      await client.buyIn(0, BUY_IN);
      await until(() => botSeat() !== undefined, "the bot to sit", 60_000);
      expect(await lobby(botAddress)).toBe(BOT_DEPOSIT - BOT_BUY_IN);
      expect(table().houseBots).toBe(1);
      expect(table().seats.map((s) => [s.username, s.bot]).sort()).toEqual([["alice", false], ["bot_ada", true]]);

      // At least two hands settle, and both take actions of their own.
      const acted = new Set<string>();
      const note = (): void => {
        for (const a of table().hand?.actions ?? []) {
          const who = table().seats.find((s) => s.seat === a.seat)?.username;
          if (who !== undefined && !BLINDS.includes(a.kind) && a.kind !== "timeoutFold") acted.add(who);
        }
      };
      const watcher = setInterval(note, 100);
      await until(() => table().handsPlayed >= 2 && acted.size === 2, "two hands with both acting", LONG);
      clearInterval(watcher);
      expect([...acted].sort()).toEqual(["alice", "bot_ada"]);

      // Alone among people, the visitor votes the blinds up: the contract doubles them and the next hand posts them.
      const chainBlinds = async (): Promise<[bigint, bigint]> => {
        const c = await publicClient.readContract({ address: deployed.handLedger, abi: handLedgerAbi, functionName: "tableConfig", args: [TABLE] });
        return [c.smallBlind, c.bigBlind];
      };
      expect(table().votes?.blinds).toBe("open");
      client.send({ type: "startVote", table: TABLE, motion: { kind: "raiseBlinds" } });
      await until(() => table().rules.bigBlind === parseEther("0.04").toString(), "the blinds to double", LONG);
      expect(await chainBlinds()).toEqual([parseEther("0.02"), parseEther("0.04")]);
      await until(() => table().hand?.actions?.some((a) => a.kind === "bigBlind" && a.amount === parseEther("0.04").toString()) ?? false, "a hand with the new blinds", LONG);
      const playedAt = table().handsPlayed;
      await until(() => table().handsPlayed > playedAt, "that hand to settle", LONG);

      // The visitor leaves; the bot stays for the idle time and then leaves too.
      await client.leave();
      await until(() => !table().seats.some((s) => s.username === "alice"), "the visitor to be gone", LONG);
      const goneAt = Date.now();
      expect(botSeat()).toBeDefined();
      await until(() => table().seats.length === 0 && table().pending.length === 0 && table().hand === null, "the bot to leave", LONG);
      expect(Date.now() - goneAt).toBeGreaterThanOrEqual(IDLE_MS - 500);

      // With the last person gone the table is as it was created.
      await until(() => table().votes?.blinds === "open" && table().rules.bigBlind === parseEther("0.02").toString(), "the first blinds to come back", LONG);
      expect(await chainBlinds()).toEqual([parseEther("0.01"), parseEther("0.02")]);

      // The visitor comes back, the bot follows, and the visitor votes it out: it goes, and stays away until the visitor votes one back.
      await client.buyIn(0, parseEther("1"));
      await until(() => botSeat() !== undefined, "the bot to sit again", 60_000);
      client.send({ type: "startVote", table: TABLE, motion: { kind: "removeBot", seat: botSeat()?.seat as number } });
      await until(() => botSeat() === undefined && table().hand === null, "the bot to be removed", LONG);
      expect([table().bots?.wanted, table().votes?.botsOut]).toEqual([0, []]);
      await sleep(5_000);
      expect([botSeat(), table().pending.length]).toEqual([undefined, 0]);
      client.send({ type: "startVote", table: TABLE, motion: { kind: "addBot" } });
      await until(() => table().bots?.wanted === 1, "the vote to add the bot", 30_000);
      await until(() => botSeat() !== undefined, "the voted-in bot to sit", LONG);
      if (table().seats.some((s) => s.username === "alice")) await client.leave();
      await until(() => table().seats.length === 0 && table().pending.length === 0, "the visitor to be gone again", LONG);
      expect(table().votes?.botsOut).toEqual([]);

      // Every wei: the contracts hold what they owe, and what went in is what came out or is still a balance.
      const read = <T>(functionName: "seatOfOwner" | "openHandOf" | "unsweptRake" | "unclaimedHandFees", args: readonly unknown[]): Promise<T> =>
        publicClient.readContract({ address: deployed.handLedger, abi: handLedgerAbi, functionName, args } as never) as Promise<T>;
      expect(await read<bigint>("openHandOf", [TABLE])).toBe(0n);
      const unswept = await read<bigint>("unsweptRake", [TABLE]);
      const unclaimed = await read<bigint>("unclaimedHandFees", [TABLE]);
      expect(await publicClient.getBalance({ address: deployed.handLedger })).toBe(unswept + unclaimed);
      const lobbies = [await lobby(owner.address), await lobby(botAddress)] as const;
      expect(await publicClient.getBalance({ address: deployed.playerVault })).toBe(lobbies[0] + lobbies[1]);
      const deposits = await publicClient.getContractEvents({ address: deployed.playerVault, abi: playerVaultAbi, eventName: "Deposited", fromBlock: 0n });
      const putIn = deposits.reduce((sum, e) => sum + (e.args.amount ?? 0n), 0n);
      expect(putIn).toBe(DEPOSIT + BOT_DEPOSIT);

      await bot.stop();
      await service.stop();
      cleanup.service = undefined;
      const swept = await publicClient.getBalance({ address: roles.treasury.address });
      const claims = await publicClient.getContractEvents({ address: deployed.handLedger, abi: handLedgerAbi, eventName: "HandFeesClaimed", fromBlock: 0n });
      const claimed = claims.reduce((sum, e) => sum + (e.args.amount ?? 0n), 0n);
      expect(await publicClient.getBalance({ address: deployed.handLedger })).toBe(0n);
      const withdrawal = await anvil.wallet(owner).writeContract({
        address: deployed.playerVault, abi: playerVaultAbi, functionName: "withdraw", args: [lobbies[0]], account: owner, chain: anvil.chain,
      });
      await publicClient.waitForTransactionReceipt({ hash: withdrawal, pollingInterval: 200 });
      expect(await publicClient.getBalance({ address: deployed.playerVault })).toBe(lobbies[1]);
      expect(lobbies[0] + lobbies[1] + swept + claimed).toBe(putIn);

      // Its logs carry the table and address on every line, and neither the key nor a cookie.
      expect(logs.length).toBeGreaterThan(0);
      for (const line of logs) expect(JSON.parse(line)).toMatchObject({ table: TABLE, bot: botAddress });
      expect(logs.join("")).not.toContain(botKey.slice(2));
      expect(logs.join("")).not.toMatch(/tp_session|0x[0-9a-f]{130}/i);
    },
    2 * LONG + 180_000,
  );
});
