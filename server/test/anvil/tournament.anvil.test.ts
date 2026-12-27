// A whole tournament against a real chain (PLAN §3.18): a local anvil, the table service, three players who push every
// chip in. Skipped unless ANVIL=1. Run: ANVIL=1 npm run test:anvil -w @telcoinpoker/server
import { handLedgerAbi, playerVaultAbi, TOURNAMENT_TABLES } from "@telcoinpoker/shared";
import { parseEther, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { eventsRepo } from "../../src/repos/events";
import { playersRepo } from "../../src/repos/players";
import { createChainAdapter } from "../../src/table/chain";
import { startTableService } from "../../src/table/service";
import { until } from "../table/harness";
import { CHAIN_ID, deploy, newRoles, startAnvil, type Anvil } from "./chain";
import { WsClient } from "./wsClient";

const RUN = process.env.ANVIL === "1";
const ORIGIN = "http://localhost:3000";
const TABLE = TOURNAMENT_TABLES[0] as number;
const START = parseEther("1");
const LONG = 6 * 60_000;
const quiet = { warn: () => undefined, error: () => undefined };

const cleanup: { anvil?: Anvil; app?: Awaited<ReturnType<typeof buildApp>>; service?: { stop(): Promise<void> }; clients: WsClient[] } = { clients: [] };
afterAll(async () => {
  for (const c of cleanup.clients) c.close();
  await cleanup.service?.stop();
  await cleanup.app?.close();
  cleanup.anvil?.stop();
});

describe.skipIf(!RUN)("a tournament on a local anvil", () => {
  it(
    "plays three players to one winner, who holds every chip in the lobby balance",
    async () => {
      const anvil = (cleanup.anvil = await startAnvil());
      const { publicClient } = anvil;
      const roles = await newRoles(anvil);
      const deployed = await deploy(anvil, roles);
      // The deploy makes table 1; the tournament table is the ninth.
      const operator = anvil.wallet(roles.operator);
      for (let table = 2; table <= TABLE; table++) {
        const hash = await operator.writeContract({
          address: deployed.handLedger,
          abi: handLedgerAbi,
          functionName: "createTable",
          account: roles.operator,
          chain: anvil.chain,
          args: [
            {
              smallBlind: parseEther("0.005"),
              bigBlind: parseEther("0.01"),
              minBuyIn: START,
              maxBuyIn: parseEther("20"),
              maxSeats: 6,
              rakeBps: 0,
              rakeCap: 0n,
              actTimeout: 15,
              seedTimeout: 40,
              settleTimeout: 30,
              relayer: roles.relayer.address,
              handFee: 0n,
            },
          ],
        });
        expect((await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 })).status).toBe("success");
      }

      const names = ["alice", "bob", "carol"];
      const owners = names.map(() => privateKeyToAccount(generatePrivateKey()));
      const sessions = names.map(() => privateKeyToAccount(generatePrivateKey()));
      const db = createDb("pglite:memory");
      await migrate(db);
      const now = Date.now();
      await eventsRepo(db).plan({ table: TABLE, kind: "tournament", name: "Cup", startsAtMs: now + 1_000, createdBy: "admin", minPlayers: 3, levelMinutes: 5 }, now);
      const config = loadConfig({
        DATABASE_URL: "pglite:memory",
        WEB_ORIGIN: ORIGIN,
        TELCOIN_NETWORK: "adiri",
        TABLE_RPC_URL: anvil.url,
        TABLE_IDS: String(TABLE),
        HAND_LEDGER_ADDRESS: deployed.handLedger,
        PLAYER_VAULT_ADDRESS: deployed.playerVault,
        COMPLIANCE_REGISTRY_ADDRESS: deployed.complianceRegistry,
        RELAYER_PRIVATE_KEY: roles.relayerKey,
        TABLE_SEED_WAIT_SECONDS: "20",
        TABLE_HAND_GAP_SECONDS: "0.2",
        TABLE_IDLE_POLL_SECONDS: "0.3",
        TABLE_POLL_SECONDS: "0.25",
      });
      const service = await startTableService(config, db, quiet);
      if (service === null) throw new Error("the table service is off");
      cleanup.service = service;
      const app = (cleanup.app = await buildApp({ config, db, tables: service.routes, health: service.health }));
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("no port");

      const players = playersRepo(db);
      for (const [i, owner] of owners.entries()) {
        await anvil.fund(owner.address, parseEther("10"));
        await players.createProfile(owner.address, names[i] as string, "US");
        const hash = await anvil.wallet(owner).writeContract({
          address: deployed.playerVault, abi: playerVaultAbi, functionName: "depositAndAuthorize",
          args: [sessions[i]?.address as Address, BigInt(Math.floor(Date.now() / 1000) + 86_400)], value: START, account: owner, chain: anvil.chain,
        });
        expect((await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 })).status).toBe("success");
      }
      const clients = names.map((name, i) => {
        const client = new WsClient(name, owners[i]!, sessions[i]!, `ws://127.0.0.1:${address.port}/ws`, ORIGIN, CHAIN_ID, deployed.handLedger);
        client.table = TABLE;
        client.move = (l) =>
          l.raiseMax !== null ? { action: 3, amount: BigInt(l.raiseMax) } : l.check ? { action: 1, amount: 0n } : { action: l.call !== null ? 2 : 0, amount: 0n };
        return client;
      });
      cleanup.clients.push(...clients);
      for (const c of clients) c.open();
      await until(() => clients.every((c) => c.authed), "every client to prove its session key", 30_000);
      for (const [i, c] of clients.entries()) await c.buyIn(i, START);

      const finished = async () => (await eventsRepo(db).list(Date.now()))[0]?.finishedAtMs != null;
      await expect.poll(finished, { timeout: LONG, interval: 500 }).toBe(true);
      const event = (await eventsRepo(db).list(Date.now()))[0];
      expect(event?.results.map((r) => r.place)[0]).toBe(1);
      expect(event?.results).toHaveLength(3);
      expect(event?.results[0]?.chips).toBe((START * 3n).toString());

      // The chain's own figures: the winner's lobby balance holds every chip, and the table is empty.
      const lobbies = await Promise.all(
        owners.map((o) => publicClient.readContract({ address: deployed.playerVault, abi: playerVaultAbi, functionName: "lobbyBalance", args: [o.address] })),
      );
      expect([...lobbies].sort()).toEqual([0n, 0n, START * 3n]);
      expect(names[lobbies.indexOf(START * 3n)]).toBe(event?.winner);
      expect(await publicClient.getBalance({ address: deployed.handLedger })).toBe(0n);

      // The stacks a restart takes from the events: every hand conserves the chips, and the last one leaves the winner all.
      // Reads only, so the relayer is never used.
      const adapter = createChainAdapter({ publicClient: publicClient as never, relayer: {} as never, relayerAddress: roles.relayer.address, handLedger: deployed.handLedger, playerVault: deployed.playerVault, chainId: CHAIN_ID });
      const hands = await adapter.settledSince(TABLE, 0n, now);
      expect(hands.length).toBeGreaterThan(0);
      const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);
      for (const h of hands) expect(sum(h.rows.map((r) => r.stackAfter))).toBe(sum(h.rows.map((r) => r.stack)));
      expect(hands.at(-1)?.rows.map((r) => r.stackAfter).sort().at(-1)).toBe(START * 3n);
    },
    LONG + 120_000,
  );
});
